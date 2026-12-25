/**
 * End-to-End Encrypted WebSocket & Health Client for M Bots Mobile (`mbots-mobile-v1` + `muse-v1`).
 *
 * Works identically in React Native (Android/iOS) and Node/Vitest (via injectable `WebSocketCtor`
 * and `fetchImpl`) so the exact production mobile transport is tested live against the compiled
 * Rust `mobile_gateway.rs` server.
 */

import {
  MOBILE_HEALTH_PATH,
  MOBILE_PROTOCOL_VERSION,
  MOBILE_WS_PATH,
  normalizePairingCode,
  type MobileActionApproval,
  type MobileAppAccessMode,
  type MobileBriefingSnapshot,
  type MobileBrowserActionResult,
  type MobileBrowserFrameEvent,
  type MobileBrowserInputParams,
  type MobileBrowserStatus,
  type MobileChannelMessagePage,
  type MobileChannelSendParams,
  type MobileChannelSendResult,
  type MobileChannelSummary,
  type MobileChatSendParams,
  type MobileChatSendResult,
  type MobileClientHello,
  type MobileConnectedAppSummary,
  type MobileCrmActivity,
  type MobileCrmContactDetailResult,
  type MobileCrmDeal,
  type MobileCrmDealDetailResult,
  type MobileCrmFollowupDetail,
  type MobileCrmOverviewResult,
  type MobileEventName,
  type MobileHandshakeError,
  type MobileHealthResponse,
  type MobileHostIdentityResult,
  type MobileMessagePage,
  type MobileMessengerHighRiskApproval,
  type MobileMinionAppPermission,
  type MobileMinionDetail,
  type MobileMinionProfileResult,
  type MobileMinionSummary,
  type MobileMuseHeartbeat,
  type MobileMuseHeartbeatRun,
  type MobileMuseSpace,
  type MobilePairedComputerOption,
  type MobilePairingScope,
  type MobilePingResult,
  type MobilePlatform,
  type MobileRoleSummary,
  type MobileRouteKind,
  type MobileRpcMethod,
  type MobileRpcRequest,
  type MobileRpcResponse,
  type MobileSafeProviderAccount,
  type MobileServerEvent,
  type MobileServerHello,
  type MobileThreadSummary,
  type MobileUsageDashboardResult,
  type MobileUsageGroupBy,
  type MobileUsageRange,
  type MobileWorkspaceSummaryResult,
  type MuseApprovalTargetKind,
  type MuseSendParams,
  type PairCompleteResult,
} from '../../../shared/mobile-protocol';
import {
  base64urlDecode,
  base64urlEncode,
  computeClientPairProof,
  computeClientSessionProof,
  computeHandshakeTranscriptHash,
  computeServerProof,
  constantTimeEqualStrings,
  MobileSessionCipher,
  utf8Decode,
  utf8Encode,
  x25519Keypair,
  x25519SharedSecret,
} from '../crypto/e2ee';
import { getSecureRandomBytes } from '../crypto/random';

export interface WebSocketLike {
  binaryType: string;
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export class GatewayClientError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GatewayClientError';
    this.code = code;
  }
}

export interface GatewaySessionInfo {
  hostDeviceId: string;
  hostDisplayName: string;
  hostFingerprint: string;
  scope: MobilePairingScope;
  routeKind: MobileRouteKind;
  wsUrl: string;
}

export interface ConnectPairOptions {
  wsUrl: string;
  routeKind: MobileRouteKind;
  pairingCode: string;
  phoneId: string;
  displayName: string;
  platform: MobilePlatform;
  osVersion: string;
  appVersion: string;
  inviteId?: string;
  expectedFingerprintPrefix?: string;
  timeoutMs?: number;
  WebSocketCtor?: WebSocketConstructor;
}

export interface ConnectSessionOptions {
  wsUrl: string;
  routeKind: MobileRouteKind;
  deviceToken: string;
  expectedHostDeviceId: string;
  expectedHostFingerprint: string;
  phoneId: string;
  displayName: string;
  platform: MobilePlatform;
  osVersion: string;
  appVersion: string;
  timeoutMs?: number;
  WebSocketCtor?: WebSocketConstructor;
}

export interface MobileMuseCitation {
  kind: string;
  id: string | null;
  label: string;
  detail: string;
}

