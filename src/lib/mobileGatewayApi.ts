import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriEnvironment } from './tauri';
import type {
  MobileActivityOutcome,
  MobilePairingScope,
  MobilePlatform,
  MobileRouteKind,
  MuseMobileEventName,
  MuseMobileRpcMethod,
  PairedPhoneStatus,
} from '../../shared/mobile-protocol';
import {
  MUSE_MOBILE_EVENTS,
  MUSE_MOBILE_NAMESPACE_VERSION,
  MUSE_MOBILE_RPC_METHODS,
} from '../../shared/mobile-protocol';
import {
  browserCancelMobilePairingInvite,
  browserCreateMobilePairingInvite,
  browserGetMobileGatewayOverview,
  browserListMobileActivityLog,
  browserRevokePairedPhone,
  browserUpdateMobileGatewayConfig,
} from './browserMobileGateway';

export {
  MUSE_MOBILE_EVENTS,
  MUSE_MOBILE_NAMESPACE_VERSION,
  MUSE_MOBILE_RPC_METHODS,
};
export type {
  MobileActivityOutcome,
  MobilePairingScope,
  MobilePlatform,
  MobileRouteKind,
  MuseMobileEventName,
  MuseMobileRpcMethod,
  PairedPhoneStatus,
};

export const MOBILE_GATEWAY_CHANGED_EVENT = 'mobile-gateway:changed';

export interface MobileGatewayConfigView {
  enabled: boolean;
  port: number;
  activeRouteKind: MobileRouteKind;
  relayUrl: string;
  updatedAt: number;
}

export interface UpdateMobileGatewayConfigInput {
  enabled?: boolean;
  port?: number;
  activeRouteKind?: MobileRouteKind;
  relayUrl?: string;
}

export interface MobileRouteEndpointInfo {
  routeKind: MobileRouteKind;
  ready: boolean;
  wsUrl: string;
  detail: string;
}

export interface MobilePairingInviteView {
  id: string;
  codeHint: string;
  routeKind: MobileRouteKind;
  scope: MobilePairingScope;
  label: string;
  pairingCode: string | null;
  pairingUri: string | null;
  wsUrl: string | null;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
  revokedAt: number | null;
  failedAttempts: number;
}

export interface PairedPhoneView {
  phoneId: string;
  displayName: string;
  platform: MobilePlatform;
  osVersion: string;
  appVersion: string;
  deviceFingerprint: string;
  scope: MobilePairingScope;
  lastRouteKind: MobileRouteKind;
  lastEndpoint: string;
  status: PairedPhoneStatus;
  online: boolean;
  pairedAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
  revokedReason: string;
}

export interface MobileActivityEntry {
  id: string;
  eventKind: string;
  phoneId: string | null;
  phoneName: string;
  routeKind: MobileRouteKind;
  remoteAddr: string;
  outcome: MobileActivityOutcome;
  detail: string;
  createdAt: number;
}

export interface MobileGatewayOverview {
  protocolVersion: string;
  museNamespaceVersion: string;
  museRpcMethods: string[];
  museEvents: string[];
  config: MobileGatewayConfigView;
  running: boolean;
  boundPort: number | null;
  hostDeviceId: string;
  hostDisplayName: string;
  hostFingerprint: string;
  localLanIp: string;
  routes: MobileRouteEndpointInfo[];
  activeInvites: MobilePairingInviteView[];
  pairedPhones: PairedPhoneView[];
  recentActivity: MobileActivityEntry[];
}

export function mobileRouteLabel(route: MobileRouteKind): string {
  switch (route) {
    case 'tailscale':
      return 'Tailscale';
    case 'cloudflare':
      return 'Cloudflare Tunnel';
    case 'relay':
      return 'E2EE Relay';
    default:
      return 'Local Wi-Fi (LAN)';
  }
}

export function mobileScopeLabel(scope: MobilePairingScope): string {
  return scope === 'read_only' ? 'Read only' : 'Full control';
}

export function mobilePlatformLabel(platform: MobilePlatform): string {
  return platform === 'ios' ? 'iOS' : 'Android';
}

export async function getMobileGatewayOverview(): Promise<MobileGatewayOverview> {
  if (!isTauriEnvironment()) return browserGetMobileGatewayOverview();
  return invoke<MobileGatewayOverview>('get_mobile_gateway_overview');
}

export async function updateMobileGatewayConfig(
  input: UpdateMobileGatewayConfigInput,
): Promise<MobileGatewayOverview> {
  if (!isTauriEnvironment()) return browserUpdateMobileGatewayConfig(input);
  return invoke<MobileGatewayOverview>('update_mobile_gateway_config', { input });
}

export async function createMobilePairingInvite(input?: {
  routeKind?: MobileRouteKind;
  scope?: MobilePairingScope;
  label?: string;
}): Promise<MobilePairingInviteView> {
  if (!isTauriEnvironment()) return browserCreateMobilePairingInvite(input);
  return invoke<MobilePairingInviteView>('create_mobile_pairing_invite', {
    routeKind: input?.routeKind ?? null,
    scope: input?.scope ?? null,
    label: input?.label ?? null,
  });
}

export async function cancelMobilePairingInvite(inviteId: string): Promise<void> {
  if (!isTauriEnvironment()) return browserCancelMobilePairingInvite(inviteId);
  await invoke('cancel_mobile_pairing_invite', { inviteId });
}

export async function revokePairedPhone(
  phoneId: string,
  reason?: string | null,
): Promise<MobileGatewayOverview> {
  if (!isTauriEnvironment()) return browserRevokePairedPhone(phoneId, reason);
  return invoke<MobileGatewayOverview>('revoke_paired_phone', {
    phoneId,
    reason: reason ?? null,
  });
}

export async function listMobileActivityLog(limit = 50): Promise<MobileActivityEntry[]> {
  if (!isTauriEnvironment()) return browserListMobileActivityLog(limit);
  return invoke<MobileActivityEntry[]>('list_mobile_activity_log', { limit });
}

export async function subscribeMobileGatewayChanges(onChange: () => void): Promise<UnlistenFn> {
  if (!isTauriEnvironment()) {
    return () => {};
  }
  return listen(MOBILE_GATEWAY_CHANGED_EVENT, () => {
    onChange();
  });
}
