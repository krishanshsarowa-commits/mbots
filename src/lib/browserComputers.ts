// Browser preview & offline test fallback for Bucket B.16:
// Pair computers on the local network (Windows <-> Linux), open the same bot and conversation,
// disconnect while preserving unsent drafts, reconnect and reconcile, revoke one device, and
// reject unpaired access attempts cleanly.
import {
  browserRuntime,
  type Channel,
  type ChannelMessage,
  type ChannelMessagePage,
  type ChatMessage,
  type MessagePage,
  type Minion,
  type Role,
  type Thread,
} from './api';
import type {
  ActiveHomeConnection,
  ComputerPlatform,
  ComputersOverview,
  CreatePairingInviteInput,
  DiscoveredLanHost,
  DispatchRemoteJobInput,
  LocalDeviceIdentity,
  NetworkActivityEntry,
  PairedComputer,
  PairingInviteView,
  PairingScope,
  RemoteComputerAccount,
  RemoteJob,
  RemoteJobDetail,
  RemoteJobEvent,
  RemoteWorkspaceSnapshot,
  UpdateLocalComputerInput,
  WorkerApprovalOutcomeReport,
} from './computersApi';

export const BROWSER_COMPUTERS_STORAGE_KEY = 'mbots-v2-computers-preview-v1';
export const BROWSER_REMOTE_JOBS_CHANGED_EVENT = 'mbots-remote-jobs-changed';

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

interface PendingWorkerDisconnectOutcome {
  outcome: WorkerApprovalOutcomeReport['outcome'];
  finalContent?: string | null;
  errorText?: string | null;
}

interface StoredComputersState {
  identity: LocalDeviceIdentity;
  lanAdvertisedHost: string;
  invites: Array<PairingInviteView & { secret?: string }>;
  pairedComputers: PairedComputer[];
  activeHome: ActiveHomeConnection | null;
  activity: NetworkActivityEntry[];
  simulatedHome: SimulatedLanHomeFixture | null;
  remoteAccounts: RemoteComputerAccount[];
  remoteJobs: RemoteJob[];
  remoteJobEvents: Record<string, RemoteJobEvent[]>;
  pendingDisconnectOutcomes: Record<string, PendingWorkerDisconnectOutcome>;
}

const activeRemoteJobTimers = new Map<string, ReturnType<typeof setTimeout>[]>();

function clearRemoteJobTimers(jobId?: string): void {
  if (jobId) {
    const list = activeRemoteJobTimers.get(jobId) ?? [];
    for (const t of list) clearTimeout(t);
    activeRemoteJobTimers.delete(jobId);
    return;
  }
  for (const list of activeRemoteJobTimers.values()) {
    for (const t of list) clearTimeout(t);
  }
  activeRemoteJobTimers.clear();
}

function scheduleRemoteJobTimer(jobId: string, fn: () => void, ms: number): void {
  const list = activeRemoteJobTimers.get(jobId) ?? [];
  const t = setTimeout(() => {
    const cur = activeRemoteJobTimers.get(jobId);
    if (cur) {
      activeRemoteJobTimers.set(
        jobId,
        cur.filter((x) => x !== t),
      );
    }
    fn();
  }, ms);
  list.push(t);
  activeRemoteJobTimers.set(jobId, list);
}

function emitRemoteJobsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BROWSER_REMOTE_JOBS_CHANGED_EVENT));
  }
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
    allowRemoteRuns: false,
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
        remoteAccounts: [],
        remoteJobs: [],
        remoteJobEvents: {},
        pendingDisconnectOutcomes: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredComputersState>;
    const identity: LocalDeviceIdentity = {
      ...defaultLocalIdentity(now),
      ...(parsed.identity ?? {}),
      allowRemoteRuns: Boolean(parsed.identity?.allowRemoteRuns),
    };
    return {
      identity,
      lanAdvertisedHost: parsed.lanAdvertisedHost ?? '192.168.1.42',
      invites: Array.isArray(parsed.invites) ? parsed.invites : [],
      pairedComputers: Array.isArray(parsed.pairedComputers) ? parsed.pairedComputers : [],
      activeHome: parsed.activeHome ?? null,
      activity: Array.isArray(parsed.activity) ? parsed.activity : [],
      simulatedHome: parsed.simulatedHome ?? null,
      remoteAccounts: Array.isArray(parsed.remoteAccounts) ? parsed.remoteAccounts : [],
      remoteJobs: Array.isArray(parsed.remoteJobs) ? parsed.remoteJobs : [],
      remoteJobEvents:
        parsed.remoteJobEvents && typeof parsed.remoteJobEvents === 'object'
          ? parsed.remoteJobEvents
          : {},
      pendingDisconnectOutcomes:
        parsed.pendingDisconnectOutcomes && typeof parsed.pendingDisconnectOutcomes === 'object'
          ? parsed.pendingDisconnectOutcomes
          : {},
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
      remoteAccounts: [],
      remoteJobs: [],
      remoteJobEvents: {},
      pendingDisconnectOutcomes: {},
    };
  }
}