export interface MobileMuseThread {
  id: string;
  title: string;
  pinned: boolean;
  archived: boolean;
  lastMessagePreview: string;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MobileMuseMessage {
  id: string;
  threadId: string;
  role: 'user' | 'assistant' | string;
  content: string;
  taskId: string | null;
  mode: string;
  status: string;
  providerId?: string | null;
  modelId?: string | null;
  citations: MobileMuseCitation[];
  createdAt: number;
  completedAt: number | null;
}

export interface MobileMuseTaskStep {
  id: string;
  taskId: string;
  stepOrder: number;
  kind: string;
  title: string;
  detail: string;
  minionId: string | null;
  minionName: string;
  computerName: string;
  status: string;
  startedAt: number | null;
  completedAt: number | null;
}

export interface MobileMuseTask {
  id: string;
  threadId: string;
  messageId: string | null;
  title: string;
  goalText: string;
  executionMode: string;
  status: string;
  hasSideEffectRisk: boolean;
  summaryText: string;
  proposalKind: string | null;
  proposalPayload: Record<string, unknown>;
  proposalStatus: string | null;
  steps: MobileMuseTaskStep[];
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface MobileMuseSendResult {
  thread: MobileMuseThread;
  userMessage: MobileMuseMessage;
  assistantMessage: MobileMuseMessage;
  task: MobileMuseTask | null;
  deduplicated?: boolean;
}

export interface MobileMuseProposalResolveResult {
  task: MobileMuseTask;
  createdMinion: MobileMinionSummary | null;
  createdAutomationId: string | null;
  note: string;
}

export interface MobileApprovalsInboxResult {
  actionApprovals: MobileActionApproval[];
  pendingProposals: MobileMuseTask[];
  highRiskMessengerLocks: MobileMessengerHighRiskApproval[];
}

export interface MobileHeartbeatsListResult {
  heartbeats: MobileMuseHeartbeat[];
  unreadRuns: MobileMuseHeartbeatRun[];
}

export interface MobileRolesAndOptionsResult {
  roles: MobileRoleSummary[];
  accounts: MobileSafeProviderAccount[];
  computers: MobilePairedComputerOption[];
}

export interface MobileConnectedAppsResult {
  apps: MobileConnectedAppSummary[];
  permissions: MobileMinionAppPermission[];
}

export interface MusePulseOverviewResult {
  namespace: string;
  scope: MobilePairingScope;
  overview: {
    uiMode: string;
    pulse: {
      teamCount: number;
      pendingApprovalsCount: number;
      pendingProposalsCount: number;
      openDealsCount: number;
      openDealsValueMinor: number;
      upcomingFollowupsCount: number;
      activeSchedulesCount: number;
      libraryItemsCount: number;
      pairedComputersCount: number;
      todayUsageAttempts: number;
      spacesCount: number;
      unreadHeartbeatsCount: number;
    };
    threads: MobileMuseThread[];
    recentTasks: MobileMuseTask[];
    spaces: Array<{
      id: string;
      title: string;
      description: string;
      pinned: boolean;
      badgeCount: number;
    }>;
    unreadHeartbeatRuns: Array<{
      id: string;
      heartbeatName: string;
      headline: string;
      detail: string;
      createdAt: number;
    }>;
  };
}

/**
 * Normalizes a user-typed host address (`192.168.1.50:48164`, `https://mbots.example.com`,
 * `ws://100.80.1.5:48164/ws/mobile`) into a canonical `/ws/mobile` WebSocket URL.
 */
export function normalizeGatewayWsUrl(raw: string, routeKind: MobileRouteKind = 'lan'): string {
  let s = raw.trim();
  if (!s) throw new GatewayClientError('invalid_url', 'Enter the computer address first.');

  if (s.startsWith('http://')) s = `ws://${s.slice('http://'.length)}`;
  else if (s.startsWith('https://')) s = `wss://${s.slice('https://'.length)}`;
  else if (!s.startsWith('ws://') && !s.startsWith('wss://')) {
    const lower = s.toLowerCase();
    const isLocal =
      lower.startsWith('127.0.0.1') || lower.startsWith('localhost') || lower.startsWith('10.0.2.2');
    const scheme =
      (routeKind === 'cloudflare' || routeKind === 'relay') && !isLocal ? 'wss://' : 'ws://';
    s = `${scheme}${s}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    throw new GatewayClientError('invalid_url', 'Invalid computer address format.');
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new GatewayClientError('invalid_url', 'Invalid computer port number.');
    }
  } else if ((routeKind === 'lan' || routeKind === 'tailscale') && parsed.protocol === 'ws:') {
    parsed.port = '48164';
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    parsed.pathname = MOBILE_WS_PATH;
  } else if (routeKind === 'relay') {
    let cleanPath = parsed.pathname.replace(/\/+$/, '');
    for (const suffix of ['/relay/host/pull', '/relay/host/push', '/relay', '/health']) {
      if (cleanPath.endsWith(suffix)) {
        cleanPath = cleanPath.slice(0, -suffix.length).replace(/\/+$/, '');
      }
    }
    parsed.pathname = cleanPath.endsWith(MOBILE_WS_PATH)
      ? cleanPath
      : `${cleanPath}${MOBILE_WS_PATH}`;
  }
  return parsed.toString();
}

export function deriveHealthUrlFromWsUrl(wsUrl: string): string {
  const parsed = new URL(wsUrl);
  const hostParam = parsed.searchParams.get('host');
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  parsed.pathname = MOBILE_HEALTH_PATH;
  parsed.search = hostParam ? `?host=${encodeURIComponent(hostParam)}` : '';
  return parsed.toString();
}

export async function probeGatewayHealth(
  wsUrl: string,
  timeoutMs = 3500,
  fetchImpl: typeof fetch = fetch,
): Promise<MobileHealthResponse> {
  const healthUrl = deriveHealthUrlFromWsUrl(wsUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(healthUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new GatewayClientError('unreachable', `Gateway health returned HTTP ${resp.status}.`);
    }
    const body = (await resp.json()) as Partial<MobileHealthResponse> & {
      ok?: boolean;
      service?: string;
      zeroKnowledge?: boolean;
      hostOnline?: boolean;
    };
    // Support self-hosted zero-knowledge E2EE Relay `/health?host=<hostDeviceId>` probes cleanly.
    if (body.service === 'mbots-e2ee-relay' && body.ok) {
      if (body.hostDeviceId && body.hostOnline === false) {
        throw new GatewayClientError(
          'unreachable',
          'Relay is reachable, but this desktop host is currently offline on the Relay.',
        );
      }
      return {
        protocol: MOBILE_PROTOCOL_VERSION,
        status: 'ok',
        hostDeviceId: body.hostDeviceId ?? 'relay-host',
        hostDisplayName: body.hostOnline ? 'Desktop Online via E2EE Relay' : 'E2EE Relay Reachable',
        fingerprintPrefix: 'E2EE-VERIFIED',
        routeKind: 'relay',
      };
    }
    if (body.protocol !== MOBILE_PROTOCOL_VERSION || body.status !== 'ok' || !body.hostDeviceId) {
      throw new GatewayClientError('invalid_host', 'Host is not running a compatible M Bots gateway.');
    }
    return body as MobileHealthResponse;
  } catch (err) {
    if (err instanceof GatewayClientError) throw err;
    throw new GatewayClientError(
      'unreachable',
      'Could not reach this computer. Confirm M Bots is open and Phone Access is turned on.',
    );
  } finally {
    clearTimeout(timer);
  }
}

async function normalizeBinaryPayload(data: unknown): Promise<Uint8Array | null> {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const ab = await data.arrayBuffer();
    return new Uint8Array(ab);
  }
  return null;
}

type EventListener = (event: MobileEventName, payload: unknown) => void;
type CloseListener = (reason: { code: number; reason: string; revoked: boolean }) => void;

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class MbotsGatewayClient {
  private ws: WebSocketLike | null = null;
  private cipher: MobileSessionCipher | null = null;
  private sessionInfo: GatewaySessionInfo | null = null;
  private pending = new Map<string, PendingRpc>();
  private eventListeners = new Set<EventListener>();
  private closeListeners = new Set<CloseListener>();
  private rpcCounter = 0;
  private wasRevoked = false;
  private recvQueue: Promise<void> = Promise.resolve();

  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === 1 && this.cipher !== null;
  }

  get session(): GatewaySessionInfo | null {
    return this.sessionInfo;
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onClose(listener: CloseListener): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  async connectAndPair(options: ConnectPairOptions): Promise<{
    session: GatewaySessionInfo;
    pairResult: PairCompleteResult;
  }> {
    const normalizedCode = normalizePairingCode(options.pairingCode);
    if (normalizedCode.length < 6) {
      throw new GatewayClientError('invalid_code', 'Enter the 8-character pairing code shown on desktop.');
    }
    const wsUrl = normalizeGatewayWsUrl(options.wsUrl, options.routeKind);
    const session = await this.performHandshake({
      mode: 'pair',
      wsUrl,
      routeKind: options.routeKind,
      authSecret: normalizedCode,
      phoneId: options.phoneId,
      displayName: options.displayName,
      platform: options.platform,
      osVersion: options.osVersion,
      appVersion: options.appVersion,
      inviteId: options.inviteId,
      expectedFingerprintPrefix: options.expectedFingerprintPrefix,
      timeoutMs: options.timeoutMs ?? 8000,
      WebSocketCtor: options.WebSocketCtor,
    });

    const pairResult = await this.rpc<PairCompleteResult>('pair.complete', {}, options.timeoutMs ?? 8000);
    return { session, pairResult };
  }

  async connectSession(options: ConnectSessionOptions): Promise<GatewaySessionInfo> {
    const wsUrl = normalizeGatewayWsUrl(options.wsUrl, options.routeKind);
    return this.performHandshake({
      mode: 'session',
      wsUrl,
      routeKind: options.routeKind,
      authSecret: options.deviceToken,
      phoneId: options.phoneId,
      displayName: options.displayName,
      platform: options.platform,
      osVersion: options.osVersion,
      appVersion: options.appVersion,
      expectedHostDeviceId: options.expectedHostDeviceId,
      expectedHostFingerprint: options.expectedHostFingerprint,
      timeoutMs: options.timeoutMs ?? 8000,
      WebSocketCtor: options.WebSocketCtor,
    });
  }

  async ping(timeoutMs = 4000): Promise<{ latencyMs: number; result: MobilePingResult }> {
    const started = Date.now();
    const result = await this.rpc<MobilePingResult>('ping', {}, timeoutMs);
    return { latencyMs: Math.max(1, Date.now() - started), result };
  }

  async getHostIdentity(timeoutMs = 5000): Promise<MobileHostIdentityResult> {
    return this.rpc<MobileHostIdentityResult>('host.identity', {}, timeoutMs);
  }

  async getWorkspaceSummary(timeoutMs = 6000): Promise<MobileWorkspaceSummaryResult> {
    return this.rpc<MobileWorkspaceSummaryResult>('workspace.summary', {}, timeoutMs);
  }

  async getMuseOverview(timeoutMs = 6000): Promise<MusePulseOverviewResult> {
    return this.rpc<MusePulseOverviewResult>('muse.overview', {}, timeoutMs);
  }

  // ---- Bucket M.03: Team Chat, Group Channels & M Muse Chat RPCs ----

  async listThreads(
    minionId: string,
    timeoutMs = 6000,
  ): Promise<{ minionId: string; threads: MobileThreadSummary[] }> {
    return this.rpc('chat.threads.list', { minionId }, timeoutMs);
  }

  async createThread(
    minionId: string,
    title?: string,
    timeoutMs = 6000,
  ): Promise<{ thread: MobileThreadSummary }> {
    return this.rpc('chat.threads.create', { minionId, title }, timeoutMs);
  }

  async listMessages(
    threadId: string,
    opts?: { limit?: number; beforeId?: string },
    timeoutMs = 8000,
  ): Promise<MobileMessagePage> {
    return this.rpc(
      'chat.messages.list',
      {
        threadId,
        limit: opts?.limit ?? 50,
        beforeId: opts?.beforeId,
      },
      timeoutMs,
    );
  }

  async sendChatMessage(
    params: MobileChatSendParams,
    timeoutMs = 15000,
  ): Promise<MobileChatSendResult> {
    return this.rpc('chat.send', params as unknown as Record<string, unknown>, timeoutMs);
  }

  async stopChat(
    threadId: string,
    timeoutMs = 6000,
  ): Promise<{ stopped: boolean; threadId: string }> {
    return this.rpc('chat.stop', { threadId }, timeoutMs);
  }

  async listChannels(
    timeoutMs = 6000,
  ): Promise<{ channels: MobileChannelSummary[] }> {
    return this.rpc('channels.list', {}, timeoutMs);
  }

  async listChannelMessages(
    channelId: string,
    opts?: { limit?: number; beforeId?: string },
    timeoutMs = 8000,
  ): Promise<MobileChannelMessagePage> {
    return this.rpc(
      'channels.messages.list',
      {
        channelId,
        limit: opts?.limit ?? 50,
        beforeId: opts?.beforeId,
      },
      timeoutMs,
    );
  }

  async sendChannelMessage(
    params: MobileChannelSendParams,
    timeoutMs = 15000,
  ): Promise<MobileChannelSendResult> {
    return this.rpc('channels.send', params as unknown as Record<string, unknown>, timeoutMs);
  }

  async stopChannel(
    channelId: string,
    timeoutMs = 6000,
  ): Promise<{ stopped: boolean; channelId: string }> {
    return this.rpc('channels.stop', { channelId }, timeoutMs);
  }

  async listMuseThreads(timeoutMs = 6000): Promise<{ threads: MobileMuseThread[] }> {
    return this.rpc('muse.threads.list', {}, timeoutMs);
  }

  async listMuseMessages(
    threadId: string,
    timeoutMs = 8000,
  ): Promise<{ threadId: string; messages: MobileMuseMessage[] }> {
    return this.rpc('muse.messages.list', { threadId }, timeoutMs);
  }

  async listMuseTasks(
    limit = 25,
    timeoutMs = 6000,
  ): Promise<{ tasks: MobileMuseTask[] }> {
    return this.rpc('muse.tasks.list', { limit }, timeoutMs);
  }

  async sendMuseMessage(
    params: MuseSendParams,
    timeoutMs = 15000,
  ): Promise<MobileMuseSendResult> {
    return this.rpc('muse.send', params as unknown as Record<string, unknown>, timeoutMs);
  }

  async stopMuseTask(
    taskId: string,
    timeoutMs = 6000,
  ): Promise<{ task: MobileMuseTask }> {
    return this.rpc('muse.tasks.stop', { taskId }, timeoutMs);
  }

  async resolveMuseProposal(
    taskId: string,
    decision: 'approve' | 'decline',
    timeoutMs = 12000,
  ): Promise<MobileMuseProposalResolveResult> {
    return this.rpc('muse.proposals.resolve', { taskId, decision }, timeoutMs);
  }

  // ---- Bucket M.04: Briefing, Unified Approval Inbox & Heartbeats ----

  async getBriefing(
    hoursBack = 24,
    timeoutMs = 8000,
  ): Promise<{ briefing: MobileBriefingSnapshot }> {
    return this.rpc('briefing.get', { hoursBack }, timeoutMs);
  }

  async acknowledgeBriefing(
    runIds?: string[],
    timeoutMs = 6000,
  ): Promise<{ acknowledgedCount: number }> {
    return this.rpc('briefing.acknowledge', runIds ? { runIds } : {}, timeoutMs);
  }

  async listApprovals(timeoutMs = 8000): Promise<MobileApprovalsInboxResult> {
    return this.rpc('approvals.list', {}, timeoutMs);
  }

  async decideApproval(
    params: {
      targetKind: MuseApprovalTargetKind;
      targetId: string;
      decision: 'approve' | 'decline';
      note?: string;
    },
    timeoutMs = 12000,
  ): Promise<Record<string, unknown>> {
    return this.rpc('approvals.decide', params, timeoutMs);
  }

  async listHeartbeats(timeoutMs = 8000): Promise<MobileHeartbeatsListResult> {
    return this.rpc('muse.heartbeats.list', {}, timeoutMs);
  }

  async acknowledgeHeartbeat(
    runId: string,
    timeoutMs = 6000,
  ): Promise<{ acknowledged: boolean; runId: string }> {
    return this.rpc('muse.heartbeats.acknowledge', { runId }, timeoutMs);
  }

  // ---- Bucket M.05: Hire / Create Bots, Bot Management, Connected Apps (#4) & M Muse Spaces ----

  async listRoles(timeoutMs = 6000): Promise<MobileRolesAndOptionsResult> {
    return this.rpc('roles.list', {}, timeoutMs);
  }

  async createRole(
    params: { name: string; purpose: string; instructions: string; tone?: string },
    timeoutMs = 8000,
  ): Promise<{ role: MobileRoleSummary }> {
    return this.rpc('roles.create', params, timeoutMs);
  }

  async createMinion(
    params: {
      name: string;
      roleId: string;
      characterId: string;
      paletteId: string;
      instructions?: string;
      permissionLevel?: string;
      modelSelectionMode?: 'auto' | 'fixed';
      providerAccountId?: string | null;
      modelId?: string | null;
      assignedComputerId?: string | null;
      pinned?: boolean;
    },
    timeoutMs = 10000,
  ): Promise<{ minion: MobileMinionDetail }> {
    return this.rpc('minions.create', params as Record<string, unknown>, timeoutMs);
  }

  async getMinionProfile(
    minionId: string,
    timeoutMs = 8000,
  ): Promise<MobileMinionProfileResult> {
    return this.rpc('minions.profile.get', { minionId }, timeoutMs);
  }

  async updateMinion(
    params: {
      minionId: string;
      name?: string;
      roleId?: string;
      characterId?: string;
      paletteId?: string;
      permissionLevel?: string;
      pinned?: boolean;
      modelSelectionMode?: 'auto' | 'fixed';
      providerAccountId?: string | null;
      modelId?: string | null;
      assignedComputerId?: string | null;
    },
    timeoutMs = 10000,
  ): Promise<{ minion: MobileMinionDetail }> {
    return this.rpc('minions.update', params as Record<string, unknown>, timeoutMs);
  }

  async setMinionInstructions(
    minionId: string,
    content: string,
    timeoutMs = 8000,
  ): Promise<{ saved: boolean; minionId: string }> {
    return this.rpc('minions.instructions.set', { minionId, content }, timeoutMs);
  }

  async setMinionMemory(
    minionId: string,
    content: string,
    timeoutMs = 8000,
  ): Promise<{ saved: boolean; minionId: string }> {
    return this.rpc('minions.memory.set', { minionId, content }, timeoutMs);
  }

  async listConnectedApps(timeoutMs = 8000): Promise<MobileConnectedAppsResult> {
    return this.rpc('apps.list', {}, timeoutMs);
  }

  async setAppPermission(
    minionId: string,
    appId: string,
    accessMode: MobileAppAccessMode,
    timeoutMs = 8000,
  ): Promise<{
    minionId: string;
    appId: string;
    accessMode: MobileAppAccessMode;
    permission: MobileMinionAppPermission | null;
  }> {
    return this.rpc('apps.permission.set', { minionId, appId, accessMode }, timeoutMs);
  }

  async listMuseSpaces(timeoutMs = 8000): Promise<{ spaces: MobileMuseSpace[] }> {
    return this.rpc('muse.spaces.list', {}, timeoutMs);
  }

  async createMuseSpace(
    prompt: string,
    timeoutMs = 10000,
  ): Promise<{ space: MobileMuseSpace }> {
    return this.rpc('muse.spaces.create', { prompt }, timeoutMs);
  }

  async toggleMuseChecklist(
    widgetId: string,
    itemId: string,
    timeoutMs = 8000,
  ): Promise<{ space: MobileMuseSpace }> {
    return this.rpc('muse.spaces.toggle_checklist', { widgetId, itemId }, timeoutMs);
  }

  async toggleMuseSpacePin(
    spaceId: string,
    timeoutMs = 8000,
  ): Promise<{ space: MobileMuseSpace }> {
    return this.rpc('muse.spaces.toggle_pin', { spaceId }, timeoutMs);
  }

  async deleteMuseSpace(
    spaceId: string,
    timeoutMs = 8000,
  ): Promise<{ deleted: boolean; spaceId: string }> {
    return this.rpc('muse.spaces.delete', { spaceId }, timeoutMs);
  }

  // ---- Bucket M.06: Usage Dashboard & Mobile CRM (#1) ----

  async getUsageDashboard(
    range: MobileUsageRange = '7d',
    groupBy: MobileUsageGroupBy = 'bot',
    timeoutMs = 10000,
  ): Promise<MobileUsageDashboardResult> {
    return this.rpc('usage.dashboard.get', { range, groupBy }, timeoutMs);
  }

  async acknowledgeUsageAlert(
    alertId: string,
    timeoutMs = 6000,
  ): Promise<{ acknowledged: boolean; alertId: string }> {
    return this.rpc('usage.alerts.acknowledge', { alertId }, timeoutMs);
  }

  async getCrmOverview(timeoutMs = 8000): Promise<MobileCrmOverviewResult> {
    return this.rpc('crm.overview.get', {}, timeoutMs);
  }

  async getCrmDealDetail(
    dealId: string,
    timeoutMs = 8000,
  ): Promise<MobileCrmDealDetailResult> {
    return this.rpc('crm.deal.get', { dealId }, timeoutMs);
  }

  async getCrmContactDetail(
    contactId: string,
    timeoutMs = 8000,
  ): Promise<MobileCrmContactDetailResult> {
    return this.rpc('crm.contact.get', { contactId }, timeoutMs);
  }

  async saveCrmDeal(
    params: {
      id?: string | null;
      title: string;
      companyId?: string | null;
      primaryContactId?: string | null;
      stageId?: string | null;
      amountMinor?: number;
      currency?: string;
      ownerMinionId?: string | null;
      nextStep?: string;
      summary?: string;
      expectedCloseDate?: string | null;
    },
    timeoutMs = 8000,
  ): Promise<{ deal: MobileCrmDeal }> {
    return this.rpc('crm.deal.save', params as Record<string, unknown>, timeoutMs);
  }

  async moveCrmDealStage(
    params: {
      dealId: string;
      stageId: string;
      closeReason?: string;
    },
    timeoutMs = 8000,
  ): Promise<{ deal: MobileCrmDeal }> {
    return this.rpc('crm.deal.move_stage', params as Record<string, unknown>, timeoutMs);
  }

  async addCrmNote(
    params: {
      companyId?: string | null;
      contactId?: string | null;
      dealId?: string | null;
      kind?: 'note' | 'call' | 'meeting';
      title: string;
      body: string;
    },
    timeoutMs = 8000,
  ): Promise<{ activity: MobileCrmActivity }> {
    return this.rpc('crm.note.add', params as Record<string, unknown>, timeoutMs);
  }

  async reviseCrmFollowup(
    params: {
      followupId: string;
      subject: string;
      body: string;
      dueAt?: number;
    },
    timeoutMs = 8000,
  ): Promise<MobileCrmFollowupDetail> {
    return this.rpc('crm.followup.revise', params as Record<string, unknown>, timeoutMs);
  }

  async decideCrmFollowup(
    params: {
      followupId: string;
      action: 'reject' | 'approve' | 'approve_and_send';
      expectedDraftRevision?: number;
      expectedDraftHash?: string;
      note?: string;
    },
    timeoutMs = 10000,
  ): Promise<MobileCrmFollowupDetail> {
    return this.rpc('crm.followup.decide', params as Record<string, unknown>, timeoutMs);
  }

  async stopCrmFollowup(
    followupId: string,
    reason?: string,
    timeoutMs = 8000,
  ): Promise<MobileCrmFollowupDetail> {
    return this.rpc('crm.followup.stop', { followupId, reason }, timeoutMs);
  }

  // ---- Bucket M.08: Pure-Rust CDP Remote Browser Live View (#11) ----

  async getBrowserStatus(
    minionId: string,
    timeoutMs = 6000,
  ): Promise<{ status: MobileBrowserStatus }> {
    return this.rpc('browser.status', { minionId }, timeoutMs);
  }

  async openRemoteBrowser(
    params: { minionId: string; startUrl?: string; headless?: boolean },
    timeoutMs = 15000,
  ): Promise<MobileBrowserActionResult> {
    return this.rpc('browser.open', params as Record<string, unknown>, timeoutMs);
  }

  async setBrowserControl(
    minionId: string,
    action: 'take' | 'release',
    timeoutMs = 6000,
  ): Promise<MobileBrowserActionResult> {
    return this.rpc('browser.control', { minionId, action }, timeoutMs);
  }

  async sendBrowserInput(
    params: MobileBrowserInputParams,
    timeoutMs = 10000,
  ): Promise<MobileBrowserActionResult> {
    return this.rpc('browser.input', params as unknown as Record<string, unknown>, timeoutMs);
  }

  async stopBrowserStream(
    minionId: string,
    timeoutMs = 5000,
  ): Promise<{ status: MobileBrowserStatus }> {
    return this.rpc('browser.stop_stream', { minionId }, timeoutMs);
  }

  async closeRemoteBrowser(
    minionId: string,
    timeoutMs = 8000,
  ): Promise<{ status: MobileBrowserStatus }> {
    return this.rpc('browser.close', { minionId }, timeoutMs);
  }

  async rpc<TResult = unknown>(
    method: MobileRpcMethod,
    params: Record<string, unknown> = {},
    timeoutMs = 10000,
  ): Promise<TResult> {
    if (!this.ws || !this.cipher || this.ws.readyState !== 1) {
      throw new GatewayClientError('not_connected', 'Not connected to M Bots desktop.');
    }
    this.rpcCounter += 1;
    const id = `m-${Date.now()}-${this.rpcCounter}`;
    const envelope: MobileRpcRequest = {
      kind: 'rpc_request',
      id,
      method,
      params,
    };
    const encrypted = this.cipher.encryptFrameBody(utf8Encode(JSON.stringify(envelope)));

    return new Promise<TResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new GatewayClientError('timeout', `Timed out waiting for ${method}.`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      try {
        this.ws!.send(encrypted);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(
          new GatewayClientError(
            'send_failed',
            err instanceof Error ? err.message : 'Failed to send encrypted request.',
          ),
        );
      }
    });
  }

  disconnect(): void {
    const ws = this.ws;
    this.ws = null;
    this.cipher = null;
    this.sessionInfo = null;
    this.rejectAllPending(new GatewayClientError('disconnected', 'Disconnected from desktop.'));
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000, 'Client disconnect');
      } catch {
        // Ignore close errors.
      }
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private performHandshake(params: {
    mode: 'pair' | 'session';
    wsUrl: string;
    routeKind: MobileRouteKind;
    authSecret: string;
    phoneId: string;
    displayName: string;
    platform: MobilePlatform;
    osVersion: string;
    appVersion: string;
    inviteId?: string;
    expectedFingerprintPrefix?: string;
    expectedHostDeviceId?: string;
    expectedHostFingerprint?: string;
    timeoutMs: number;
    WebSocketCtor?: WebSocketConstructor;
  }): Promise<GatewaySessionInfo> {
    this.disconnect();
    this.wasRevoked = false;

    const WsCtor =
      params.WebSocketCtor ??
      (globalThis.WebSocket as unknown as WebSocketConstructor | undefined);
    if (!WsCtor) {
      return Promise.reject(new GatewayClientError('no_websocket', 'WebSocket is unavailable.'));
    }

    const { secret: clientPriv, publicKey: clientPub } = x25519Keypair();
    const clientNonceBytes = getSecureRandomBytes(16);
    const clientEphPub = base64urlEncode(clientPub);
    const clientNonce = base64urlEncode(clientNonceBytes);

    const authProof =
      params.mode === 'pair'
        ? computeClientPairProof(
            params.authSecret,
            clientEphPub,
            clientNonce,
            params.phoneId,
            params.routeKind,
          )
        : computeClientSessionProof(
            params.authSecret,
            clientEphPub,
            clientNonce,
            params.phoneId,
          );

    const clientHello: MobileClientHello = {
      type: 'client_hello',
      protocol: MOBILE_PROTOCOL_VERSION,
      mode: params.mode,
      clientEphemeralPub: clientEphPub,
      clientNonce,
      phoneId: params.phoneId,
      displayName: params.displayName,
      platform: params.platform,
      osVersion: params.osVersion,
      appVersion: params.appVersion,
      routeKind: params.routeKind,
      ...(params.inviteId ? { inviteId: params.inviteId } : {}),
      authProof,
    };

    return new Promise<GatewaySessionInfo>((resolve, reject) => {
      let settled = false;
      const ws = new WsCtor(params.wsUrl);
      ws.binaryType = 'arraybuffer';

      const finishReject = (err: GatewayClientError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close(1008, err.code);
        } catch {
          // Ignore close errors.
        }
        reject(err);
      };

      const timer = setTimeout(() => {
        finishReject(
          new GatewayClientError(
            'timeout',
            'Timed out connecting to M Bots desktop. Check Wi-Fi / Tailscale and try again.',
          ),
        );
      }, params.timeoutMs);

      ws.onopen = () => {
        try {
          ws.send(JSON.stringify(clientHello));
        } catch (err) {
          finishReject(
            new GatewayClientError(
              'send_failed',
              err instanceof Error ? err.message : 'Failed to send handshake.',
            ),
          );
        }
      };

      ws.onerror = () => {
        finishReject(
          new GatewayClientError(
            'unreachable',
            'Unable to connect to M Bots desktop on this route.',
          ),
        );
      };

      ws.onclose = (ev) => {
        finishReject(
          new GatewayClientError(
            'closed',
            ev.reason || 'Desktop closed the connection during handshake.',
          ),
        );
      };

      ws.onmessage = (ev) => {
        if (settled) return;
        if (typeof ev.data !== 'string') {
          finishReject(
            new GatewayClientError('invalid_handshake', 'Expected JSON ServerHello text frame.'),
          );
          return;
        }
        let parsed: MobileServerHello | MobileHandshakeError;
        try {
          parsed = JSON.parse(ev.data) as MobileServerHello | MobileHandshakeError;
        } catch {
          finishReject(
            new GatewayClientError('invalid_handshake', 'Malformed handshake JSON from desktop.'),
          );
          return;
        }

        if (parsed.type === 'handshake_error') {
          finishReject(new GatewayClientError(parsed.code, parsed.message));
          return;
        }
        if (parsed.type !== 'server_hello' || parsed.protocol !== MOBILE_PROTOCOL_VERSION) {
          finishReject(
            new GatewayClientError('unsupported_protocol', 'Incompatible M Bots desktop version.'),
          );
          return;
        }

        // Pin & verify host identity / fingerprint!
        if (
          params.expectedFingerprintPrefix &&
          !parsed.hostFingerprint
            .toUpperCase()
            .startsWith(params.expectedFingerprintPrefix.trim().toUpperCase())
        ) {
          finishReject(
            new GatewayClientError(
              'fingerprint_mismatch',
              'Computer security fingerprint did not match the QR code. Connection aborted.',
            ),
          );
          return;
        }
        if (
          params.expectedHostDeviceId &&
          parsed.hostDeviceId !== params.expectedHostDeviceId
        ) {
          finishReject(
            new GatewayClientError(
              'host_mismatch',
              'Connected computer identity did not match your paired computer.',
            ),
          );
          return;
        }
        if (
          params.expectedHostFingerprint &&
          !constantTimeEqualStrings(
            parsed.hostFingerprint.toUpperCase(),
            params.expectedHostFingerprint.toUpperCase(),
          )
        ) {
          finishReject(
            new GatewayClientError(
              'fingerprint_mismatch',
              'Computer security fingerprint changed unexpectedly. Re-pair to verify identity.',
            ),
          );
          return;
        }

        // Verify server HMAC proof over complete transcript before activating E2EE session.
        let serverPub: Uint8Array;
        let sharedSecret: Uint8Array;
        try {
          serverPub = base64urlDecode(parsed.serverEphemeralPub);
          const serverNonceBytes = base64urlDecode(parsed.serverNonce);
          if (serverPub.length !== 32 || serverNonceBytes.length !== 16) {
            throw new Error('Invalid server ephemeral key or nonce length.');
          }
          const transcriptHash = computeHandshakeTranscriptHash({
            mode: params.mode,
            phoneId: params.phoneId,
            routeKind: params.routeKind,
            clientEphPub,
            clientNonce,
            hostDeviceId: parsed.hostDeviceId,
            hostFingerprint: parsed.hostFingerprint,
            serverEphPub: parsed.serverEphemeralPub,
            serverNonce: parsed.serverNonce,
          });
          const expectedServerProof = computeServerProof(params.authSecret, transcriptHash);
          if (
            !constantTimeEqualStrings(
              parsed.serverProof.toLowerCase(),
              expectedServerProof.toLowerCase(),
            )
          ) {
            finishReject(
              new GatewayClientError(
                'auth_failed',
                'Desktop authentication proof failed verification.',
              ),
            );
            return;
          }
          sharedSecret = x25519SharedSecret(clientPriv, serverPub);
          this.cipher = MobileSessionCipher.derive('client', sharedSecret, transcriptHash);
        } catch (err) {
          finishReject(
            new GatewayClientError(
              'crypto_failed',
              err instanceof Error ? err.message : 'E2EE key agreement failed.',
            ),
          );
          return;
        }

        const info: GatewaySessionInfo = {
          hostDeviceId: parsed.hostDeviceId,
          hostDisplayName: parsed.hostDisplayName,
          hostFingerprint: parsed.hostFingerprint,
          scope: parsed.scope,
          routeKind: parsed.routeKind,
          wsUrl: params.wsUrl,
        };
        this.ws = ws;
        this.sessionInfo = info;
        settled = true;
        clearTimeout(timer);

        // Switch socket listeners into strict E2EE binary mode.
        ws.onmessage = (msgEv) => {
          this.recvQueue = this.recvQueue
            .then(() => this.handleEncryptedMessage(msgEv.data))
            .catch(() => {});
        };
        ws.onerror = () => {
          // Handled by onclose.
        };
        ws.onclose = (closeEv) => {
          const code = closeEv.code ?? 1006;
          const reason = closeEv.reason ?? '';
          const revoked = this.wasRevoked || code === 1008;
          this.ws = null;
          this.cipher = null;
          this.sessionInfo = null;
          this.rejectAllPending(
            new GatewayClientError(
              revoked ? 'revoked' : 'disconnected',
              revoked ? 'Access revoked by desktop.' : reason || 'Connection closed.',
            ),
          );
          for (const listener of this.closeListeners) {
            listener({ code, reason, revoked });
          }
        };

        resolve(info);
      };
    });
  }

  private async handleEncryptedMessage(rawData: unknown): Promise<void> {
    if (!this.cipher) return;
    if (typeof rawData === 'string') {
      // Strictly reject plaintext frames once E2EE session is active.
      this.disconnect();
      return;
    }
    const bytes = await normalizeBinaryPayload(rawData);
    if (!bytes) return;

    let plaintext: Uint8Array;
    try {
      plaintext = this.cipher.decryptFrameBody(bytes);
    } catch {
      this.disconnect();
      return;
    }

    let envelope: MobileRpcResponse | MobileServerEvent;
    try {
      envelope = JSON.parse(utf8Decode(plaintext)) as MobileRpcResponse | MobileServerEvent;
    } catch {
      return;
    }

    if (envelope.kind === 'rpc_response') {
      const pending = this.pending.get(envelope.id);
      if (!pending) return;
      this.pending.delete(envelope.id);
      clearTimeout(pending.timer);
      if (envelope.ok) {
        pending.resolve(envelope.result);
      } else {
        pending.reject(
          new GatewayClientError(
            envelope.error?.code ?? 'rpc_error',
            envelope.error?.message ?? 'Desktop rejected the request.',
          ),
        );
      }
      return;
    }

    if (envelope.kind === 'event') {
      if (envelope.event === 'session.revoked') {
        this.wasRevoked = true;
      }
      for (const listener of this.eventListeners) {
        listener(envelope.event, envelope.payload);
      }
    }
  }
}
