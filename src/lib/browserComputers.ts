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
  EnqueueWorkloadTaskInput,
  ExcludedCandidate,
  HandleComputerOfflineOutcome,
  LocalDeviceIdentity,
  NetworkActivityEntry,
  PairedComputer,
  PairingInviteView,
  PairingScope,
  RemoteComputerAccount,
  RemoteJob,
  RemoteJobDetail,
  RemoteJobEvent,
  RemoteRouteConfig,
  RemoteWorkspaceSnapshot,
  ResolveWorkloadOutcomeInput,
  RouteKind,
  RoutePrerequisiteCheck,
  RoutePrerequisiteStatus,
  UpdateComputerWorkloadPolicyInput,
  UpdateLocalComputerInput,
  UpdateRemoteRouteInput,
  WorkerApprovalOutcomeReport,
  WorkloadComputerCapacity,
  WorkloadOverview,
  WorkloadQueueItem,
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

export interface SimulatedRouteAuthState {
  status: RoutePrerequisiteStatus;
  detectedHost?: string | null;
  detectedTailnet?: string | null;
}

interface StoredComputersState {
  identity: LocalDeviceIdentity;
  lanAdvertisedHost: string;
  routes: RemoteRouteConfig[];
  simulatedRouteAuth: {
    tailscale: SimulatedRouteAuthState;
    cloudflare: SimulatedRouteAuthState;
  };
  invites: Array<PairingInviteView & { secret?: string }>;
  pairedComputers: PairedComputer[];
  activeHome: ActiveHomeConnection | null;
  activity: NetworkActivityEntry[];
  simulatedHome: SimulatedLanHomeFixture | null;
  simulatedHomesByRoute: Partial<Record<RouteKind, SimulatedLanHomeFixture>>;
  remoteAccounts: RemoteComputerAccount[];
  remoteJobs: RemoteJob[];
  remoteJobEvents: Record<string, RemoteJobEvent[]>;
  pendingDisconnectOutcomes: Record<string, PendingWorkerDisconnectOutcome>;
  workloadItems: WorkloadQueueItem[];
  simulatedBudgetBlockedComputers: Record<string, string>;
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
    autoDistributeEnabled: false,
    maxConcurrentJobs: 2,
    createdAt: now,
    updatedAt: now,
  };
}

function defaultRoutes(now: number, lanEnabled = false, lanPort = 48160): RemoteRouteConfig[] {
  return [
    {
      routeKind: 'lan',
      enabled: lanEnabled,
      endpointHost: '',
      endpointPort: lanPort,
      accessPolicyConfirmed: false,
      tailnetName: '',
      lastCheckStatus: 'off',
      lastCheckDetail: '',
      lastCheckedAt: null,
      updatedAt: now,
    },
    {
      routeKind: 'tailscale',
      enabled: false,
      endpointHost: '',
      endpointPort: 48162,
      accessPolicyConfirmed: false,
      tailnetName: '',
      lastCheckStatus: 'off',
      lastCheckDetail: '',
      lastCheckedAt: null,
      updatedAt: now,
    },
    {
      routeKind: 'cloudflare',
      enabled: false,
      endpointHost: '',
      endpointPort: 48163,
      accessPolicyConfirmed: false,
      tailnetName: '',
      lastCheckStatus: 'off',
      lastCheckDetail: '',
      lastCheckedAt: null,
      updatedAt: now,
    },
  ];
}

function defaultSimulatedRouteAuth(): StoredComputersState['simulatedRouteAuth'] {
  return {
    tailscale: { status: 'not_installed', detectedHost: null, detectedTailnet: null },
    cloudflare: { status: 'not_installed', detectedHost: null, detectedTailnet: null },
  };
}

function mergeRoutes(
  raw: RemoteRouteConfig[] | undefined,
  now: number,
  lanEnabled: boolean,
  lanPort: number,
): RemoteRouteConfig[] {
  const defaults = defaultRoutes(now, lanEnabled, lanPort);
  if (!Array.isArray(raw) || raw.length === 0) return defaults;
  return defaults.map((def) => {
    const found = raw.find((r) => r.routeKind === def.routeKind);
    if (!found) return def;
    if (def.routeKind === 'lan') {
      return { ...def, ...found, enabled: lanEnabled, endpointPort: lanPort };
    }
    return { ...def, ...found };
  });
}