function writeState(state: StoredComputersState): void {
  window.localStorage.setItem(BROWSER_COMPUTERS_STORAGE_KEY, JSON.stringify(state));
}

export function resetBrowserComputersState(): void {
  clearRemoteJobTimers();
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
  if (input.allowRemoteRuns !== undefined && input.allowRemoteRuns !== null) {
    state.identity.allowRemoteRuns = input.allowRemoteRuns;
    pushActivity(state, {
      eventKind: input.allowRemoteRuns ? 'remote_runs_enabled' : 'remote_runs_disabled',
      deviceId: state.identity.deviceId,
      deviceName: state.identity.displayName,
      routeKind: 'lan',
      remoteAddr: 'local',
      outcome: input.allowRemoteRuns ? 'allowed' : 'recorded',
      detail: input.allowRemoteRuns
        ? 'This computer now accepts remote bot runs from paired Home workspaces.'
        : 'Remote bot execution turned off on this computer.',
    });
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

// -----------------------------------------------------------------------------
// B.17 Remote Bot Assignment, Live Progress, Approval Disconnect & Usage Parity
// -----------------------------------------------------------------------------

function appendRemoteJobEvent(
  state: StoredComputersState,
  jobId: string,
  eventKind: string,
  detail: string,
): void {
  const list = state.remoteJobEvents[jobId] ?? [];
  const nextSeq = list.length + 1;
  list.push({
    id: makeId('rje'),
    jobId,
    seq: nextSeq,
    eventKind,
    detail,
    createdAt: Date.now(),
  });
  state.remoteJobEvents[jobId] = list;
}

function hasProtectedLibraryKnowledgeInBrowser(): boolean {
  try {
    const raw = window.localStorage.getItem('mbots-v2-library-preview-v1');
    if (!raw) return false;
    const parsed = JSON.parse(raw) as {
      items?: Array<{
        accessScope?: string;
        requiresIsolation?: boolean;
        deletedAt?: number | null;
      }>;
    };
    return (parsed.items ?? []).some(
      (item) =>
        !item.deletedAt &&
        (Boolean(item.requiresIsolation) ||
          item.accessScope === 'private' ||
          item.accessScope === 'selected'),
    );
  } catch {
    return false;
  }
}

function appendBrowserThreadMessage(
  threadId: string,
  minionId: string,
  msg: ChatMessage,
): void {
  const db = browserRuntime.readBrowserDb();
  const list = [...(db.messagesByThreadId[threadId] ?? [])];
  if (!list.some((m) => m.id === msg.id)) {
    list.push(msg);
  }
  const minions = db.minions.map((m) =>
    m.id === minionId
      ? {
          ...m,
          lastMessagePreview: msg.content.slice(0, 120),
          lastMessageAt: msg.createdAt,
        }
      : m,
  );
  browserRuntime.writeBrowserDb({
    ...db,
    minions,
    messagesByThreadId: {
      ...db.messagesByThreadId,
      [threadId]: list,
    },
  });
}

async function ingestBrowserRemoteJobUsage(
  job: RemoteJob,
  status: 'completed' | 'stopped' | 'error',
  tokens: { input: number; cacheRead: number; output: number; costUsd: number },
  accountFingerprint: string | null,
): Promise<string | null> {
  if (!job.resolvedProviderId) return null;
  const { recordBrowserRemoteUsage } = await import('./browserUsage');
  const now = Date.now();
  const quotaSnapshot = accountFingerprint
    ? {
        computerId: job.assignedComputerId,
        accountId: job.resolvedAccountId ?? `rem-${job.resolvedProviderId}`,
        providerId: job.resolvedProviderId,
        vendorAccountFingerprint: accountFingerprint,
        planLabel: 'Shared Pro',
        windowLabel: '5-hour window',
        usedPercent: 34,
        resetsAt: now + 3 * 3_600_000,
        status: 'available' as const,
        note: `Reported via ${job.assignedComputerName}`,
        capturedAt: now,
      }
    : null;

  const { record } = await recordBrowserRemoteUsage(
    browserRuntime,
    {
      source: 'mbots',
      dedupKey: `remote-job:${job.id}`,
      computerId: job.assignedComputerId,
      providerId: job.resolvedProviderId,
      accountId: job.resolvedAccountId,
      accountNameSnapshot: job.resolvedAccountName ?? job.resolvedProviderId,
      modelId: job.resolvedModelId,
      attemptKind: 'chat',
      attemptNumber: 1,
      status,
      minionId: job.minionId,
      minionNameSnapshot: job.minionName,
      threadId: job.threadId,
      channelId: null,
      automationRunId: null,
      externalSessionId: job.id,
      uncachedInputTokens: tokens.input,
      cacheReadTokens: tokens.cacheRead,
      cacheWriteTokens: 0,
      outputTokens: tokens.output,
      reasoningTokens: 0,
      usageCoverage: 'measured',
      reportedCostUsd: tokens.costUsd,
      estimatedCostUsd: tokens.costUsd,
      estimatedCacheSavingsUsd: null,
      pricingVersion: '2026-12-v1',
      durationMs: Math.max(400, now - (job.startedAt ?? job.createdAt)),
      startedAt: job.startedAt ?? job.createdAt,
      completedAt: now,
    },
    quotaSnapshot,
  );
  return record.id;
}

/** Test & preview helper: register a paired remote computer and its synced read-only accounts. */
export function seedPairedRemoteComputerWithAccounts(
  computer: Omit<PairedComputer, 'pairedAt' | 'lastSeenAt' | 'revokedAt' | 'revokedReason'>,
  accounts: RemoteComputerAccount[],
): void {
  const state = readState();
  const now = Date.now();
  const paired: PairedComputer = {
    ...computer,
    pairedAt: now - 300_000,
    lastSeenAt: now,
    revokedAt: null,
    revokedReason: '',
  };
  state.pairedComputers = [
    paired,
    ...state.pairedComputers.filter((p) => p.deviceId !== computer.deviceId),
  ];
  state.remoteAccounts = [
    ...state.remoteAccounts.filter((a) => a.computerId !== computer.deviceId),
    ...accounts.map((a) => ({ ...a, computerId: computer.deviceId, syncedAt: now })),
  ];
  writeState(state);
  emitRemoteJobsChanged();
}

/** Test & preview helper: replace synced remote accounts for a paired computer. */
export function seedRemoteComputerAccounts(
  computerId: string,
  accounts: RemoteComputerAccount[],
): void {
  const state = readState();
  const now = Date.now();
  state.remoteAccounts = [
    ...state.remoteAccounts.filter((a) => a.computerId !== computerId),
    ...accounts.map((a) => ({ ...a, computerId, syncedAt: now })),
  ];
  writeState(state);
  emitRemoteJobsChanged();
}

/**
 * Test & preview helper: simulate a LAN drop mid-run or mid-approval and configure
 * the authoritative outcome that the worker will report upon reconnect.
 */
export function simulateRemoteJobDisconnect(
  jobId: string,
  workerOutcomeOnReturn: WorkerApprovalOutcomeReport['outcome'] = 'approved_executed',
  finalContent?: string | null,
  errorText?: string | null,
): RemoteJob | null {
  clearRemoteJobTimers(jobId);
  const state = readState();
  const job = state.remoteJobs.find((j) => j.id === jobId);
  if (!job) return null;
  const now = Date.now();
  job.status = 'disconnected';
  job.connectionState = 'disconnected';
  job.progressStage = job.approvalId
    ? 'Disconnected during approval'
    : 'Connection lost';
  job.progressText = job.approvalId
    ? `Lost connection to ${job.assignedComputerName} while waiting on approval. M Bots will not retry automatically — reconnect to verify the actual outcome.`
    : `Lost connection to ${job.assignedComputerName}. Reconnect to verify status.`;
  job.updatedAt = now;

  state.pendingDisconnectOutcomes[jobId] = {
    outcome: workerOutcomeOnReturn,
    finalContent: finalContent ?? null,
    errorText: errorText ?? null,
  };
  appendRemoteJobEvent(
    state,
    jobId,
    'disconnected',
    `Connection dropped to ${job.assignedComputerName} during ${job.approvalId ? 'approval' : 'execution'}.`,
  );
  pushActivity(state, {
    eventKind: 'remote_job_disconnected',
    deviceId: job.assignedComputerId,
    deviceName: job.assignedComputerName,
    routeKind: 'lan',
    remoteAddr: '',
    outcome: 'disconnected',
    detail: `Connection lost during ${job.minionName} remote run (${job.progressStage}).`,
  });
  writeState(state);
  emitRemoteJobsChanged();
  return { ...job };
}

/** Test & preview helper: deterministically finalize a running browser remote job immediately. */
export async function completeBrowserRemoteJobNow(
  jobId: string,
  finalContent?: string,
): Promise<RemoteJob | null> {
  clearRemoteJobTimers(jobId);
  const state = readState();
  const job = state.remoteJobs.find((j) => j.id === jobId);
  if (!job) return null;
  if (job.status === 'stopped' || job.status === 'completed') return { ...job };

  const now = Date.now();
  const replyText =
    finalContent?.trim() ||
    `Completed on ${job.assignedComputerName} using ${job.resolvedAccountName ?? 'remote account'}${job.resolvedModelId ? ` (${job.resolvedModelId})` : ''}.\n\nSummary for: "${job.promptText}" — all requested checks finished cleanly.`;

  const assistantMsgId = makeId('msg-rem-asst');
  appendBrowserThreadMessage(job.threadId, job.minionId, {
    id: assistantMsgId,
    threadId: job.threadId,
    role: 'assistant',
    content: replyText,
    thinking: null,
    toolEvents: job.toolEvents.map((t) => ({ ...t, status: 'done' })),
    status: 'completed',
    providerId: job.resolvedProviderId,
    modelId: job.resolvedModelId,
    errorText: null,
    createdAt: now,
    completedAt: now,
  });

  const acct = state.remoteAccounts.find(
    (a) => a.computerId === job.assignedComputerId && a.accountId === job.resolvedAccountId,
  );
  const usageId = await ingestBrowserRemoteJobUsage(
    job,
    'completed',
    { input: 1420, cacheRead: 280, output: 540, costUsd: 0.0145 },
    acct?.accountFingerprint ?? null,
  );

  // Re-read after async usage write to avoid clobbering concurrent updates.
  const latest = readState();
  const target = latest.remoteJobs.find((j) => j.id === jobId);
  if (!target) return null;
  target.status = 'completed';
  target.assistantMessageId = assistantMsgId;
  target.progressStage = 'Completed';
  target.progressText = `Finished on ${target.assignedComputerName} (${target.resolvedAccountName ?? 'remote account'}).`;
  target.partialContent = replyText;
  target.toolEvents = target.toolEvents.map((t) => ({ ...t, status: 'done' }));
  target.usageRecordId = usageId;
  target.completedAt = now;
  target.updatedAt = now;
  appendRemoteJobEvent(latest, jobId, 'completed', target.progressText);
  writeState(latest);
  emitRemoteJobsChanged();
  return { ...target };
}

export function browserListRemoteComputerAccounts(
  computerId?: string | null,
): RemoteComputerAccount[] {
  const state = readState();
  if (!computerId) return [...state.remoteAccounts];
  return state.remoteAccounts.filter((a) => a.computerId === computerId);
}

export function browserSyncLocalCapabilitiesToHome(): RemoteComputerAccount[] {
  const state = readState();
  const now = Date.now();
  const synced: RemoteComputerAccount[] = [
    {
      computerId: state.identity.deviceId,
      accountId: 'sys-claude',
      providerId: 'claude',
      name: `Claude · ${state.identity.displayName}`,
      state: 'ready',
      defaultModel: 'sonnet',
      models: ['sonnet', 'opus', 'haiku'],
      accountFingerprint: null,
      supportsIsolation: true,
      autoEligible: true,
      syncedAt: now,
    },
  ];
  state.remoteAccounts = [
    ...state.remoteAccounts.filter((a) => a.computerId !== state.identity.deviceId),
    ...synced,
  ];
  writeState(state);
  emitRemoteJobsChanged();
  return synced;
}

export function browserDispatchRemoteJob(input: DispatchRemoteJobInput): RemoteJob {
  const state = readState();
  const db = browserRuntime.readBrowserDb();
  const minion = db.minions.find((m) => m.id === input.minionId);
  if (!minion) {
    throw new Error('Bot not found.');
  }
  const assignedComputerId = minion.assignedComputerId;
  if (!assignedComputerId || assignedComputerId === 'local') {
    throw new Error(`${minion.name} is assigned to This computer, not a paired remote computer.`);
  }
  const paired = state.pairedComputers.find((p) => p.deviceId === assignedComputerId);
  if (!paired) {
    throw new Error('Assigned paired computer was not found. Check Settings → Computers.');
  }
  if (paired.status === 'revoked') {
    throw new Error(
      `Access to ${paired.displayName} was revoked. Re-pair or reassign ${minion.name} to This computer.`,
    );
  }

  const cleanPrompt = input.promptText.trim();
  if (!cleanPrompt) {
    throw new Error('Enter a message before sending work to a remote computer.');
  }

  if (input.idempotencyKey) {
    const existing = state.remoteJobs.find((j) => j.idempotencyKey === input.idempotencyKey);
    if (existing) return { ...existing };
  }

  const computerAccounts = state.remoteAccounts.filter(
    (a) => a.computerId === assignedComputerId,
  );
  const requestedAccountId = input.requestedAccountId ?? minion.remoteAccountId ?? null;
  let resolvedAccount: RemoteComputerAccount | undefined;
  if (requestedAccountId) {
    resolvedAccount = computerAccounts.find((a) => a.accountId === requestedAccountId);
    if (!resolvedAccount) {
      throw new Error(
        `The selected AI account on ${paired.displayName} is no longer available. Pick another account in ${minion.name}’s profile.`,
      );
    }
    if (resolvedAccount.state !== 'ready') {
      throw new Error(
        `${resolvedAccount.name} on ${paired.displayName} is not ready (${resolvedAccount.state.replace(/_/g, ' ')}). Sign in on ${paired.displayName} first.`,
      );
    }
  } else {
    resolvedAccount = computerAccounts.find((a) => a.state === 'ready');
    if (!resolvedAccount) {
      throw new Error(
        `${paired.displayName} has no ready AI account synced yet. Sign in to an AI account on ${paired.displayName} first.`,
      );
    }
  }

  const protectedKnowledgeRequired = hasProtectedLibraryKnowledgeInBrowser();
  if (
    protectedKnowledgeRequired &&
    (!resolvedAccount.supportsIsolation ||
      resolvedAccount.providerId === 'codex' ||
      resolvedAccount.providerId === 'antigravity')
  ) {
    throw new Error(
      `Protected Library knowledge is active. ${resolvedAccount.name} on ${paired.displayName} cannot enforce private file isolation — switch to an isolated Claude Code or OpenCode account on ${paired.displayName}.`,
    );
  }

  const now = Date.now();
  const userMessageId = makeId('msg-rem-user');
  appendBrowserThreadMessage(input.threadId, minion.id, {
    id: userMessageId,
    threadId: input.threadId,
    role: 'user',
    content: cleanPrompt,
    thinking: null,
    toolEvents: [],
    status: 'completed',
    providerId: null,
    modelId: null,
    errorText: null,
    createdAt: now,
    completedAt: now,
  });

  const jobId = makeId('rjob');
  const job: RemoteJob = {
    id: jobId,
    minionId: minion.id,
    minionName: minion.name,
    threadId: input.threadId,
    userMessageId,
    assistantMessageId: null,
    assignedComputerId: paired.deviceId,
    assignedComputerName: paired.displayName,
    executorDeviceId: paired.deviceId,
    requestedAccountId,
    resolvedAccountId: resolvedAccount.accountId,
    resolvedAccountName: resolvedAccount.name,
    resolvedProviderId: resolvedAccount.providerId,
    resolvedModelId: resolvedAccount.defaultModel ?? resolvedAccount.models[0] ?? null,
    promptText: cleanPrompt,
    status: 'running',
    connectionState: 'online',
    stopRequested: false,
    approvalId: null,
    approvalSummary: '',
    approvalDecision: null,
    approvalOutcome: 'none',
    progressStage: `Running on ${paired.displayName}`,
    progressText: `Using ${resolvedAccount.name}${resolvedAccount.defaultModel ? ` (${resolvedAccount.defaultModel})` : ''} on ${paired.displayName}…`,
    partialContent: '',
    toolEvents: [
      {
        id: makeId('rtool'),
        name: `Connected to ${paired.displayName}`,
        summary: `Account: ${resolvedAccount.name}`,
        status: 'done',
      },
      {
        id: makeId('rtool'),
        name: 'Executing task remotely',
        summary: `Streaming live progress from ${paired.displayName}`,
        status: 'running',
      },
    ],
    errorText: null,
    usageRecordId: null,
    protectedKnowledgeRequired,
    idempotencyKey: input.idempotencyKey ?? null,
    createdAt: now,
    startedAt: now,
    updatedAt: now,
    completedAt: null,
  };

  state.remoteJobs.unshift(job);
  appendRemoteJobEvent(
    state,
    jobId,
    'dispatched',
    `Dispatched to ${paired.displayName} using ${resolvedAccount.name}.`,
  );
  pushActivity(state, {
    eventKind: 'remote_job_dispatched',
    deviceId: paired.deviceId,
    deviceName: paired.displayName,
    routeKind: paired.routeKind,
    remoteAddr: paired.lastEndpoint,
    outcome: 'allowed',
    detail: `Sent ${minion.name} task to ${paired.displayName} (${resolvedAccount.name}).`,
  });
  writeState(state);
  emitRemoteJobsChanged();

  const triggersApproval =
    /\b(send|email|publish|invoice|approve|approval|post|submit|transfer|wire|delete)\b/i.test(
      cleanPrompt,
    );

  if (triggersApproval) {
    scheduleRemoteJobTimer(
      jobId,
      () => {
        const cur = readState();
        const j = cur.remoteJobs.find((x) => x.id === jobId);
        if (!j || j.status !== 'running' || j.stopRequested) return;
        const t = Date.now();
        j.status = 'awaiting_approval';
        j.approvalId = makeId('rappr');
        j.approvalSummary = `Approve remote action on ${j.assignedComputerName}: "${j.promptText.slice(0, 96)}"`;
        j.approvalOutcome = 'pending';
        j.progressStage = 'Waiting for your approval';
        j.progressText = `${j.assignedComputerName} paused before taking an external action.`;
        j.updatedAt = t;
        appendRemoteJobEvent(cur, jobId, 'awaiting_approval', j.approvalSummary);
        writeState(cur);
        emitRemoteJobsChanged();
      },
      60,
    );
  } else {
    scheduleRemoteJobTimer(
      jobId,
      () => {
        const cur = readState();
        const j = cur.remoteJobs.find((x) => x.id === jobId);
        if (!j || j.status !== 'running' || j.stopRequested) return;
        j.progressStage = `Drafting reply on ${j.assignedComputerName}`;
        j.progressText = `Streaming response from ${j.resolvedAccountName ?? 'remote account'}…`;
        j.partialContent = `Working on "${j.promptText.slice(0, 80)}" via ${j.assignedComputerName}…`;
        j.updatedAt = Date.now();
        writeState(cur);
        emitRemoteJobsChanged();
      },
      350,
    );
    scheduleRemoteJobTimer(
      jobId,
      () => {
        void completeBrowserRemoteJobNow(jobId);
      },
      2600,
    );
  }

  return { ...job };
}

export function browserListRemoteJobs(
  minionId?: string | null,
  threadId?: string | null,
  limit = 40,
): RemoteJob[] {
  const state = readState();
  return state.remoteJobs
    .filter((j) => {
      if (minionId && j.minionId !== minionId) return false;
      if (threadId && j.threadId !== threadId) return false;
      return true;
    })
    .slice(0, Math.max(1, Math.min(200, limit)));
}

export function browserGetRemoteJobDetail(jobId: string): RemoteJobDetail {
  const state = readState();
  const job = state.remoteJobs.find((j) => j.id === jobId);
  if (!job) throw new Error('Remote job not found.');
  return {
    job: { ...job },
    events: [...(state.remoteJobEvents[jobId] ?? [])],
  };
}

export async function browserStopRemoteJob(jobId: string): Promise<RemoteJob> {
  clearRemoteJobTimers(jobId);
  const state = readState();
  const job = state.remoteJobs.find((j) => j.id === jobId);
  if (!job) throw new Error('Remote job not found.');
  if (job.status === 'completed' || job.status === 'stopped' || job.status === 'error') {
    return { ...job };
  }
  const now = Date.now();
  job.stopRequested = true;
  job.status = 'stopped';
  job.progressStage = 'Stopped';
  job.progressText = `Stopped on ${job.assignedComputerName} by owner.`;
  job.toolEvents = job.toolEvents.map((t) =>
    t.status === 'running' ? { ...t, status: 'error', summary: 'Stopped by owner' } : t,
  );
  job.completedAt = now;
  job.updatedAt = now;
  appendRemoteJobEvent(state, jobId, 'stopped', job.progressText);
  pushActivity(state, {
    eventKind: 'remote_job_stopped',
    deviceId: job.assignedComputerId,
    deviceName: job.assignedComputerName,
    routeKind: 'lan',
    remoteAddr: '',
    outcome: 'recorded',
    detail: `Stopped ${job.minionName} remote run on ${job.assignedComputerName}.`,
  });
  writeState(state);

  const acct = state.remoteAccounts.find(
    (a) => a.computerId === job.assignedComputerId && a.accountId === job.resolvedAccountId,
  );
  const usageId = await ingestBrowserRemoteJobUsage(
    job,
    'stopped',
    { input: 320, cacheRead: 0, output: 85, costUsd: 0.0028 },
    acct?.accountFingerprint ?? null,
  );
  const latest = readState();
  const updated = latest.remoteJobs.find((j) => j.id === jobId);
  if (updated) {
    updated.usageRecordId = usageId;
    writeState(latest);
    emitRemoteJobsChanged();
    return { ...updated };
  }
  emitRemoteJobsChanged();
  return { ...job };
}

export async function browserDecideRemoteJobApproval(
  jobId: string,
  decision: 'approve' | 'decline',
  note?: string | null,
): Promise<RemoteJob> {
  clearRemoteJobTimers(jobId);
  const state = readState();
  const job = state.remoteJobs.find((j) => j.id === jobId);
  if (!job) throw new Error('Remote job not found.');
  if (job.status !== 'awaiting_approval') {
    throw new Error('This remote run is not waiting for an approval decision.');
  }
  const now = Date.now();
  job.approvalDecision = decision;
  if (decision === 'decline') {
    job.status = 'stopped';
    job.approvalOutcome = 'declined_blocked';
    job.progressStage = 'Declined';
    job.progressText = note?.trim()
      ? `Declined on ${job.assignedComputerName}: ${note.trim()}`
      : `Action declined — stopped cleanly on ${job.assignedComputerName}.`;
    job.toolEvents = job.toolEvents.map((t) =>
      t.status === 'running' ? { ...t, status: 'error', summary: 'Declined by owner' } : t,
    );
    job.completedAt = now;
    job.updatedAt = now;
    appendRemoteJobEvent(state, jobId, 'approval_declined', job.progressText);
    writeState(state);
    emitRemoteJobsChanged();
    return { ...job };
  }

  job.approvalOutcome = 'approved_executed';
  job.progressStage = 'Approved — completing';
  job.progressText = `Approved and executing on ${job.assignedComputerName}…`;
  job.updatedAt = now;
  appendRemoteJobEvent(
    state,
    jobId,
    'approval_approved',
    `Owner approved action on ${job.assignedComputerName}.`,
  );
  writeState(state);
  const completed = await completeBrowserRemoteJobNow(
    jobId,
    `Approved and completed on ${job.assignedComputerName} (${job.resolvedAccountName ?? 'remote account'}).\n\nAction executed: ${job.approvalSummary}`,
  );
  return completed ?? { ...job };
}

export function browserResolveRemoteJobReview(
  jobId: string,
  outcomeConfirmed: 'completed' | 'stopped',
  note?: string | null,
): RemoteJob {
  const state = readState();
  const job = state.remoteJobs.find((j) => j.id === jobId);
  if (!job) throw new Error('Remote job not found.');
  if (job.status !== 'needs_review') {
    throw new Error('Only remote runs marked Needs review can be manually resolved.');
  }
  const now = Date.now();
  job.status = outcomeConfirmed;
  job.connectionState = 'reconciled';
  job.progressStage =
    outcomeConfirmed === 'completed' ? 'Reviewed · Confirmed completed' : 'Reviewed · Confirmed stopped';
  job.progressText = note?.trim()
    ? note.trim()
    : outcomeConfirmed === 'completed'
      ? `Owner verified the action completed on ${job.assignedComputerName}.`
      : `Owner verified the action did not run on ${job.assignedComputerName}.`;
  job.completedAt = now;
  job.updatedAt = now;
  appendRemoteJobEvent(state, jobId, 'review_resolved', job.progressText);
  writeState(state);
  emitRemoteJobsChanged();
  return { ...job };
}

export async function browserReconcileRemoteComputerJobs(
  workerDeviceId: string,
  reports: WorkerApprovalOutcomeReport[],
): Promise<RemoteJob[]> {
  const state = readState();
  const reportByJobId = new Map<string, WorkerApprovalOutcomeReport>();
  for (const rep of reports) {
    reportByJobId.set(rep.jobId, rep);
  }

  const candidateIds = state.remoteJobs
    .filter(
      (j) =>
        j.assignedComputerId === workerDeviceId &&
        (j.status === 'disconnected' ||
          j.status === 'awaiting_approval' ||
          j.status === 'running' ||
          reportByJobId.has(j.id)),
    )
    .map((j) => j.id);

  const reconciled: RemoteJob[] = [];
  for (const jobId of candidateIds) {
    const curState = readState();
    const job = curState.remoteJobs.find((j) => j.id === jobId);
    if (!job) continue;

    const explicit = reportByJobId.get(jobId);
    const pendingSim = curState.pendingDisconnectOutcomes[jobId];
    const outcome: WorkerApprovalOutcomeReport['outcome'] =
      explicit?.outcome ?? pendingSim?.outcome ?? 'uncertain';
    const finalContent = explicit?.finalContent ?? pendingSim?.finalContent ?? null;
    const errorText = explicit?.errorText ?? pendingSim?.errorText ?? null;
    delete curState.pendingDisconnectOutcomes[jobId];

    const now = Date.now();
    job.connectionState = 'reconciled';
    job.approvalOutcome = outcome;
    job.updatedAt = now;

    if (outcome === 'approved_executed') {
      appendRemoteJobEvent(
        curState,
        jobId,
        'reconciled_approved_executed',
        `${job.assignedComputerName} confirmed the approved action already executed.`,
      );
      writeState(curState);
      const done = await completeBrowserRemoteJobNow(
        jobId,
        finalContent ||
          `Verified on reconnect: ${job.assignedComputerName} already executed the approved action cleanly (${job.resolvedAccountName ?? 'remote account'}).`,
      );
      if (done) reconciled.push(done);
    } else if (outcome === 'declined_blocked') {
      job.status = 'stopped';
      job.progressStage = 'Verified on return · Not executed';
      job.progressText = `${job.assignedComputerName} confirmed the action was declined and did not run.`;
      job.completedAt = now;
      appendRemoteJobEvent(curState, jobId, 'reconciled_declined_blocked', job.progressText);
      writeState(curState);
      reconciled.push({ ...job });
    } else if (outcome === 'pending') {
      job.status = 'awaiting_approval';
      job.progressStage = 'Reconnected · Still waiting for approval';
      job.progressText = `${job.assignedComputerName} is still waiting for your Approve or Decline decision.`;
      appendRemoteJobEvent(curState, jobId, 'reconciled_pending', job.progressText);
      writeState(curState);
      reconciled.push({ ...job });
    } else {
      job.status = 'needs_review';
      job.progressStage = 'Needs review';
      job.progressText =
        errorText ||
        `${job.assignedComputerName} reconnected, but the approval outcome could not be verified automatically. Review before retrying.`;
      job.errorText = errorText ?? null;
      appendRemoteJobEvent(curState, jobId, 'reconciled_needs_review', job.progressText);
      writeState(curState);
      reconciled.push({ ...job });
    }
  }

  emitRemoteJobsChanged();
  return reconciled;
}
