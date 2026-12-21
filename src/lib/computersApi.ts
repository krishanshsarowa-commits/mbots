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
  browserConnectToHome,
  browserCreatePairingInvite,
  browserDisconnectFromHome,
  browserGetComputersOverview,
  browserGetRemoteChannelMessages,
  browserGetRemoteThreadMessages,
  browserGetRemoteWorkspaceSnapshot,
  browserListNetworkActivity,
  browserPairWithHome,
  browserReturnToLocalWorkspace,
  browserRevokePairedComputer,
  browserScanLanComputers,
  browserSendRemoteThreadMessage,
  browserUpdateLocalComputerSettings,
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
  createdAt: number;
  updatedAt: number;
}

export interface UpdateLocalComputerInput {
  displayName?: string | null;
  lanEnabled?: boolean | null;
  lanPort?: number | null;
  discoveryEnabled?: boolean | null;
}

export interface PairingInviteView {
  id: string;
  scope: PairingScope;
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
  label?: string;
  ttlMinutes?: number;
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

export function platformLabel(platform: string): string {
  if (platform === 'windows') return 'Windows';
  if (platform === 'macos') return 'macOS';
  return 'Linux';
}

export function scopeLabel(scope: PairingScope | string): string {
  return scope === 'workspace_read' ? 'Read only' : 'Read & chat';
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

export async function listNetworkActivityLog(limit = 50): Promise<NetworkActivityEntry[]> {
  if (isTauriEnvironment()) {
    return invoke<NetworkActivityEntry[]>('list_network_activity_log', { limit });
  }
  return browserListNetworkActivity(limit);
}
