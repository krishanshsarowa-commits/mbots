import { invoke } from '@tauri-apps/api/core';
import { isTauriEnvironment } from './tauri';
import type {
  Channel,
  ChannelMessagePage,
  ChatMessage,
  MessagePage,
  Minion,
  Role,
  Thread,
} from './api';
import {
  browserCancelPairingInvite,
  browserCheckRemoteRoutePrerequisites,
  browserConnectToHome,
  browserCreatePairingInvite,
  browserDecideRemoteJobApproval,
  browserDisconnectFromHome,
  browserDispatchRemoteJob,
  browserGetComputersOverview,
  browserGetRemoteChannelMessages,
  browserGetRemoteJobDetail,
  browserGetRemoteThreadMessages,
  browserGetRemoteWorkspaceSnapshot,
  browserListNetworkActivity,
  browserListRemoteComputerAccounts,
  browserListRemoteJobs,
  browserListRemoteRouteConfigs,
  browserPairWithHome,
  browserReconcileRemoteComputerJobs,
  browserResolveRemoteJobReview,
  browserReturnToLocalWorkspace,
  browserRevokePairedComputer,
  browserScanLanComputers,
  browserSendRemoteThreadMessage,
  browserStopRemoteJob,
  browserSyncLocalCapabilitiesToHome,
  browserUpdateLocalComputerSettings,
  browserUpdateRemoteRouteConfig,
} from './browserComputers';

export type ComputerPlatform = 'windows' | 'linux' | 'macos';
export type DeviceRole = 'standalone' | 'home' | 'peer';
export type PairingScope = 'workspace_read' | 'workspace_read_write';
export type RouteKind = 'lan' | 'tailscale' | 'cloudflare';