function readState(): StoredComputersState {
  const now = Date.now();
  try {
    const raw = window.localStorage.getItem(BROWSER_COMPUTERS_STORAGE_KEY);
    if (!raw) {
      return {
        identity: defaultLocalIdentity(now),
        lanAdvertisedHost: '192.168.1.42',
        routes: defaultRoutes(now, false, 48160),
        simulatedRouteAuth: defaultSimulatedRouteAuth(),
        invites: [],
        pairedComputers: [],
        activeHome: null,
        activity: [],
        simulatedHome: null,
        simulatedHomesByRoute: {},
        remoteAccounts: [],
        remoteJobs: [],
        remoteJobEvents: {},
        pendingDisconnectOutcomes: {},
        workloadItems: [],
        simulatedBudgetBlockedComputers: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredComputersState>;
    const identity: LocalDeviceIdentity = {
      ...defaultLocalIdentity(now),
      ...(parsed.identity ?? {}),
      allowRemoteRuns: Boolean(parsed.identity?.allowRemoteRuns),
      autoDistributeEnabled: Boolean(parsed.identity?.autoDistributeEnabled),
      maxConcurrentJobs: Math.max(1, Math.min(8, Number(parsed.identity?.maxConcurrentJobs ?? 2))),
    };
    return {
      identity,
      lanAdvertisedHost: parsed.lanAdvertisedHost ?? '192.168.1.42',
      routes: mergeRoutes(parsed.routes, now, identity.lanEnabled, identity.lanPort),
      simulatedRouteAuth: {
        ...defaultSimulatedRouteAuth(),
        ...(parsed.simulatedRouteAuth ?? {}),
      },
      invites: Array.isArray(parsed.invites) ? parsed.invites : [],
      pairedComputers: Array.isArray(parsed.pairedComputers) ? parsed.pairedComputers : [],
      activeHome: parsed.activeHome ?? null,
      activity: Array.isArray(parsed.activity) ? parsed.activity : [],
      simulatedHome: parsed.simulatedHome ?? null,
      simulatedHomesByRoute:
        parsed.simulatedHomesByRoute && typeof parsed.simulatedHomesByRoute === 'object'
          ? parsed.simulatedHomesByRoute
          : {},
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
      workloadItems: Array.isArray(parsed.workloadItems) ? parsed.workloadItems : [],
      simulatedBudgetBlockedComputers:
        parsed.simulatedBudgetBlockedComputers &&
        typeof parsed.simulatedBudgetBlockedComputers === 'object'
          ? parsed.simulatedBudgetBlockedComputers
          : {},
    };
  } catch {
    return {
      identity: defaultLocalIdentity(now),
      lanAdvertisedHost: '192.168.1.42',
      routes: defaultRoutes(now, false, 48160),
      simulatedRouteAuth: defaultSimulatedRouteAuth(),
      invites: [],
      pairedComputers: [],
      activeHome: null,
      activity: [],
      simulatedHome: null,
      simulatedHomesByRoute: {},
      remoteAccounts: [],
      remoteJobs: [],
      remoteJobEvents: {},
      pendingDisconnectOutcomes: {},
      workloadItems: [],
      simulatedBudgetBlockedComputers: {},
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

/** Test & preview helper: configure simulated Tailscale or Cloudflare login/installation state. */
export function setSimulatedRouteAuth(
  routeKind: 'tailscale' | 'cloudflare',
  auth: SimulatedRouteAuthState,
): void {
  const state = readState();
  state.simulatedRouteAuth[routeKind] = { ...auth };
  writeState(state);
}

/** Test & preview helper: register a simulated Home computer reachable on a specific route. */
export function seedSimulatedRouteHome(
  routeKind: RouteKind,
  home: SimulatedLanHomeFixture,
): void {
  const state = readState();
  state.simulatedHomesByRoute[routeKind] = home;
  if (routeKind === 'lan') {
    state.simulatedHome = home;
  }
  writeState(state);
}

/** Test & preview helper: toggle online state for a specific route's simulated Home computer. */
export function setSimulatedRouteHomeOnline(routeKind: RouteKind, online: boolean): void {
  const state = readState();
  if (state.simulatedHomesByRoute[routeKind]) {
    state.simulatedHomesByRoute[routeKind]!.online = online;
  }
  if (routeKind === 'lan' && state.simulatedHome) {
    state.simulatedHome.online = online;
  }
  writeState(state);
}

function resolveSimulatedHomeForRoute(
  state: StoredComputersState,
  routeKind: RouteKind,
  deviceId?: string,
): SimulatedLanHomeFixture | null {
  const byRoute = state.simulatedHomesByRoute[routeKind];
  if (byRoute && (!deviceId || byRoute.deviceId === deviceId)) return byRoute;
  if (routeKind === 'lan' && state.simulatedHome && (!deviceId || state.simulatedHome.deviceId === deviceId)) {
    return state.simulatedHome;
  }
  if (deviceId) {
    for (const candidate of Object.values(state.simulatedHomesByRoute)) {
      if (candidate && candidate.deviceId === deviceId) return candidate;
    }
    if (state.simulatedHome?.deviceId === deviceId) return state.simulatedHome;
  }
  return null;
}

export function browserGetComputersOverview(): ComputersOverview {
  const state = readState();
  const now = Date.now();
  const invites: PairingInviteView[] = state.invites.map((inv) => ({
    id: inv.id,
    scope: inv.scope,
    routeKind: inv.routeKind ?? 'lan',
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
    routes: state.routes,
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
  const routeKind: RouteKind =
    input.routeKind === 'tailscale' || input.routeKind === 'cloudflare'
      ? input.routeKind
      : 'lan';

  let hostPart = `${state.lanAdvertisedHost}:${state.identity.lanPort}`;
  if (routeKind === 'lan') {
    if (!state.identity.lanEnabled) {
      state.identity.lanEnabled = true;
      state.identity.role = 'home';
    }
    hostPart = `${state.lanAdvertisedHost}:${state.identity.lanPort}`;
  } else {
    const cfg = state.routes.find((r) => r.routeKind === routeKind);
    if (!cfg || !cfg.enabled) {
      throw new Error(
        `Enable ${routeKind === 'tailscale' ? 'Tailscale' : 'Cloudflare Tunnel'} in Connection routes before generating an invite.`,
      );
    }
    const check = browserCheckRemoteRoutePrerequisites(routeKind);
    if (check.status !== 'ready') {
      const step = check.recoveryCommand
        ? ` Next step: run ${check.recoveryCommand} and click Re-check.`
        : '';
      throw new Error(
        `${check.summary}${step} Local network (LAN) continues working independently.`,
      );
    }
    const resolvedHost =
      cfg.endpointHost.trim() || check.detectedHost || (routeKind === 'tailscale' ? '100.64.0.10' : 'mbots.example.com');
    hostPart = routeKind === 'cloudflare' ? resolvedHost : `${resolvedHost}:${cfg.endpointPort || 48162}`;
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
  const scheme =
    routeKind === 'tailscale'
      ? 'mbots-ts://1/'
      : routeKind === 'cloudflare'
        ? 'mbots-cf://1/'
        : 'mbots-lan://1/';
  const inviteCode = `${scheme}${hostPart}/${id}/${secret}/${fpPrefix}`;

  const created: PairingInviteView & { secret?: string } = {
    id,
    scope,
    routeKind,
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
    routeKind,
    remoteAddr: hostPart,
    outcome: 'recorded',
    detail: `Created single-use ${routeKind.toUpperCase()} pairing invite (expires in ${ttl} min, scope: ${scope}).`,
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
  let routeKind: RouteKind;
  let rest: string;
  if (trimmed.startsWith('mbots-lan://1/')) {
    routeKind = 'lan';
    rest = trimmed.slice('mbots-lan://1/'.length);
  } else if (trimmed.startsWith('mbots-ts://1/')) {
    routeKind = 'tailscale';
    rest = trimmed.slice('mbots-ts://1/'.length);
  } else if (trimmed.startsWith('mbots-cf://1/')) {
    routeKind = 'cloudflare';
    rest = trimmed.slice('mbots-cf://1/'.length);
  } else {
    throw new Error('Pairing invite must start with mbots-lan://1/, mbots-ts://1/, or mbots-cf://1/.');
  }
  const parts = rest.split('/');
  if (parts.length !== 4) {
    throw new Error('Pairing invite format is incomplete or invalid.');
  }
  const [endpoint, inviteId, secret, fpPrefix] = parts;

  // Enforce Tailscale / Cloudflare login prerequisite check BEFORE pairing!
  if (routeKind === 'tailscale' || routeKind === 'cloudflare') {
    const auth = state.simulatedRouteAuth[routeKind];
    if (auth.status !== 'ready') {
      const check = browserCheckRemoteRoutePrerequisites(routeKind, endpoint);
      const step = check.recoveryCommand
        ? ` Next step: run ${check.recoveryCommand} and click Re-check.`
        : '';
      throw new Error(
        `${check.summary}${step} Local network (LAN) continues working independently.`,
      );
    }
  }

  const home = resolveSimulatedHomeForRoute(state, routeKind);
  const expectedEndpoint =
    home && (routeKind === 'cloudflare' ? home.host : `${home.host}:${home.port}`);
  if (!home || expectedEndpoint !== endpoint) {
    pushActivity(state, {
      eventKind: 'pairing_denied',
      deviceId: null,
      deviceName: 'Unknown computer',
      routeKind,
      remoteAddr: endpoint ?? '',
      outcome: 'denied',
      detail: `Could not reach a Home computer matching this ${routeKind.toUpperCase()} pairing invite.`,
    });
    writeState(state);
    throw new Error(`Could not reach a Home computer at ${endpoint ?? 'that address'}.`);
  }
  if (!home.online) {
    throw new Error(`Could not reach ${home.displayName} at ${endpoint}. Check that Home is online.`);
  }
  if (!home.fingerprint.toUpperCase().startsWith((fpPrefix ?? '').toUpperCase())) {
    pushActivity(state, {
      eventKind: 'pairing_denied',
      deviceId: home.deviceId,
      deviceName: home.displayName,
      routeKind,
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
      routeKind,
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
      routeKind,
      remoteAddr: endpoint ?? '',
      outcome: 'denied',
      detail: 'Pairing invite code did not match.',
    });
    writeState(state);
    throw new Error('Pairing invite code did not match.');
  }

  inv.consumed = true;
  home.revokedLocalDevice = false;

  const savedEndpoint = routeKind === 'cloudflare' ? home.host : `${home.host}:${home.port}`;
  const paired: PairedComputer = {
    deviceId: home.deviceId,
    relation: 'home_host',
    displayName: home.displayName,
    platform: home.platform,
    fingerprint: home.fingerprint,
    scope: inv.scope,
    routeKind,
    lastEndpoint: savedEndpoint,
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
    routeKind,
    remoteAddr: savedEndpoint,
    outcome: 'allowed',
    detail: `Paired with Home computer ${home.displayName} (${home.platform}) over ${routeKind.toUpperCase()}.`,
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
  const routeKind: RouteKind = rec.routeKind;

  // Enforce Tailscale / Cloudflare login check before connecting / reconnecting!
  if (routeKind === 'tailscale' || routeKind === 'cloudflare') {
    const auth = state.simulatedRouteAuth[routeKind];
    if (auth.status !== 'ready') {
      const check = browserCheckRemoteRoutePrerequisites(routeKind, rec.lastEndpoint);
      const step = check.recoveryCommand
        ? ` Next step: run ${check.recoveryCommand} and click Re-check.`
        : '';
      const msg = `${check.summary}${step} Local network (LAN) continues working independently.`;
      const latest = readState();
      if (latest.activeHome && latest.activeHome.homeDeviceId === homeDeviceId) {
        latest.activeHome.status = 'offline';
        latest.activeHome.statusReason = msg;
        writeState(latest);
      }
      throw new Error(msg);
    }
  }

  const home = resolveSimulatedHomeForRoute(state, routeKind, homeDeviceId);
  if (!home || home.deviceId !== homeDeviceId) {
    throw new Error('Could not reach Home computer on that connection route.');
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
      routeKind,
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
      routeKind,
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
  const defaultEp = routeKind === 'cloudflare' ? home.host : `${home.host}:${home.port}`;
  const endpoint = endpointOverride?.trim() || defaultEp;
  rec.lastEndpoint = endpoint;
  rec.lastSeenAt = now;
  const routeName =
    routeKind === 'tailscale'
      ? 'Tailscale'
      : routeKind === 'cloudflare'
        ? 'Cloudflare Tunnel'
        : 'LAN';
  const active: ActiveHomeConnection = {
    homeDeviceId: home.deviceId,
    homeName: home.displayName,
    homePlatform: home.platform,
    homeFingerprint: home.fingerprint,
    routeKind,
    endpoint,
    scope: rec.scope,
    status: 'connected',
    statusReason: `Encrypted ${routeName} session active.`,
    connectedAt: now,
    lastSyncedAt: now,
  };
  state.activeHome = active;
  pushActivity(state, {
    eventKind: wasOffline ? 'session_reconnected' : 'session_connected',
    deviceId: home.deviceId,
    deviceName: home.displayName,
    routeKind,
    remoteAddr: endpoint,
    outcome: wasOffline ? 'reconnected' : 'allowed',
    detail: wasOffline
      ? `Reconnected to Home computer over encrypted ${routeName} session.`
      : `Connected to Home computer over encrypted ${routeName} session.`,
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
    routeKind: state.activeHome.routeKind ?? 'lan',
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
  const routeKind: RouteKind = state.activeHome.routeKind ?? 'lan';
  const home = resolveSimulatedHomeForRoute(state, routeKind, state.activeHome.homeDeviceId);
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

export function browserListNetworkActivity(
  limit = 50,
  routeKind?: RouteKind | 'all' | null,
): NetworkActivityEntry[] {
  const state = readState();
  const filtered =
    routeKind && routeKind !== 'all'
      ? state.activity.filter((e) => e.routeKind === routeKind)
      : state.activity;
  return filtered.slice(0, Math.max(1, Math.min(200, limit)));
}

export function browserListRemoteRouteConfigs(): RemoteRouteConfig[] {
  return readState().routes;
}

export function browserCheckRemoteRoutePrerequisites(
  routeKind: RouteKind,
  hostnameOverride?: string,
): RoutePrerequisiteCheck {
  const state = readState();
  const now = Date.now();
  const cfg = state.routes.find((r) => r.routeKind === routeKind) ?? defaultRoutes(now)[0]!;

  if (routeKind === 'lan') {
    const check: RoutePrerequisiteCheck = {
      routeKind: 'lan',
      status: 'ready',
      summary: state.identity.lanEnabled
        ? `Local network service ready at ${state.lanAdvertisedHost}:${state.identity.lanPort} (independent of Tailscale & Cloudflare).`
        : 'Local network (LAN) works directly on your Wi-Fi or Ethernet without external accounts.',
      nextSteps: [
        'Local network (LAN) stays completely independent of Tailscale and Cloudflare.',
      ],
      recoveryCommand: null,
      detectedHost: state.lanAdvertisedHost,
      detectedTailnet: null,
      policyTemplate: null,
      checkedAt: now,
    };
    cfg.lastCheckStatus = check.status;
    cfg.lastCheckDetail = check.summary;
    cfg.lastCheckedAt = now;
    writeState(state);
    return check;
  }

  if (routeKind === 'tailscale') {
    const port = cfg.endpointPort || 48162;
    const policyTemplate = `grants: allow autogroup:member -> tag:mbots-home on tcp:${port} only`;
    const auth = state.simulatedRouteAuth.tailscale;
    let check: RoutePrerequisiteCheck;
    if (auth.status === 'ready') {
      const host = auth.detectedHost || cfg.endpointHost || 'studio-home.founder.ts.net';
      const tailnet = auth.detectedTailnet || 'founder.ts.net';
      check = {
        routeKind: 'tailscale',
        status: 'ready',
        summary: `Tailscale is signed in on ${tailnet} (${host}).`,
        nextSteps: [
          `Keep your Tailscale Grants limited strictly to port ${port} for M Bots.`,
          'Browser control, approvals, and AI provider credentials remain on each host.',
        ],
        recoveryCommand: null,
        detectedHost: host,
        detectedTailnet: tailnet,
        policyTemplate,
        checkedAt: now,
      };
      if (!cfg.endpointHost) cfg.endpointHost = host;
      cfg.tailnetName = tailnet;
    } else if (auth.status === 'login_expired') {
      check = {
        routeKind: 'tailscale',
        status: 'login_expired',
        summary: 'Your Tailscale login expired on this computer.',
        nextSteps: [
          'Sign back in to Tailscale to renew this computer’s node key.',
          'Run tailscale login (or re-authenticate in the Tailscale app), then click Re-check.',
          'Local network (LAN) continues working independently.',
        ],
        recoveryCommand: 'tailscale login',
        detectedHost: auth.detectedHost ?? null,
        detectedTailnet: auth.detectedTailnet ?? null,
        policyTemplate,
        checkedAt: now,
      };
    } else if (auth.status === 'needs_sign_in') {
      check = {
        routeKind: 'tailscale',
        status: 'needs_sign_in',
        summary: 'Tailscale is installed, but this computer is not signed in.',
        nextSteps: [
          'Run tailscale login or sign in from the Tailscale app.',
          `Confirm your Tailscale Grants allow port ${port} between your computers, then click Re-check.`,
          'Local network (LAN) continues working independently.',
        ],
        recoveryCommand: 'tailscale login',
        detectedHost: auth.detectedHost ?? null,
        detectedTailnet: auth.detectedTailnet ?? null,
        policyTemplate,
        checkedAt: now,
      };
    } else if (auth.status === 'offline') {
      check = {
        routeKind: 'tailscale',
        status: 'offline',
        summary: 'Tailscale is currently disconnected on this computer.',
        nextSteps: [
          'Reconnect Tailscale (tailscale up), then click Re-check.',
          'Local network (LAN) continues working independently.',
        ],
        recoveryCommand: 'tailscale up',
        detectedHost: auth.detectedHost ?? null,
        detectedTailnet: auth.detectedTailnet ?? null,
        policyTemplate,
        checkedAt: now,
      };
    } else {
      check = {
        routeKind: 'tailscale',
        status: 'not_installed',
        summary: 'Tailscale is not installed on this computer yet.',
        nextSteps: [
          'Install the official Tailscale app on both computers and sign in to your private tailnet.',
          `Add a Tailscale Grants rule restricting access to port ${port} for M Bots only.`,
          'Click Re-check once Tailscale is running. Local network (LAN) continues working independently.',
        ],
        recoveryCommand: 'tailscale login',
        detectedHost: null,
        detectedTailnet: null,
        policyTemplate,
        checkedAt: now,
      };
    }
    cfg.lastCheckStatus = check.status;
    cfg.lastCheckDetail = check.summary;
    cfg.lastCheckedAt = now;
    if (check.status === 'login_expired' || check.status === 'needs_sign_in') {
      pushActivity(state, {
        eventKind: 'route_auth_expired',
        deviceId: state.identity.deviceId,
        deviceName: state.identity.displayName,
        routeKind: 'tailscale',
        remoteAddr: check.detectedHost ?? 'local',
        outcome: 'denied',
        detail: check.summary,
      });
    }
    writeState(state);
    return check;
  }

  // Cloudflare Tunnel + Cloudflare Access
  const port = cfg.endpointPort || 48163;
  const host = (hostnameOverride ?? cfg.endpointHost).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  const hostLabel = host || 'mbots.yourdomain.com';
  const policyTemplate = `1. Expose only local M Bots port: cloudflared tunnel --url tcp://127.0.0.1:${port}\n2. Protect https://${hostLabel} with a Cloudflare Access policy limited to your own email.\n3. Sign in on paired computers: cloudflared access login https://${hostLabel}`;
  const auth = state.simulatedRouteAuth.cloudflare;
  let check: RoutePrerequisiteCheck;
  if (auth.status === 'not_installed') {
    check = {
      routeKind: 'cloudflare',
      status: 'not_installed',
      summary: 'Cloudflare Tunnel client (cloudflared) is not installed on this computer.',
      nextSteps: [
        'Install the official cloudflared client on both computers.',
        'Pair your tunnel hostname with a Cloudflare Access policy before turning Cloudflare on.',
        'Click Re-check after installing. Local network (LAN) continues working independently.',
      ],
      recoveryCommand: null,
      detectedHost: host || null,
      detectedTailnet: null,
      policyTemplate,
      checkedAt: now,
    };
  } else if (!host) {
    check = {
      routeKind: 'cloudflare',
      status: 'misconfigured',
      summary: 'Enter your Cloudflare Tunnel HTTPS hostname first.',
      nextSteps: [
        'Point your Cloudflare Tunnel exclusively to M Bots local service port (never browser control or provider credentials).',
        'Enter your domain hostname (for example, mbots.yourdomain.com) and confirm Cloudflare Access protection.',
      ],
      recoveryCommand: null,
      detectedHost: null,
      detectedTailnet: null,
      policyTemplate,
      checkedAt: now,
    };
  } else if (!hostnameOverride && !cfg.accessPolicyConfirmed) {
    check = {
      routeKind: 'cloudflare',
      status: 'access_policy_required',
      summary: 'Confirm that Cloudflare Access protects this tunnel hostname before enabling.',
      nextSteps: [
        `Create a Cloudflare Access policy for https://${host} limited to your own identity.`,
        'Check the Cloudflare Access confirmation box, then click Re-check.',
      ],
      recoveryCommand: `cloudflared access login https://${host}`,
      detectedHost: host,
      detectedTailnet: null,
      policyTemplate,
      checkedAt: now,
    };
  } else if (auth.status === 'ready') {
    check = {
      routeKind: 'cloudflare',
      status: 'ready',
      summary: `Cloudflare Access login verified for ${host}.`,
      nextSteps: [
        'Keep Cloudflare Access enforced on this hostname and expose only the M Bots service.',
        'Every invite still expires in 10 minutes and verifies the Home device fingerprint.',
      ],
      recoveryCommand: null,
      detectedHost: host,
      detectedTailnet: null,
      policyTemplate,
      checkedAt: now,
    };
  } else {
    const expired = auth.status === 'login_expired';
    check = {
      routeKind: 'cloudflare',
      status: expired ? 'login_expired' : 'needs_sign_in',
      summary: expired
        ? `Your Cloudflare Access login for ${host} expired.`
        : `Sign in with Cloudflare Access before connecting to ${host}.`,
      nextSteps: [
        `Run cloudflared access login https://${host} to refresh your Cloudflare Access session.`,
        'Click Re-check after signing in to resume pairing or reconnecting over Cloudflare.',
        'Local network (LAN) continues working independently.',
      ],
      recoveryCommand: `cloudflared access login https://${host}`,
      detectedHost: host,
      detectedTailnet: null,
      policyTemplate,
      checkedAt: now,
    };
  }
  cfg.lastCheckStatus = check.status;
  cfg.lastCheckDetail = check.summary;
  cfg.lastCheckedAt = now;
  if (check.status === 'login_expired' || check.status === 'needs_sign_in') {
    pushActivity(state, {
      eventKind: 'route_auth_expired',
      deviceId: state.identity.deviceId,
      deviceName: state.identity.displayName,
      routeKind: 'cloudflare',
      remoteAddr: host || 'local',
      outcome: 'denied',
      detail: check.summary,
    });
  }
  writeState(state);
  return check;
}

export function browserUpdateRemoteRouteConfig(
  input: UpdateRemoteRouteInput,
): ComputersOverview {
  const state = readState();
  const cfg = state.routes.find((r) => r.routeKind === input.routeKind);
  if (!cfg) throw new Error('Connection route not found.');

  if (input.endpointHost !== undefined && input.endpointHost !== null) {
    const raw = input.endpointHost.trim();
    if (input.routeKind === 'cloudflare' && raw) {
      if (/^http:\/\//i.test(raw)) {
        throw new Error('Cloudflare Tunnel routes require an HTTPS hostname, not http://.');
      }
      const clean = raw.replace(/^https:\/\//i, '').replace(/\/+$/, '').toLowerCase();
      if (!clean.includes('.') || /[\s/@?#:]/.test(clean)) {
        throw new Error('Enter a valid Cloudflare Tunnel domain hostname (for example, mbots.yourdomain.com).');
      }
      cfg.endpointHost = clean;
    } else {
      cfg.endpointHost = raw.slice(0, 200);
    }
  }
  if (input.endpointPort !== undefined && input.endpointPort !== null) {
    if (input.endpointPort !== 0 && (input.endpointPort < 1024 || input.endpointPort > 65535)) {
      throw new Error('Choose a service port between 1024 and 65535.');
    }
    cfg.endpointPort = input.endpointPort || cfg.endpointPort;
  }
  if (input.accessPolicyConfirmed !== undefined && input.accessPolicyConfirmed !== null) {
    cfg.accessPolicyConfirmed = input.accessPolicyConfirmed;
  }
  if (input.enabled !== undefined && input.enabled !== null) {
    if (input.enabled && input.routeKind === 'cloudflare') {
      if (!cfg.endpointHost) {
        throw new Error('Enter your Cloudflare Tunnel HTTPS hostname before enabling Cloudflare.');
      }
      if (!cfg.accessPolicyConfirmed) {
        throw new Error('Confirm that a Cloudflare Access policy protects this tunnel hostname before turning Cloudflare on.');
      }
    }
    cfg.enabled = input.enabled;
    if (input.routeKind === 'lan') {
      state.identity.lanEnabled = input.enabled;
    } else {
      const label = input.routeKind === 'tailscale' ? 'Tailscale' : 'Cloudflare Tunnel';
      pushActivity(state, {
        eventKind: input.enabled ? 'route_enabled' : 'route_disabled',
        deviceId: state.identity.deviceId,
        deviceName: state.identity.displayName,
        routeKind: input.routeKind,
        remoteAddr: cfg.endpointHost || 'local',
        outcome: input.enabled ? 'allowed' : 'recorded',
        detail: input.enabled
          ? `${label} remote access turned on (LAN stays independent).`
          : `${label} remote access turned off.`,
      });
    }
  }
  cfg.updatedAt = Date.now();
  writeState(state);
  return browserGetComputersOverview();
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

// -----------------------------------------------------------------------------
// B.19 Automatic Workload Distribution (Browser Preview & Offline Test Parity)
// -----------------------------------------------------------------------------

interface BrowserAccountCandidate {
  accountId: string;
  providerId: 'codex' | 'claude' | 'opencode' | 'antigravity';
  name: string;
  defaultModel: string | null;
  supportsIsolation: boolean;
}

interface BrowserMachineCandidate {
  computerId: string;
  displayName: string;
  platform: ComputerPlatform;
  routeKind: string;
  isLocal: boolean;
  online: boolean;
  status: string;
  autoEligible: boolean;
  maxConcurrentJobs: number;
  activeJobs: number;
  accounts: BrowserAccountCandidate[];
  budgetReason: string | null;
}

function browserProviderSupportsIsolation(pid: string): boolean {
  return pid === 'claude' || pid === 'opencode';
}

function buildBrowserMachineCandidates(state: StoredComputersState): BrowserMachineCandidate[] {
  const activeCounts = new Map<string, number>();
  for (const item of state.workloadItems) {
    if (item.selectedComputerId && (item.status === 'running' || item.status === 'assigned')) {
      activeCounts.set(item.selectedComputerId, (activeCounts.get(item.selectedComputerId) ?? 0) + 1);
    }
  }
  for (const job of state.remoteJobs) {
    if (job.status === 'queued' || job.status === 'running' || job.status === 'awaiting_approval') {
      activeCounts.set(job.assignedComputerId, (activeCounts.get(job.assignedComputerId) ?? 0) + 1);
    }
  }

  const localRemoteSynced = state.remoteAccounts.filter(
    (a) => a.computerId === 'local' && a.state === 'ready' && a.autoEligible,
  );
  const localAccounts: BrowserAccountCandidate[] =
    localRemoteSynced.length > 0
      ? localRemoteSynced.map((a) => ({
          accountId: a.accountId,
          providerId: a.providerId,
          name: a.name,
          defaultModel: a.defaultModel,
          supportsIsolation: a.supportsIsolation && browserProviderSupportsIsolation(a.providerId),
        }))
      : [
          {
            accountId: 'sys-claude',
            providerId: 'claude',
            name: `Claude · ${state.identity.displayName}`,
            defaultModel: 'sonnet',
            supportsIsolation: true,
          },
        ];

  const machines: BrowserMachineCandidate[] = [
    {
      computerId: 'local',
      displayName: state.identity.displayName,
      platform: state.identity.platform,
      routeKind: 'local',
      isLocal: true,
      online: true,
      status: 'local',
      autoEligible: true,
      maxConcurrentJobs: Math.max(1, Math.min(8, state.identity.maxConcurrentJobs ?? 2)),
      activeJobs: activeCounts.get('local') ?? 0,
      accounts: localAccounts,
      budgetReason: state.simulatedBudgetBlockedComputers.local ?? null,
    },
  ];

  for (const pc of state.pairedComputers) {
    const accounts = state.remoteAccounts
      .filter((a) => a.computerId === pc.deviceId && a.state === 'ready' && a.autoEligible)
      .map((a) => ({
        accountId: a.accountId,
        providerId: a.providerId,
        name: a.name,
        defaultModel: a.defaultModel,
        supportsIsolation: a.supportsIsolation && browserProviderSupportsIsolation(a.providerId),
      }));
    const isPaired = pc.status === 'paired';
    machines.push({
      computerId: pc.deviceId,
      displayName: pc.displayName,
      platform: pc.platform,
      routeKind: pc.routeKind,
      isLocal: false,
      online: isPaired && pc.online,
      status: pc.status,
      autoEligible: isPaired && (pc.autoEligible ?? true),
      maxConcurrentJobs: Math.max(1, Math.min(8, pc.maxConcurrentJobs ?? 2)),
      activeJobs: activeCounts.get(pc.deviceId) ?? 0,
      accounts,
      budgetReason: state.simulatedBudgetBlockedComputers[pc.deviceId] ?? null,
    });
  }

  return machines;
}

function evaluateBrowserMachine(
  m: BrowserMachineCandidate,
  opts: {
    requiresBrowser: boolean;
    requiresConnectedAppId: string | null;
    requiresProtectedKnowledge: boolean;
    preferredAccountId: string | null;
    isAutoMode: boolean;
  },
): { ok: true; account: BrowserAccountCandidate; hasFreeSlot: boolean } | { ok: false; reason: string } {
  if (m.status === 'revoked') return { ok: false, reason: 'Access was revoked for this computer.' };
  if (!m.online) return { ok: false, reason: `${m.displayName} is currently offline.` };
  if (opts.isAutoMode && !m.autoEligible) {
    return {
      ok: false,
      reason: `${m.displayName} is opted out of automatic workload distribution.`,
    };
  }
  if (opts.requiresBrowser && !m.isLocal) {
    return {
      ok: false,
      reason: 'Browser automation stays strictly on its host computer (This computer).',
    };
  }
  if (opts.requiresConnectedAppId && !m.isLocal) {
    return {
      ok: false,
      reason: 'Connected App credentials and approval gates stay strictly on their host computer.',
    };
  }
  if (m.budgetReason) return { ok: false, reason: m.budgetReason };
  if (m.accounts.length === 0) return { ok: false, reason: `${m.displayName} has no ready AI accounts.` };

  let pool = opts.preferredAccountId
    ? m.accounts.filter((a) => a.accountId === opts.preferredAccountId)
    : m.accounts;
  if (pool.length === 0) {
    return { ok: false, reason: `Assigned account is not ready on ${m.displayName}.` };
  }
  if (opts.requiresProtectedKnowledge) {
    pool = pool.filter((a) => a.supportsIsolation);
    if (pool.length === 0) {
      return {
        ok: false,
        reason: 'Protected Library knowledge requires an isolated Claude Code or OpenCode account.',
      };
    }
  }
  return { ok: true, account: pool[0]!, hasFreeSlot: m.activeJobs < m.maxConcurrentJobs };
}

/** Test & preview helper: configure a simulated budget block on a computer. */
export function setSimulatedComputerBudgetBlock(
  computerId: string,
  reason: string | null,
): void {
  const state = readState();
  if (!reason) delete state.simulatedBudgetBlockedComputers[computerId];
  else state.simulatedBudgetBlockedComputers[computerId] = reason;
  writeState(state);
}

/** Test & preview helper: toggle whether a paired computer is currently online. */
export function setPairedComputerOnline(deviceId: string, online: boolean): void {
  const state = readState();
  const pc = state.pairedComputers.find((c) => c.deviceId === deviceId);
  if (pc) {
    pc.online = online;
    writeState(state);
  }
}

export function browserGetWorkloadOverview(): WorkloadOverview {
  const state = readState();
  const candidates = buildBrowserMachineCandidates(state);
  const computers: WorkloadComputerCapacity[] = candidates.map((c) => ({
    computerId: c.computerId,
    displayName: c.displayName,
    platform: c.platform,
    routeKind: c.routeKind,
    isLocal: c.isLocal,
    online: c.online,
    status: c.status,
    autoEligible: c.autoEligible,
    maxConcurrentJobs: c.maxConcurrentJobs,
    activeJobs: c.activeJobs,
    readyAccounts: c.accounts.length,
    isolatedReadyAccounts: c.accounts.filter((a) => a.supportsIsolation).length,
    budgetBlocked: Boolean(c.budgetReason),
    budgetReason: c.budgetReason,
    quotaExhausted: false,
    quotaReason: null,
  }));
  return {
    autoDistributeEnabled: Boolean(state.identity.autoDistributeEnabled),
    computers,
    items: [...state.workloadItems].sort((a, b) => b.createdAt - a.createdAt),
  };
}

export function browserSetAutoDistributeEnabled(enabled: boolean): WorkloadOverview {
  const state = readState();
  state.identity.autoDistributeEnabled = enabled;
  state.identity.updatedAt = Date.now();
  pushActivity(state, {
    eventKind: enabled ? 'workload_auto_enabled' : 'workload_auto_disabled',
    deviceId: state.identity.deviceId,
    deviceName: state.identity.displayName,
    routeKind: 'lan',
    remoteAddr: 'local',
    outcome: enabled ? 'allowed' : 'recorded',
    detail: enabled
      ? 'Automatic workload distribution turned on for Auto-assigned bots.'
      : 'Automatic workload distribution turned off.',
  });
  writeState(state);
  return browserGetWorkloadOverview();
}

export function browserUpdateComputerWorkloadPolicy(
  input: UpdateComputerWorkloadPolicyInput,
): WorkloadOverview {
  const state = readState();
  const cleanId = input.computerId.trim();
  if (cleanId === 'local') {
    if (input.maxConcurrentJobs != null) {
      state.identity.maxConcurrentJobs = Math.max(1, Math.min(8, input.maxConcurrentJobs));
    }
    state.identity.updatedAt = Date.now();
  } else {
    const pc = state.pairedComputers.find((c) => c.deviceId === cleanId);
    if (!pc) throw new Error('Paired computer was not found.');
    if (input.autoEligible != null) pc.autoEligible = input.autoEligible;
    if (input.maxConcurrentJobs != null) {
      pc.maxConcurrentJobs = Math.max(1, Math.min(8, input.maxConcurrentJobs));
    }
  }
  writeState(state);
  return browserGetWorkloadOverview();
}

export function browserEnqueueWorkloadTask(input: EnqueueWorkloadTaskInput): WorkloadQueueItem {
  const state = readState();
  const cleanPrompt = input.promptText.trim();
  if (!cleanPrompt) throw new Error('Task prompt cannot be empty.');
  const cleanIdem = input.idempotencyKey?.trim() || null;
  if (cleanIdem) {
    const existing = state.workloadItems.find((i) => i.idempotencyKey === cleanIdem);
    if (existing) return { ...existing };
  }

  const db = browserRuntime.readBrowserDb();
  const minion = db.minions.find((m) => m.id === input.minionId);
  if (!minion) throw new Error('Bot not found.');

  const requiresProtected =
    input.requiresProtectedKnowledge ?? hasProtectedLibraryKnowledgeInBrowser();
  const placementMode: 'pinned' | 'auto' =
    minion.computerAssignmentMode === 'auto' ? 'auto' : 'pinned';
  const pinnedTarget =
    placementMode === 'pinned' ? minion.assignedComputerId || 'local' : null;
  const now = Date.now();

  const onlineOverride = input.onlineComputerIds
    ? new Set(input.onlineComputerIds)
    : null;
  const candidates = buildBrowserMachineCandidates(state).map((c) =>
    !c.isLocal && onlineOverride ? { ...c, online: c.status === 'paired' && onlineOverride.has(c.computerId) } : c,
  );

  const excluded: ExcludedCandidate[] = [];
  const eligible: Array<{
    m: BrowserMachineCandidate;
    account: BrowserAccountCandidate;
    hasFreeSlot: boolean;
  }> = [];

  if (placementMode === 'pinned') {
    for (const c of candidates) {
      if (c.computerId !== pinnedTarget) {
        excluded.push({
          computerId: c.computerId,
          computerName: c.displayName,
          reason: `${minion.name} is pinned to a specific computer and never moves automatically.`,
        });
        continue;
      }
      const ev = evaluateBrowserMachine(c, {
        requiresBrowser: Boolean(input.requiresBrowser),
        requiresConnectedAppId: input.requiresConnectedAppId ?? null,
        requiresProtectedKnowledge: requiresProtected,
        preferredAccountId: minion.remoteAccountId ?? null,
        isAutoMode: false,
      });
      if (ev.ok) eligible.push({ m: c, account: ev.account, hasFreeSlot: ev.hasFreeSlot });
      else excluded.push({ computerId: c.computerId, computerName: c.displayName, reason: ev.reason });
    }
  } else if (!state.identity.autoDistributeEnabled) {
    for (const c of candidates) {
      if (!c.isLocal) {
        excluded.push({
          computerId: c.computerId,
          computerName: c.displayName,
          reason: 'Automatic workload distribution is turned off.',
        });
        continue;
      }
      const ev = evaluateBrowserMachine(c, {
        requiresBrowser: Boolean(input.requiresBrowser),
        requiresConnectedAppId: input.requiresConnectedAppId ?? null,
        requiresProtectedKnowledge: requiresProtected,
        preferredAccountId: null,
        isAutoMode: false,
      });
      if (ev.ok) eligible.push({ m: c, account: ev.account, hasFreeSlot: ev.hasFreeSlot });
      else excluded.push({ computerId: c.computerId, computerName: c.displayName, reason: ev.reason });
    }
  } else {
    for (const c of candidates) {
      const ev = evaluateBrowserMachine(c, {
        requiresBrowser: Boolean(input.requiresBrowser),
        requiresConnectedAppId: input.requiresConnectedAppId ?? null,
        requiresProtectedKnowledge: requiresProtected,
        preferredAccountId: null,
        isAutoMode: true,
      });
      if (ev.ok) eligible.push({ m: c, account: ev.account, hasFreeSlot: ev.hasFreeSlot });
      else excluded.push({ computerId: c.computerId, computerName: c.displayName, reason: ev.reason });
    }
  }

  eligible.sort((a, b) => {
    if (a.hasFreeSlot !== b.hasFreeSlot) return a.hasFreeSlot ? -1 : 1;
    if (a.m.activeJobs !== b.m.activeJobs) return a.m.activeJobs - b.m.activeJobs;
    const ra = a.m.activeJobs / Math.max(1, a.m.maxConcurrentJobs);
    const rb = b.m.activeJobs / Math.max(1, b.m.maxConcurrentJobs);
    if (ra !== rb) return ra - rb;
    if (a.m.isLocal !== b.m.isLocal) return a.m.isLocal ? -1 : 1;
    return a.m.computerId.localeCompare(b.m.computerId);
  });

  const best = eligible[0] ?? null;
  let item: WorkloadQueueItem;
  if (best) {
    const running = best.hasFreeSlot;
    item = {
      id: makeId('wl'),
      idempotencyKey: cleanIdem,
      minionId: minion.id,
      minionName: minion.name,
      threadId: input.threadId ?? null,
      promptText: cleanPrompt,
      hasSideEffectRisk: Boolean(input.hasSideEffectRisk),
      requiresBrowser: Boolean(input.requiresBrowser),
      requiresConnectedAppId: input.requiresConnectedAppId ?? null,
      requiresProtectedKnowledge: requiresProtected,
      placementMode,
      pinnedComputerId: pinnedTarget,
      selectedComputerId: best.m.computerId,
      selectedComputerName: best.m.displayName,
      selectedAccountId: best.account.accountId,
      selectedProviderId: best.account.providerId,
      selectedModelId: best.account.defaultModel,
      remoteJobId: null,
      status: running ? 'running' : 'queued',
      decisionReason: running
        ? placementMode === 'pinned'
          ? `Pinned to ${best.m.displayName} (${best.m.activeJobs + 1}/${best.m.maxConcurrentJobs} active · ${best.account.name}).`
          : `Auto-balanced to ${best.m.displayName} (${best.m.activeJobs + 1}/${best.m.maxConcurrentJobs} active · ${best.account.name}, within budget).`
        : `Queued for ${best.m.displayName} (${best.m.activeJobs}/${best.m.maxConcurrentJobs} slots busy).`,
      excludedCandidates: excluded,
      singleExecutorLeaseId: running ? makeId('lease') : null,
      attemptCount: 1,
      reassignedFromComputerId: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
  } else {
    const pinnedEx = pinnedTarget ? excluded.find((e) => e.computerId === pinnedTarget) : null;
    const pinnedOffline = Boolean(
      placementMode === 'pinned' && pinnedEx && /offline/i.test(pinnedEx.reason),
    );
    item = {
      id: makeId('wl'),
      idempotencyKey: cleanIdem,
      minionId: minion.id,
      minionName: minion.name,
      threadId: input.threadId ?? null,
      promptText: cleanPrompt,
      hasSideEffectRisk: Boolean(input.hasSideEffectRisk),
      requiresBrowser: Boolean(input.requiresBrowser),
      requiresConnectedAppId: input.requiresConnectedAppId ?? null,
      requiresProtectedKnowledge: requiresProtected,
      placementMode,
      pinnedComputerId: pinnedTarget,
      selectedComputerId: null,
      selectedComputerName: '',
      selectedAccountId: null,
      selectedProviderId: null,
      selectedModelId: null,
      remoteJobId: null,
      status: pinnedOffline ? 'paused_offline' : 'blocked',
      decisionReason: pinnedOffline
        ? `Pinned to ${pinnedEx?.computerName ?? 'paired computer'}, which is offline — pinned bots never move to another computer.`
        : `No eligible computer available: ${excluded[0]?.reason ?? 'check computer availability and budgets.'}`,
      excludedCandidates: excluded,
      singleExecutorLeaseId: null,
      attemptCount: 1,
      reassignedFromComputerId: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
  }

  state.workloadItems.unshift(item);
  writeState(state);
  return { ...item };
}

export function browserCompleteWorkloadItem(
  itemId: string,
  status: 'completed' | 'stopped',
  note?: string | null,
): WorkloadQueueItem {
  const state = readState();
  const item = state.workloadItems.find((i) => i.id === itemId);
  if (!item) throw new Error('Workload item was not found.');
  const now = Date.now();
  item.status = status;
  if (note?.trim()) item.decisionReason = note.trim();
  item.updatedAt = now;
  item.completedAt = now;
  writeState(state);
  return { ...item };
}

export function browserHandleComputerOffline(
  computerId: string,
): HandleComputerOfflineOutcome {
  const state = readState();
  const pc = state.pairedComputers.find((c) => c.deviceId === computerId);
  if (pc) pc.online = false;

  const now = Date.now();
  const affected = state.workloadItems.filter(
    (i) =>
      i.selectedComputerId === computerId &&
      (i.status === 'queued' || i.status === 'assigned' || i.status === 'running'),
  );
  const reassignedItems: WorkloadQueueItem[] = [];
  const pausedPinnedItems: WorkloadQueueItem[] = [];
  const needsReviewItems: WorkloadQueueItem[] = [];

  for (const item of affected) {
    const inFlight = item.status === 'assigned' || item.status === 'running';
    if (inFlight && item.hasSideEffectRisk) {
      item.status = 'needs_review';
      item.decisionReason = `${item.selectedComputerName} went offline while a side-effecting task was in flight. Outcome is uncertain — M Bots will not repeat or move this action automatically. Verify outcome when ${item.selectedComputerName} returns.`;
      item.updatedAt = now;
      needsReviewItems.push({ ...item });
      continue;
    }
    if (item.placementMode === 'pinned') {
      item.status = 'paused_offline';
      item.decisionReason = `Pinned to ${item.selectedComputerName}, which went offline — waiting for ${item.selectedComputerName} to return instead of moving to another computer.`;
      item.updatedAt = now;
      pausedPinnedItems.push({ ...item });
      continue;
    }

    const candidates = buildBrowserMachineCandidates(state);
    const excluded: ExcludedCandidate[] = [];
    const eligible: Array<{
      m: BrowserMachineCandidate;
      account: BrowserAccountCandidate;
      hasFreeSlot: boolean;
    }> = [];
    for (const c of candidates) {
      if (c.computerId === computerId) {
        excluded.push({
          computerId: c.computerId,
          computerName: c.displayName,
          reason: `${c.displayName} went offline.`,
        });
        continue;
      }
      const ev = evaluateBrowserMachine(c, {
        requiresBrowser: item.requiresBrowser,
        requiresConnectedAppId: item.requiresConnectedAppId,
        requiresProtectedKnowledge: item.requiresProtectedKnowledge,
        preferredAccountId: null,
        isAutoMode: Boolean(state.identity.autoDistributeEnabled),
      });
      if (ev.ok) eligible.push({ m: c, account: ev.account, hasFreeSlot: ev.hasFreeSlot });
      else excluded.push({ computerId: c.computerId, computerName: c.displayName, reason: ev.reason });
    }
    eligible.sort((a, b) => {
      if (a.hasFreeSlot !== b.hasFreeSlot) return a.hasFreeSlot ? -1 : 1;
      if (a.m.activeJobs !== b.m.activeJobs) return a.m.activeJobs - b.m.activeJobs;
      if (a.m.isLocal !== b.m.isLocal) return a.m.isLocal ? -1 : 1;
      return a.m.computerId.localeCompare(b.m.computerId);
    });
    const best = eligible[0] ?? null;
    if (best) {
      const prevName = item.selectedComputerName;
      item.reassignedFromComputerId = computerId;
      item.selectedComputerId = best.m.computerId;
      item.selectedComputerName = best.m.displayName;
      item.selectedAccountId = best.account.accountId;
      item.selectedProviderId = best.account.providerId;
      item.selectedModelId = best.account.defaultModel;
      item.status = best.hasFreeSlot ? 'running' : 'queued';
      item.singleExecutorLeaseId = best.hasFreeSlot ? makeId('lease') : null;
      item.attemptCount += 1;
      item.excludedCandidates = excluded;
      item.decisionReason = `Moved from offline ${prevName} to ${best.m.displayName} (${best.m.activeJobs + (best.hasFreeSlot ? 1 : 0)}/${best.m.maxConcurrentJobs} active · ${best.account.name}, read-only/pre-start safe).`;
      item.updatedAt = now;
      reassignedItems.push({ ...item });
    } else {
      item.status = 'paused_offline';
      item.singleExecutorLeaseId = null;
      item.excludedCandidates = excluded;
      item.decisionReason = `${item.selectedComputerName} went offline and no other eligible computer is available right now.`;
      item.updatedAt = now;
      pausedPinnedItems.push({ ...item });
    }
  }

  writeState(state);
  return { computerId, reassignedItems, pausedPinnedItems, needsReviewItems };
}

export function browserResolveWorkloadNeedsReview(
  input: ResolveWorkloadOutcomeInput,
): WorkloadQueueItem {
  const state = readState();
  const item = state.workloadItems.find((i) => i.id === input.itemId);
  if (!item) throw new Error('Workload item was not found.');
  if (item.status !== 'needs_review') {
    throw new Error('Only items marked Needs review can be resolved here.');
  }
  const now = Date.now();
  if (input.outcome === 'completed') {
    item.status = 'completed';
    item.decisionReason =
      input.note?.trim() ||
      'Owner verified the action already completed on the original computer — closed without repeating.';
    item.completedAt = now;
  } else if (input.outcome === 'stopped') {
    item.status = 'stopped';
    item.decisionReason =
      input.note?.trim() || 'Owner stopped uncertain task to avoid repeating an action.';
    item.completedAt = now;
  } else {
    const candidates = buildBrowserMachineCandidates(state);
    const eligible = candidates
      .filter(
        (c) =>
          item.placementMode !== 'pinned' || c.computerId === item.pinnedComputerId,
      )
      .map((c) => ({
        c,
        ev: evaluateBrowserMachine(c, {
          requiresBrowser: item.requiresBrowser,
          requiresConnectedAppId: item.requiresConnectedAppId,
          requiresProtectedKnowledge: item.requiresProtectedKnowledge,
          preferredAccountId: null,
          isAutoMode: item.placementMode === 'auto' && Boolean(state.identity.autoDistributeEnabled),
        }),
      }))
      .filter(
        (x): x is { c: BrowserMachineCandidate; ev: { ok: true; account: BrowserAccountCandidate; hasFreeSlot: boolean } } =>
          x.ev.ok,
      );
    if (eligible.length === 0) {
      throw new Error('No eligible online computer is available right now.');
    }
    const chosen = eligible[0]!;
    item.reassignedFromComputerId = item.selectedComputerId;
    item.selectedComputerId = chosen.c.computerId;
    item.selectedComputerName = chosen.c.displayName;
    item.selectedAccountId = chosen.ev.account.accountId;
    item.selectedProviderId = chosen.ev.account.providerId;
    item.selectedModelId = chosen.ev.account.defaultModel;
    item.status = 'running';
    item.singleExecutorLeaseId = makeId('lease');
    item.attemptCount += 1;
    item.decisionReason =
      input.note?.trim() ||
      `Verified original computer never executed action; dispatched once to ${chosen.c.displayName}.`;
  }
  item.updatedAt = now;
  writeState(state);
  return { ...item };
}