export interface LocalDeviceIdentity {
  deviceId: string;
  displayName: string;
  platform: ComputerPlatform;
  fingerprint: string;
  role: DeviceRole;
  lanEnabled: boolean;
  lanPort: number;
  discoveryEnabled: boolean;
  allowRemoteRuns?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface UpdateLocalComputerInput {
  displayName?: string | null;
  lanEnabled?: boolean | null;
  lanPort?: number | null;
  discoveryEnabled?: boolean | null;
  allowRemoteRuns?: boolean | null;
}

export interface PairingInviteView {
  id: string;
  scope: PairingScope;
  routeKind?: RouteKind;
  label: string;
  inviteCode: string | null;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
  consumedByDeviceId: string | null;
  revokedAt: number | null;
  failedAttempts: number;
  active: boolean;
}

export interface CreatePairingInviteInput {
  scope?: PairingScope;
  routeKind?: RouteKind;
  label?: string;
  ttlMinutes?: number;
}

export type RoutePrerequisiteStatus =
  | 'off'
  | 'ready'
  | 'not_installed'
  | 'needs_sign_in'
  | 'login_expired'
  | 'access_policy_required'
  | 'misconfigured'
  | 'offline';

export interface RemoteRouteConfig {
  routeKind: RouteKind;
  enabled: boolean;
  endpointHost: string;
  endpointPort: number;
  accessPolicyConfirmed: boolean;
  tailnetName: string;
  lastCheckStatus: RoutePrerequisiteStatus | string;
  lastCheckDetail: string;
  lastCheckedAt: number | null;
  updatedAt: number;
}

export interface RoutePrerequisiteCheck {
  routeKind: RouteKind;
  status: RoutePrerequisiteStatus;
  summary: string;
  nextSteps: string[];
  recoveryCommand: string | null;
  detectedHost: string | null;
  detectedTailnet: string | null;
  policyTemplate: string | null;
  checkedAt: number;
}

export interface UpdateRemoteRouteInput {
  routeKind: RouteKind;
  enabled?: boolean | null;
  endpointHost?: string | null;
  endpointPort?: number | null;
  accessPolicyConfirmed?: boolean | null;
}

export interface PairedComputer {
  deviceId: string;
  relation: 'peer_client' | 'home_host';
  displayName: string;
  platform: ComputerPlatform;
  fingerprint: string;
  scope: PairingScope;
  routeKind: RouteKind;
  lastEndpoint: string;
  status: 'paired' | 'revoked';
  pairedAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
  revokedReason: string;
  online: boolean;
}

export interface NetworkActivityEntry {
  id: string;
  eventKind: string;
  deviceId: string | null;
  deviceName: string;
  routeKind: string;
  remoteAddr: string;
  outcome: 'allowed' | 'denied' | 'revoked' | 'disconnected' | 'reconnected' | 'recorded';
  detail: string;
  createdAt: number;
}

export interface DiscoveredLanHost {
  deviceId: string;
  displayName: string;
  platform: ComputerPlatform;
  fingerprint: string;
  host: string;
  port: number;
}

export interface ActiveHomeConnection {
  homeDeviceId: string;
  homeName: string;
  homePlatform: ComputerPlatform;
  homeFingerprint: string;
  routeKind?: RouteKind;
  endpoint: string;
  scope: PairingScope;
  status: 'connected' | 'offline' | 'revoked';
  statusReason: string;
  connectedAt: number;
  lastSyncedAt: number;
}

export interface ComputersOverview {
  identity: LocalDeviceIdentity;
  lanServerRunning: boolean;
  lanListenAddr: string | null;
  lanAdvertisedHost: string;
  routes?: RemoteRouteConfig[];
  activeInvites: PairingInviteView[];
  pairedComputers: PairedComputer[];
  activeHome: ActiveHomeConnection | null;
  recentActivity: NetworkActivityEntry[];
}

export interface RemoteWorkspaceSnapshot {
  homeDeviceId: string;
  homeName: string;
  homePlatform: ComputerPlatform;
  homeFingerprint: string;
  scope: PairingScope;
  roles: Role[];
  minions: Minion[];
  threadsByMinion: Record<string, Thread[]>;
  channels: Channel[];
  syncedAt: number;
}

export type RemoteJobStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'disconnected'
  | 'needs_review'
  | 'completed'
  | 'stopped'
  | 'error';

export type RemoteApprovalOutcome =
  | 'none'
  | 'pending'
  | 'approved_executed'
  | 'declined_blocked'
  | 'uncertain';

export interface RemoteComputerAccount {
  computerId: string;
  accountId: string;
  providerId: 'codex' | 'claude' | 'opencode' | 'antigravity';
  name: string;
  state: 'ready' | 'needs_sign_in' | 'not_installed' | 'disabled' | 'needs_attention';
  defaultModel: string | null;
  models: string[];
  accountFingerprint: string | null;
  supportsIsolation: boolean;
  autoEligible: boolean;
  syncedAt: number;
}

export interface RemoteJobEvent {
  id: string;
  jobId: string;
  seq: number;
  eventKind: string;
  detail: string;
  createdAt: number;
}

export interface RemoteJob {
  id: string;
  minionId: string;
  minionName: string;
  threadId: string;
  userMessageId: string | null;
  assistantMessageId: string | null;
  assignedComputerId: string;
  assignedComputerName: string;
  executorDeviceId: string | null;
  requestedAccountId: string | null;
  resolvedAccountId: string | null;
  resolvedAccountName: string | null;
  resolvedProviderId: 'codex' | 'claude' | 'opencode' | 'antigravity' | null;
  resolvedModelId: string | null;
  promptText: string;
  status: RemoteJobStatus;
  connectionState: 'online' | 'disconnected' | 'reconciled';
  stopRequested: boolean;
  approvalId: string | null;
  approvalSummary: string;
  approvalDecision: 'approve' | 'decline' | null;
  approvalOutcome: RemoteApprovalOutcome;
  progressStage: string;
  progressText: string;
  partialContent: string;
  toolEvents: Array<{
    id: string;
    name: string;
    summary: string;
    status: 'running' | 'done' | 'error';
  }>;
  errorText: string | null;
  usageRecordId: string | null;
  protectedKnowledgeRequired: boolean;
  idempotencyKey: string | null;
  createdAt: number;
  startedAt: number | null;
  updatedAt: number;
  completedAt: number | null;
}

export interface RemoteJobDetail {
  job: RemoteJob;
  events: RemoteJobEvent[];
}

export interface DispatchRemoteJobInput {
  minionId: string;
  threadId: string;
  promptText: string;
  requestedAccountId?: string | null;
  idempotencyKey?: string | null;
}

export interface WorkerApprovalOutcomeReport {
  jobId: string;
  approvalId?: string | null;
  outcome: 'pending' | 'approved_executed' | 'declined_blocked' | 'uncertain';
  finalContent?: string | null;
  errorText?: string | null;
}

export function platformLabel(platform: string): string {
  if (platform === 'windows') return 'Windows';
  if (platform === 'macos') return 'macOS';
  return 'Linux';
}

export function scopeLabel(scope: PairingScope | string): string {
  return scope === 'workspace_read' ? 'Read only' : 'Read & chat';
}

export function routeDisplayLabel(routeKind: RouteKind | string | undefined): string {
  if (routeKind === 'tailscale') return 'Tailscale';
  if (routeKind === 'cloudflare') return 'Cloudflare';
  return 'LAN';
}

export async function getComputersOverview(): Promise<ComputersOverview> {
  if (isTauriEnvironment()) {
    return invoke<ComputersOverview>('get_computers_overview');
  }
  return browserGetComputersOverview();
}

export async function updateLocalComputerSettings(
  input: UpdateLocalComputerInput,
): Promise<ComputersOverview> {
  if (isTauriEnvironment()) {
    return invoke<ComputersOverview>('update_local_computer_settings', { input });
  }
  return browserUpdateLocalComputerSettings(input);
}

export async function createPairingInvite(
  input: CreatePairingInviteInput = {},
): Promise<PairingInviteView> {
  if (isTauriEnvironment()) {
    return invoke<PairingInviteView>('create_pairing_invite', { input });
  }
  return browserCreatePairingInvite(input);
}

export async function cancelPairingInvite(inviteId: string): Promise<void> {
  if (isTauriEnvironment()) {
    return invoke<void>('cancel_pairing_invite', { inviteId });
  }
  browserCancelPairingInvite(inviteId);
}

export async function scanLanComputers(): Promise<DiscoveredLanHost[]> {
  if (isTauriEnvironment()) {
    return invoke<DiscoveredLanHost[]>('scan_lan_computers');
  }
  return browserScanLanComputers();
}

export async function pairWithHomeComputer(inviteCode: string): Promise<PairedComputer> {
  if (isTauriEnvironment()) {
    return invoke<PairedComputer>('pair_with_home_computer', {
      input: { inviteCode },
    });
  }
  return browserPairWithHome(inviteCode);
}

export async function connectToHomeComputer(
  homeDeviceId: string,
  endpointOverride?: string | null,
): Promise<ActiveHomeConnection> {
  if (isTauriEnvironment()) {
    return invoke<ActiveHomeConnection>('connect_to_home_computer', {
      homeDeviceId,
      endpointOverride: endpointOverride ?? null,
    });
  }
  return browserConnectToHome(homeDeviceId, endpointOverride ?? null);
}

export async function disconnectFromHomeComputer(
  reason?: string | null,
): Promise<ActiveHomeConnection | null> {
  if (isTauriEnvironment()) {
    return invoke<ActiveHomeConnection | null>('disconnect_from_home_computer', {
      reason: reason ?? null,
    });
  }
  return browserDisconnectFromHome(reason ?? null);
}

export async function returnToLocalWorkspace(): Promise<void> {
  if (isTauriEnvironment()) {
    return invoke<void>('return_to_local_workspace');
  }
  browserReturnToLocalWorkspace();
}

export async function revokePairedComputer(
  deviceId: string,
  reason?: string | null,
): Promise<PairedComputer> {
  if (isTauriEnvironment()) {
    return invoke<PairedComputer>('revoke_paired_computer', {
      deviceId,
      reason: reason ?? null,
    });
  }
  return browserRevokePairedComputer(deviceId, reason ?? null);
}

export async function getRemoteWorkspaceSnapshot(): Promise<RemoteWorkspaceSnapshot> {
  if (isTauriEnvironment()) {
    return invoke<RemoteWorkspaceSnapshot>('get_remote_workspace_snapshot');
  }
  return browserGetRemoteWorkspaceSnapshot();
}

export async function getRemoteThreadMessages(
  threadId: string,
  limit = 80,
  beforeId?: string | null,
): Promise<MessagePage> {
  if (isTauriEnvironment()) {
    return invoke<MessagePage>('get_remote_thread_messages', {
      threadId,
      limit,
      beforeId: beforeId ?? null,
    });
  }
  return browserGetRemoteThreadMessages(threadId, limit, beforeId ?? null);
}

export async function sendRemoteThreadMessage(
  threadId: string,
  clientMessageId: string,
  content: string,
): Promise<ChatMessage> {
  if (isTauriEnvironment()) {
    return invoke<ChatMessage>('send_remote_thread_message', {
      threadId,
      clientMessageId,
      content,
    });
  }
  return browserSendRemoteThreadMessage(threadId, clientMessageId, content);
}

export async function getRemoteChannelMessages(
  channelId: string,
  limit = 80,
  beforeId?: string | null,
): Promise<ChannelMessagePage> {
  if (isTauriEnvironment()) {
    return invoke<ChannelMessagePage>('get_remote_channel_messages', {
      channelId,
      limit,
      beforeId: beforeId ?? null,
    });
  }
  return browserGetRemoteChannelMessages(channelId, limit, beforeId ?? null);
}

export async function listNetworkActivityLog(
  limit = 50,
  routeKind?: RouteKind | 'all' | null,
): Promise<NetworkActivityEntry[]> {
  if (isTauriEnvironment()) {
    return invoke<NetworkActivityEntry[]>('list_network_activity_log', {
      limit,
      routeKind: routeKind ?? null,
    });
  }
  return browserListNetworkActivity(limit, routeKind ?? null);
}

export async function listRemoteRouteConfigs(): Promise<RemoteRouteConfig[]> {
  if (isTauriEnvironment()) {
    return invoke<RemoteRouteConfig[]>('list_remote_route_configs');
  }
  return browserListRemoteRouteConfigs();
}

export async function checkRemoteRoutePrerequisites(
  routeKind: RouteKind,
): Promise<RoutePrerequisiteCheck> {
  if (isTauriEnvironment()) {
    return invoke<RoutePrerequisiteCheck>('check_remote_route_prerequisites', { routeKind });
  }
  return browserCheckRemoteRoutePrerequisites(routeKind);
}

export async function updateRemoteRouteConfig(
  input: UpdateRemoteRouteInput,
): Promise<ComputersOverview> {
  if (isTauriEnvironment()) {
    return invoke<ComputersOverview>('update_remote_route_config', { input });
  }
  return browserUpdateRemoteRouteConfig(input);
}

export async function listRemoteComputerAccounts(
  computerId?: string | null,
): Promise<RemoteComputerAccount[]> {
  if (isTauriEnvironment()) {
    return invoke<RemoteComputerAccount[]>('list_remote_computer_accounts', {
      computerId: computerId ?? null,
    });
  }
  return browserListRemoteComputerAccounts(computerId ?? null);
}

export async function syncLocalCapabilitiesToHome(): Promise<RemoteComputerAccount[]> {
  if (isTauriEnvironment()) {
    return invoke<RemoteComputerAccount[]>('sync_local_capabilities_to_home');
  }
  return browserSyncLocalCapabilitiesToHome();
}

export async function dispatchRemoteJob(input: DispatchRemoteJobInput): Promise<RemoteJob> {
  if (isTauriEnvironment()) {
    return invoke<RemoteJob>('dispatch_remote_job', { input });
  }
  return browserDispatchRemoteJob(input);
}

export async function listRemoteJobs(
  minionId?: string | null,
  threadId?: string | null,
  limit = 40,
): Promise<RemoteJob[]> {
  if (isTauriEnvironment()) {
    return invoke<RemoteJob[]>('list_remote_jobs', {
      minionId: minionId ?? null,
      threadId: threadId ?? null,
      limit,
    });
  }
  return browserListRemoteJobs(minionId ?? null, threadId ?? null, limit);
}

export async function getRemoteJobDetail(jobId: string): Promise<RemoteJobDetail> {
  if (isTauriEnvironment()) {
    return invoke<RemoteJobDetail>('get_remote_job_detail', { jobId });
  }
  return browserGetRemoteJobDetail(jobId);
}

export async function stopRemoteJob(jobId: string): Promise<RemoteJob> {
  if (isTauriEnvironment()) {
    return invoke<RemoteJob>('stop_remote_job', { jobId });
  }
  return browserStopRemoteJob(jobId);
}

export async function decideRemoteJobApproval(
  jobId: string,
  decision: 'approve' | 'decline',
  note?: string | null,
): Promise<RemoteJob> {
  if (isTauriEnvironment()) {
    return invoke<RemoteJob>('decide_remote_job_approval', {
      jobId,
      decision,
      note: note ?? null,
    });
  }
  return browserDecideRemoteJobApproval(jobId, decision, note ?? null);
}

export async function resolveRemoteJobReview(
  jobId: string,
  outcomeConfirmed: 'completed' | 'stopped',
  note?: string | null,
): Promise<RemoteJob> {
  if (isTauriEnvironment()) {
    return invoke<RemoteJob>('resolve_remote_job_review', {
      jobId,
      outcomeConfirmed,
      note: note ?? null,
    });
  }
  return browserResolveRemoteJobReview(jobId, outcomeConfirmed, note ?? null);
}

export async function reconcileRemoteComputerJobs(
  workerDeviceId: string,
  reports: WorkerApprovalOutcomeReport[],
): Promise<RemoteJob[]> {
  if (isTauriEnvironment()) {
    return invoke<RemoteJob[]>('reconcile_remote_computer_jobs', {
      workerDeviceId,
      reports,
    });
  }
  return browserReconcileRemoteComputerJobs(workerDeviceId, reports);
}
