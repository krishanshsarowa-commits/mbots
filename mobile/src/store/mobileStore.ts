/**
 * Central Mobile App State Store (Zustand).
 *
 * - Hydrates immediately from offline SQLite (`< 1.5 s` cold start in Airplane Mode).
 * - Defaults to the Home computer (`D-M4`).
 * - Coordinates live E2EE WebSocket sessions (`MbotsGatewayClient`) with multi-route fallback
 *   (LAN -> Tailscale -> Cloudflare; Relay unlocks in M.07).
 * - Streams 1-on-1 bot chat, Group Channels, and M Muse live over encrypted frames.
 * - Queues offline chat/channel/muse sends in SQLite (`outbound_queue`) and flushes strictly FIFO
 *   on reconnect with `clientMessageId` dedup (`D-M4`). Proposals/approvals are NEVER queued offline.
 * - Immediately wipes Keystore credentials on `session.revoked` push event (`D-M5`).
 */

import { Platform } from 'react-native';
import { create } from 'zustand';
import type {
  MobileAppAccessMode,
  MobileAttachmentInput,
  MobileBriefingSnapshot,
  MobileBrowserActionResult,
  MobileBrowserFrameEvent,
  MobileBrowserInputParams,
  MobileBrowserStatus,
  MobileChannelMessage,
  MobileChannelStreamPayload,
  MobileChannelSummary,
  MobileChatMessage,
  MobileChatStreamPayload,
  MobileConnectedAppSummary,
  MobileCrmActivity,
  MobileCrmContactDetailResult,
  MobileCrmDeal,
  MobileCrmDealDetailResult,
  MobileCrmFollowupDetail,
  MobileCrmOverviewResult,
  MobileMinionAppPermission,
  MobileMinionDetail,
  MobileMinionProfileResult,
  MobileMinionSummary,
  MobileMuseSpace,
  MobilePairedComputerOption,
  MobileRoleSummary,
  MobileRouteKind,
  MobileSafeProviderAccount,
  MobileSharePayload,
  MobileThreadSummary,
  MobileUsageDashboardResult,
  MobileUsageGroupBy,
  MobileUsageRange,
  MuseApprovalTargetKind,
} from '../../../shared/mobile-protocol';
import type { BotExpression } from '../minions/sprites';
import {
  GatewayClientError,
  MbotsGatewayClient,
  probeGatewayHealth,
  type MobileApprovalsInboxResult,
  type MobileConnectedAppsResult,
  type MobileHeartbeatsListResult,
  type MobileMuseMessage,
  type MobileMuseProposalResolveResult,
  type MobileMuseTask,
  type MobileMuseThread,
  type MobileRolesAndOptionsResult,
  type MusePulseOverviewResult,
} from '../net/gatewayClient';
import {
  buildOrderedRouteCandidates,
  mergeAvailableRoutes,
  pickHigherPriorityRoutes,
  withUpdatedRelayRoute,
} from '../lib/routeWaterfall';
import {
  formatAlertForEvent,
  initializeLocalNotifications,
  requestAlertPermissions,
  sendLocalAlert,
  syncForegroundAlertService,
} from '../notifications/alertsService';
import {
  getOfflineCache,
  type AvailableRouteRecord,
  type CachedMusePulse,
  type OutboundQueueItem,
  type PairedComputerRecord,
  type WorkspaceAreaMode,
} from '../storage/offlineDb';
import { defaultTokenVault } from '../storage/tokenVault';
import type { AvatarStyleMode, ThemePreference } from '../theme/tokens';

export type ConnectionState = 'idle' | 'connecting' | 'online' | 'offline' | 'revoked';

export interface PairComputerInput {
  wsUrl: string;
  routeKind: MobileRouteKind;
  pairingCode: string;
  expectedFingerprintPrefix?: string;
  inviteId?: string;
}

export interface StreamingChatBubble {
  messageId: string;
  minionId: string;
  content: string;
}

export interface StreamingChannelBubble {
  messageId: string;
  minionId: string | null;
  minionName: string;
  handoffFromName: string | null;
  content: string;
}

export interface SendActionResult {
  queued: boolean;
  clientMessageId: string;
  threadId?: string;
}

interface MobileAppState {
  hydrated: boolean;
  phoneId: string | null;
  phoneDisplayName: string;
  themePreference: ThemePreference;
  avatarStyle: AvatarStyleMode;
  workspaceMode: WorkspaceAreaMode;
  backgroundAlertsEnabled: boolean;

  computers: PairedComputerRecord[];
  activeHostDeviceId: string | null;
  minions: MobileMinionSummary[];
  channels: MobileChannelSummary[];
  musePulse: CachedMusePulse | null;

  // Bucket M.04: Unified Approvals Inbox, Briefing & Heartbeats
  approvalsInbox: MobileApprovalsInboxResult;
  briefing: MobileBriefingSnapshot | null;
  heartbeats: MobileHeartbeatsListResult;

  // Bucket M.05: Hire / Create Bots, Bot Management, Connected Apps (#4) & M Muse Spaces
  roles: MobileRoleSummary[];
  providerAccounts: MobileSafeProviderAccount[];
  computerOptions: MobilePairedComputerOption[];
  connectedApps: MobileConnectedAppSummary[];
  appPermissions: MobileMinionAppPermission[];
  museSpaces: MobileMuseSpace[];

  // Bucket M.06: Usage Dashboard & Mobile CRM (#1)
  usageDashboard: MobileUsageDashboardResult | null;
  crmOverview: MobileCrmOverviewResult | null;

  // Bucket M.08: Share-to-M-Bots (#8) & Remote Browser Live View (#11)
  pendingShare: MobileSharePayload | null;
  browserStatusByMinion: Record<string, MobileBrowserStatus>;
  browserFrameByMinion: Record<string, MobileBrowserFrameEvent>;

  // Bucket M.03: Conversations, live streaming & FIFO offline outbox
  minionExpressions: Record<string, BotExpression>;
  threadsByMinion: Record<string, MobileThreadSummary[]>;
  messagesByThread: Record<string, MobileChatMessage[]>;
  streamingChatByThread: Record<string, StreamingChatBubble>;

  channelMessagesById: Record<string, MobileChannelMessage[]>;
  streamingChannelById: Record<string, StreamingChannelBubble>;

  museThreads: MobileMuseThread[];
  museMessagesByThread: Record<string, MobileMuseMessage[]>;
  museTasks: MobileMuseTask[];
  museSending: boolean;

  outbox: OutboundQueueItem[];
  flushingOutbox: boolean;

  connectionState: ConnectionState;
  activeRouteKind: MobileRouteKind | null;
  lastPingMs: number | null;
  connectionError: string | null;
  syncing: boolean;

  hydrate: () => Promise<void>;
  pairComputer: (input: PairComputerInput) => Promise<PairedComputerRecord>;
  connectActiveComputer: () => Promise<void>;
  refreshActiveComputer: () => Promise<void>;
  pingActiveComputer: () => Promise<number | null>;
  selectComputer: (hostDeviceId: string) => Promise<void>;
  setHomeComputer: (hostDeviceId: string) => void;
  updateComputerRelayUrl: (hostDeviceId: string, relayUrl: string) => Promise<void>;
  probeFastestRoute: () => Promise<{
    upgraded: boolean;
    routeKind: MobileRouteKind | null;
    message: string;
  }>;
  forgetComputer: (hostDeviceId: string) => Promise<void>;
  clearOfflineCache: () => void;
  setThemePreference: (pref: ThemePreference) => void;
  setAvatarStyle: (style: AvatarStyleMode) => void;
  setWorkspaceMode: (mode: WorkspaceAreaMode) => void;
  setBackgroundAlertsEnabled: (enabled: boolean) => Promise<boolean>;
  setPhoneDisplayName: (name: string) => void;
  disconnectNow: () => void;

  // Bucket M.04 actions
  loadInboxData: () => Promise<void>;
  decideApproval: (params: {
    targetKind: MuseApprovalTargetKind;
    targetId: string;
    decision: 'approve' | 'decline';
    note?: string;
  }) => Promise<void>;
  acknowledgeBriefing: (runIds?: string[]) => Promise<void>;
  acknowledgeHeartbeat: (runId: string) => Promise<void>;

  // Bucket M.05 actions (all mutations strictly live-verified, never queued offline)
  loadRolesAndOptions: () => Promise<MobileRolesAndOptionsResult>;
  createCustomRole: (params: {
    name: string;
    purpose: string;
    instructions: string;
    tone?: string;
  }) => Promise<MobileRoleSummary>;
  hireMinion: (params: {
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
  }) => Promise<MobileMinionDetail>;
  loadMinionProfile: (minionId: string) => Promise<MobileMinionProfileResult>;
  updateMinionProfile: (params: {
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
  }) => Promise<MobileMinionDetail>;
  saveMinionInstructions: (minionId: string, content: string) => Promise<void>;
  saveMinionMemory: (minionId: string, content: string) => Promise<void>;
  loadConnectedApps: () => Promise<MobileConnectedAppsResult>;
  setAppPermission: (
    minionId: string,
    appId: string,
    accessMode: MobileAppAccessMode,
  ) => Promise<void>;
  loadMuseSpaces: () => Promise<MobileMuseSpace[]>;
  createMuseSpace: (prompt: string) => Promise<MobileMuseSpace>;
  toggleMuseChecklist: (widgetId: string, itemId: string) => Promise<MobileMuseSpace>;
  toggleMuseSpacePin: (spaceId: string) => Promise<MobileMuseSpace>;
  deleteMuseSpace: (spaceId: string) => Promise<void>;

  // Bucket M.06 actions (all mutations strictly live-verified, never queued offline)
  loadUsageDashboard: (
    range?: MobileUsageRange,
    groupBy?: MobileUsageGroupBy,
  ) => Promise<MobileUsageDashboardResult | null>;
  acknowledgeUsageAlert: (alertId: string) => Promise<void>;
  loadCrmOverview: () => Promise<MobileCrmOverviewResult | null>;
  loadCrmDealDetail: (dealId: string) => Promise<MobileCrmDealDetailResult>;
  loadCrmContactDetail: (contactId: string) => Promise<MobileCrmContactDetailResult>;
  saveCrmDeal: (params: {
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
  }) => Promise<MobileCrmDeal>;
  moveCrmDealStage: (params: {
    dealId: string;
    stageId: string;
    closeReason?: string;
  }) => Promise<MobileCrmDeal>;
  addCrmNote: (params: {
    companyId?: string | null;
    contactId?: string | null;
    dealId?: string | null;
    kind?: 'note' | 'call' | 'meeting';
    title: string;
    body: string;
  }) => Promise<MobileCrmActivity>;
  reviseCrmFollowup: (params: {
    followupId: string;
    subject: string;
    body: string;
    dueAt?: number;
  }) => Promise<MobileCrmFollowupDetail>;
  decideCrmFollowup: (params: {
    followupId: string;
    action: 'reject' | 'approve' | 'approve_and_send';
    expectedDraftRevision?: number;
    expectedDraftHash?: string;
    note?: string;
  }) => Promise<MobileCrmFollowupDetail>;
  stopCrmFollowup: (followupId: string, reason?: string) => Promise<MobileCrmFollowupDetail>;

  // Bucket M.03 actions
  loadMinionThreads: (minionId: string) => Promise<MobileThreadSummary[]>;
  createMinionThread: (minionId: string, title?: string) => Promise<MobileThreadSummary>;
  loadThreadMessages: (threadId: string) => Promise<MobileChatMessage[]>;
  sendChatMessage: (
    threadId: string,
    minionId: string,
    content: string,
    attachments?: MobileAttachmentInput[],
  ) => Promise<SendActionResult>;
  stopChat: (threadId: string) => Promise<void>;

  loadChannelMessages: (channelId: string) => Promise<MobileChannelMessage[]>;
  sendChannelMessage: (
    channelId: string,
    content: string,
    attachments?: MobileAttachmentInput[],
  ) => Promise<SendActionResult>;
  stopChannel: (channelId: string) => Promise<void>;

  loadMuseData: (threadId?: string | null) => Promise<void>;
  loadMuseMessages: (threadId: string) => Promise<MobileMuseMessage[]>;
  sendMuseMessage: (threadId: string | null, content: string) => Promise<SendActionResult>;
  stopMuseTask: (taskId: string) => Promise<void>;
  resolveMuseProposal: (
    taskId: string,
    decision: 'approve' | 'decline',
  ) => Promise<MobileMuseProposalResolveResult>;

  flushOutbox: () => Promise<void>;
  dismissOutboxItem: (clientMessageId: string) => void;

  // Bucket M.08 actions: Share-to-M-Bots (#8) & Remote Browser Live View (#11)
  setPendingShare: (payload: MobileSharePayload | null) => void;
  loadBrowserStatus: (minionId: string) => Promise<MobileBrowserStatus>;
  openRemoteBrowser: (
    minionId: string,
    startUrl?: string,
  ) => Promise<MobileBrowserActionResult>;
  setBrowserControl: (
    minionId: string,
    action: 'take' | 'release',
  ) => Promise<MobileBrowserActionResult>;
  sendBrowserInput: (params: MobileBrowserInputParams) => Promise<MobileBrowserActionResult>;
  stopBrowserStream: (minionId: string) => Promise<void>;
  closeRemoteBrowser: (minionId: string) => Promise<MobileBrowserStatus>;
}

const gatewayClient = new MbotsGatewayClient();
export const MOBILE_APP_VERSION = '1.0.0';
const APP_VERSION = MOBILE_APP_VERSION;
let outboxCounter = 0;

const EMPTY_APPROVALS: MobileApprovalsInboxResult = {
  actionApprovals: [],
  pendingProposals: [],
  highRiskMessengerLocks: [],
};

const EMPTY_HEARTBEATS: MobileHeartbeatsListResult = {
  heartbeats: [],
  unreadRuns: [],
};

export function computeInboxBadgeCount(
  approvals: MobileApprovalsInboxResult,
  briefing: MobileBriefingSnapshot | null,
  heartbeats: MobileHeartbeatsListResult,
): number {
  const pendingApprovals =
    approvals.actionApprovals.length +
    approvals.pendingProposals.length +
    approvals.highRiskMessengerLocks.length;
  const unreadHeartbeats = heartbeats.unreadRuns.filter((r) => r.unread).length;
  const unreadBriefingRuns = (briefing?.runs ?? []).filter(
    (r) => r.acknowledgedAt == null && r.status !== 'running' && r.status !== 'needs_approval',
  ).length;
  return pendingApprovals + unreadHeartbeats + unreadBriefingRuns;
}

function makeClientMessageId(): string {
  outboxCounter += 1;
  const rand = Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, '0');
  return `mmsg-${Date.now()}-${outboxCounter}-${rand}`;
}

function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof GatewayClientError) {
    return (
      err.code === 'not_connected' ||
      err.code === 'timeout' ||
      err.code === 'send_failed' ||
      err.code === 'disconnected'
    );
  }
  return false;
}

function pickInitialComputer(
  computers: PairedComputerRecord[],
  preferredId: string | null,
): PairedComputerRecord | null {
  if (computers.length === 0) return null;
  const home = computers.find((c) => c.isHome);
  if (home) return home;
  if (preferredId) {
    const matched = computers.find((c) => c.hostDeviceId === preferredId);
    if (matched) return matched;
  }
  return computers[0] ?? null;
}

function mapMusePulse(
  hostDeviceId: string,
  muse: MusePulseOverviewResult | null,
  channelsCount: number,
  pairedComputersCount: number,
  fallbackTeamCount: number,
  fallbackApprovalsCount: number,
): CachedMusePulse {
  const p = muse?.overview?.pulse;
  return {
    hostDeviceId,
    museNamespaceVersion: muse?.namespace ?? 'muse-v1',
    teamCount: p?.teamCount ?? fallbackTeamCount,
    pendingApprovalsCount: p?.pendingApprovalsCount ?? fallbackApprovalsCount,
    pendingProposalsCount: p?.pendingProposalsCount ?? 0,
    openDealsCount: p?.openDealsCount ?? 0,
    openDealsValueMinor: p?.openDealsValueMinor ?? 0,
    spacesCount: p?.spacesCount ?? 0,
    unreadHeartbeatsCount: p?.unreadHeartbeatsCount ?? 0,
    channelsCount,
    pairedComputersCount: p?.pairedComputersCount ?? pairedComputersCount,
    updatedAt: Date.now(),
  };
}

function parseExpression(raw: unknown): BotExpression {
  switch (raw) {
    case 'thinking':
    case 'working':
    case 'waiting':
    case 'success':
    case 'error':
    case 'sleeping':
      return raw;
    default:
      return 'idle';
  }
}

export const useMobileStore = create<MobileAppState>((set, get) => {
  gatewayClient.onEvent((eventName, payload) => {
    const activeId = get().activeHostDeviceId;
    const cache = getOfflineCache();

    if (eventName === 'session.revoked') {
      const reason =
        typeof (payload as { reason?: string })?.reason === 'string'
          ? (payload as { reason: string }).reason
          : 'Access revoked from desktop.';
      if (activeId) {
        cache.markComputerRevoked(activeId, reason);
        void defaultTokenVault.deleteDeviceToken(activeId);
        set({
          computers: cache.listComputers(),
          connectionState: 'revoked',
          connectionError: reason,
          lastPingMs: null,
        });
      }
      return;
    }

    if (eventName === 'chat.status') {
      const ev = payload as MobileChatStreamPayload;
      if (ev?.minionId) {
        set((s) => ({
          minionExpressions: {
            ...s.minionExpressions,
            [ev.minionId]: parseExpression(ev.expression),
          },
        }));
      }
      return;
    }

    if (eventName === 'chat.delta') {
      const ev = payload as MobileChatStreamPayload;
      if (!ev?.threadId) return;
      set((s) => {
        const prev = s.streamingChatByThread[ev.threadId];
        const nextText = ev.replace
          ? (ev.delta ?? '')
          : `${prev && prev.messageId === ev.messageId ? prev.content : ''}${ev.delta ?? ''}`;
        return {
          streamingChatByThread: {
            ...s.streamingChatByThread,
            [ev.threadId]: {
              messageId: ev.messageId,
              minionId: ev.minionId,
              content: nextText,
            },
          },
          minionExpressions: ev.minionId
            ? { ...s.minionExpressions, [ev.minionId]: parseExpression(ev.expression ?? 'working') }
            : s.minionExpressions,
        };
      });
      return;
    }

    if (eventName === 'chat.done' || eventName === 'chat.error') {
      const ev = payload as MobileChatStreamPayload;
      if (!ev?.threadId) return;
      if (activeId && ev.message) {
        cache.upsertMessages(activeId, [ev.message]);
      }
      set((s) => {
        const nextStream = { ...s.streamingChatByThread };
        delete nextStream[ev.threadId];
        const nextMessages =
          activeId && ev.message
            ? {
                ...s.messagesByThread,
                [ev.threadId]: cache.listMessages(activeId, ev.threadId),
              }
            : s.messagesByThread;
        return {
          streamingChatByThread: nextStream,
          messagesByThread: nextMessages,
          minionExpressions: ev.minionId
            ? {
                ...s.minionExpressions,
                [ev.minionId]: eventName === 'chat.error' ? 'error' : 'idle',
              }
            : s.minionExpressions,
        };
      });
      return;
    }

    if (eventName === 'channel.handoff') {
      const ev = payload as MobileChannelStreamPayload;
      if (!ev?.channelId) return;
      set((s) => ({
        streamingChannelById: {
          ...s.streamingChannelById,
          [ev.channelId]: {
            messageId: ev.messageId ?? `stream-${Date.now()}`,
            minionId: ev.minionId ?? null,
            minionName: ev.minionName ?? ev.message?.senderName ?? 'Teammate',
            handoffFromName: ev.handoffFromName ?? ev.message?.handoffFromName ?? null,
            content: '',
          },
        },
      }));
      return;
    }

    if (eventName === 'channel.delta') {
      const ev = payload as MobileChannelStreamPayload;
      if (!ev?.channelId) return;
      set((s) => {
        const prev = s.streamingChannelById[ev.channelId];
        const sameMsg = prev && ev.messageId && prev.messageId === ev.messageId;
        const matchedBot = ev.minionId
          ? s.minions.find((m) => m.id === ev.minionId)
          : undefined;
        const nextText = ev.replace
          ? (ev.delta ?? '')
          : `${sameMsg ? prev.content : ''}${ev.delta ?? ''}`;
        return {
          streamingChannelById: {
            ...s.streamingChannelById,
            [ev.channelId]: {
              messageId: ev.messageId ?? prev?.messageId ?? `stream-${Date.now()}`,
              minionId: ev.minionId ?? prev?.minionId ?? null,
              minionName:
                ev.minionName ?? matchedBot?.name ?? (sameMsg ? prev.minionName : 'Teammate'),
              handoffFromName: sameMsg ? prev.handoffFromName : ev.handoffFromName ?? null,
              content: nextText,
            },
          },
        };
      });
      return;
    }

    if (eventName === 'channel.done' || eventName === 'channel.error') {
      const ev = payload as MobileChannelStreamPayload;
      if (!ev?.channelId) return;
      if (activeId && ev.message) {
        cache.upsertChannelMessages(activeId, [ev.message]);
      }
      set((s) => {
        const nextStream = { ...s.streamingChannelById };
        delete nextStream[ev.channelId];
        const nextMsgs =
          activeId && ev.message
            ? {
                ...s.channelMessagesById,
                [ev.channelId]: cache.listChannelMessages(activeId, ev.channelId),
              }
            : s.channelMessagesById;
        return {
          streamingChannelById: nextStream,
          channelMessagesById: nextMsgs,
        };
      });
      return;
    }

    if (eventName === 'muse.task.updated') {
      const task = (payload as { task?: MobileMuseTask })?.task;
      if (activeId && task) {
        cache.upsertMuseTasks(activeId, [task]);
        set({ museTasks: cache.listMuseTasks(activeId) });
      }
      return;
    }

    if (
      eventName === 'approval.requested' ||
      eventName === 'muse.approval.requested' ||
      eventName === 'muse.heartbeat' ||
      eventName === 'briefing.updated'
    ) {
      const formatted = formatAlertForEvent(eventName, payload);
      if (formatted) {
        void sendLocalAlert(formatted);
      }
      if (gatewayClient.connected) {
        void get().refreshActiveComputer();
      }
      return;
    }

    if (eventName === 'browser.frame') {
      const frame = payload as MobileBrowserFrameEvent;
      if (frame?.minionId && frame.dataBase64) {
        set((s) => {
          const prev = s.browserFrameByMinion[frame.minionId];
          if (prev && frame.seq < prev.seq) return s;
          return {
            browserFrameByMinion: {
              ...s.browserFrameByMinion,
              [frame.minionId]: frame,
            },
          };
        });
      }
      return;
    }

    if (eventName === 'browser.status') {
      const st = payload as MobileBrowserStatus;
      if (st?.minionId) {
        set((s) => ({
          browserStatusByMinion: {
            ...s.browserStatusByMinion,
            [st.minionId]: st,
          },
        }));
      }
      return;
    }

    if (eventName === 'approval.resolved' || eventName === 'host.status_changed') {
      if (gatewayClient.connected) {
        void get().refreshActiveComputer();
      }
    }
  });

  gatewayClient.onClose(({ revoked, reason }) => {
    const curState = get().connectionState;
    if (curState === 'revoked') return;
    if (revoked) {
      const hostId = get().activeHostDeviceId;
      if (hostId) {
        const cache = getOfflineCache();
        cache.markComputerRevoked(hostId, reason || 'Access revoked by desktop.');
        void defaultTokenVault.deleteDeviceToken(hostId);
        set({
          computers: cache.listComputers(),
          connectionState: 'revoked',
          connectionError: reason || 'Access revoked by desktop. Pair again to reconnect.',
          lastPingMs: null,
        });
      }
      return;
    }
    if (get().activeHostDeviceId) {
      const comp = get().computers.find((c) => c.hostDeviceId === get().activeHostDeviceId);
      set({
        connectionState: 'offline',
        lastPingMs: null,
        streamingChatByThread: {},
        streamingChannelById: {},
        minionExpressions: {},
      });
      if (get().backgroundAlertsEnabled) {
        void syncForegroundAlertService({
          enabled: true,
          hostName: comp?.displayName ?? 'M Bots Desktop',
          connected: false,
          pendingCount: computeInboxBadgeCount(
            get().approvalsInbox,
            get().briefing,
            get().heartbeats,
          ),
        });
      }
    }
  });

  return {
    hydrated: false,
    phoneId: null,
    phoneDisplayName: Platform.OS === 'ios' ? 'My iPhone' : 'My Android Phone',
    themePreference: 'dark',
    avatarStyle: 'colour',
    workspaceMode: 'mbots',
    backgroundAlertsEnabled: false,

    computers: [],
    activeHostDeviceId: null,
    minions: [],
    channels: [],
    musePulse: null,
    approvalsInbox: EMPTY_APPROVALS,
    briefing: null,
    heartbeats: EMPTY_HEARTBEATS,
    roles: [],
    providerAccounts: [],
    computerOptions: [],
    connectedApps: [],
    appPermissions: [],
    museSpaces: [],
    usageDashboard: null,
    crmOverview: null,
    pendingShare: null,
    browserStatusByMinion: {},
    browserFrameByMinion: {},

    minionExpressions: {},
    threadsByMinion: {},
    messagesByThread: {},
    streamingChatByThread: {},
    channelMessagesById: {},
    streamingChannelById: {},
    museThreads: [],
    museMessagesByThread: {},
    museTasks: [],
    museSending: false,
    outbox: [],
    flushingOutbox: false,

    connectionState: 'idle',
    activeRouteKind: null,
    lastPingMs: null,
    connectionError: null,
    syncing: false,

    hydrate: async () => {
      if (get().hydrated) return;
      const cache = getOfflineCache();
      const prefs = cache.getPreferences();
      const computers = cache.listComputers();
      const initial = pickInitialComputer(computers, prefs.activeHostDeviceId);
      const activeId = initial?.hostDeviceId ?? null;
      const minions = activeId ? cache.listMinions(activeId) : [];
      const channels = activeId ? cache.listChannels(activeId) : [];
      const musePulse = activeId ? cache.getMusePulse(activeId) : null;
      const museThreads = activeId ? cache.listMuseThreads(activeId) : [];
      const museTasks = activeId ? cache.listMuseTasks(activeId) : [];
      const outbox = activeId ? cache.listOutbox(activeId) : [];
      const approvalsInbox = (activeId ? cache.getApprovalsInbox(activeId) : null) ?? EMPTY_APPROVALS;
      const briefing = activeId ? cache.getBriefing(activeId) : null;
      const heartbeats = (activeId ? cache.getHeartbeats(activeId) : null) ?? EMPTY_HEARTBEATS;
      const rolesCache = activeId ? cache.getRolesAndOptions(activeId) : null;
      const appsCache = activeId ? cache.getConnectedApps(activeId) : null;
      const museSpaces = activeId ? cache.getMuseSpaces(activeId) : [];
      const usageDashboard = activeId ? cache.getUsageDashboard(activeId) : null;
      const crmOverview = activeId ? cache.getCrmOverview(activeId) : null;

      set({
        hydrated: true,
        themePreference: prefs.themePreference,
        avatarStyle: prefs.avatarStyle,
        workspaceMode: prefs.workspaceMode,
        backgroundAlertsEnabled: prefs.backgroundAlertsEnabled,
        phoneDisplayName: prefs.phoneDisplayName,
        computers,
        activeHostDeviceId: activeId,
        minions,
        channels,
        musePulse,
        museThreads,
        museTasks,
        outbox,
        approvalsInbox,
        briefing,
        heartbeats,
        roles: rolesCache?.roles ?? [],
        providerAccounts: rolesCache?.accounts ?? [],
        computerOptions: rolesCache?.computers ?? [],
        connectedApps: appsCache?.apps ?? [],
        appPermissions: appsCache?.permissions ?? [],
        museSpaces,
        usageDashboard,
        crmOverview,
        connectionState:
          initial?.status === 'revoked'
            ? 'revoked'
            : initial
              ? 'offline'
              : 'idle',
        connectionError: initial?.status === 'revoked' ? initial.revokedReason : null,
      });

      void initializeLocalNotifications();
      const phoneId = await defaultTokenVault.getOrCreatePhoneId();
      set({ phoneId });

      if (prefs.backgroundAlertsEnabled && initial) {
        void syncForegroundAlertService({
          enabled: true,
          hostName: initial.displayName,
          connected: false,
          pendingCount: computeInboxBadgeCount(approvalsInbox, briefing, heartbeats),
        });
      }

      if (initial && initial.status === 'paired') {
        void get().connectActiveComputer();
      }
    },

    pairComputer: async (input) => {
      const cache = getOfflineCache();
      const phoneId = get().phoneId ?? (await defaultTokenVault.getOrCreatePhoneId());
      set({ phoneId, connectionState: 'connecting', connectionError: null });

      try {
        const { session, pairResult } = await gatewayClient.connectAndPair({
          wsUrl: input.wsUrl,
          routeKind: input.routeKind,
          pairingCode: input.pairingCode,
          expectedFingerprintPrefix: input.expectedFingerprintPrefix,
          inviteId: input.inviteId,
          phoneId,
          displayName: get().phoneDisplayName,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          osVersion: `${Platform.OS} ${String(Platform.Version)}`,
          appVersion: APP_VERSION,
        });

        await defaultTokenVault.saveDeviceToken(pairResult.hostDeviceId, pairResult.deviceToken);

        const [
          identity,
          summary,
          channelsRes,
          museOv,
          approvalsRes,
          briefingRes,
          heartbeatsRes,
          rolesRes,
          appsRes,
          spacesRes,
          usageRes,
          crmRes,
          pingRes,
        ] = await Promise.all([
          gatewayClient.getHostIdentity().catch(() => null),
          gatewayClient.getWorkspaceSummary().catch(() => null),
          gatewayClient.listChannels().catch(() => null),
          gatewayClient.getMuseOverview().catch(() => null),
          gatewayClient.listApprovals().catch(() => null),
          gatewayClient.getBriefing(24).catch(() => null),
          gatewayClient.listHeartbeats().catch(() => null),
          gatewayClient.listRoles().catch(() => null),
          gatewayClient.listConnectedApps().catch(() => null),
          gatewayClient.listMuseSpaces().catch(() => null),
          gatewayClient.getUsageDashboard('7d', 'bot').catch(() => null),
          gatewayClient.getCrmOverview().catch(() => null),
          gatewayClient.ping().catch(() => null),
        ]);

        const existing = cache
          .listComputers()
          .find((c) => c.hostDeviceId === pairResult.hostDeviceId);
        const availableRoutes: AvailableRouteRecord[] = mergeAvailableRoutes(
          existing?.availableRoutes ?? [],
          identity?.availableRoutes?.map((r) => ({
            routeKind: r.routeKind,
            enabled: r.enabled,
            endpoint: r.endpoint,
          })),
          { routeKind: session.routeKind, wsUrl: session.wsUrl },
        );

        const now = Date.now();
        const record: PairedComputerRecord = {
          hostDeviceId: pairResult.hostDeviceId,
          displayName: identity?.hostDisplayName || pairResult.hostDisplayName,
          hostFingerprint: pairResult.hostFingerprint,
          hostPlatform: identity?.hostPlatform || 'windows',
          scope: pairResult.scope,
          activeRouteKind: session.routeKind,
          wsUrl: session.wsUrl,
          availableRoutes,
          isHome: existing ? existing.isHome : cache.listComputers().length === 0,
          status: 'paired',
          pairedAt: pairResult.pairedAt || now,
          lastSeenAt: now,
          lastSyncedAt: now,
          revokedReason: '',
        };

        cache.upsertComputer(record);
        cache.setPreference('active_host_device_id', record.hostDeviceId);

        const minions = summary?.minions ?? [];
        cache.replaceMinions(record.hostDeviceId, minions, now);
        const channels = channelsRes?.channels ?? [];
        cache.replaceChannels(record.hostDeviceId, channels);
        if (museOv?.overview?.threads) {
          cache.replaceMuseThreads(record.hostDeviceId, museOv.overview.threads);
        }
        if (museOv?.overview?.recentTasks) {
          cache.upsertMuseTasks(record.hostDeviceId, museOv.overview.recentTasks);
        }
        const nextApprovals = approvalsRes ?? EMPTY_APPROVALS;
        const nextBriefing = briefingRes?.briefing ?? null;
        const nextHeartbeats = heartbeatsRes ?? EMPTY_HEARTBEATS;
        cache.saveApprovalsInbox(record.hostDeviceId, nextApprovals);
        if (nextBriefing) cache.saveBriefing(record.hostDeviceId, nextBriefing);
        cache.saveHeartbeats(record.hostDeviceId, nextHeartbeats);
        if (rolesRes) cache.saveRolesAndOptions(record.hostDeviceId, rolesRes);
        if (appsRes) cache.saveConnectedApps(record.hostDeviceId, appsRes);
        if (spacesRes) cache.saveMuseSpaces(record.hostDeviceId, spacesRes.spaces);
        if (usageRes) cache.saveUsageDashboard(record.hostDeviceId, usageRes);
        if (crmRes) cache.saveCrmOverview(record.hostDeviceId, crmRes);

        const pulse = mapMusePulse(
          record.hostDeviceId,
          museOv,
          channels.length || summary?.channelsCount || 0,
          summary?.pairedComputersCount ?? identity?.pairedComputersCount ?? 0,
          minions.length,
          summary?.pendingApprovalsCount ?? 0,
        );
        cache.saveMusePulse(pulse);

        set({
          computers: cache.listComputers(),
          activeHostDeviceId: record.hostDeviceId,
          minions: cache.listMinions(record.hostDeviceId),
          channels: cache.listChannels(record.hostDeviceId),
          musePulse: pulse,
          museThreads: cache.listMuseThreads(record.hostDeviceId),
          museTasks: cache.listMuseTasks(record.hostDeviceId),
          approvalsInbox: nextApprovals,
          briefing: nextBriefing,
          heartbeats: nextHeartbeats,
          roles: rolesRes?.roles ?? [],
          providerAccounts: rolesRes?.accounts ?? [],
          computerOptions: rolesRes?.computers ?? [],
          connectedApps: appsRes?.apps ?? [],
          appPermissions: appsRes?.permissions ?? [],
          museSpaces: spacesRes?.spaces ?? [],
          usageDashboard: usageRes ?? null,
          crmOverview: crmRes ?? null,
          outbox: cache.listOutbox(record.hostDeviceId),
          connectionState: 'online',
          activeRouteKind: session.routeKind,
          lastPingMs: pingRes?.latencyMs ?? null,
          connectionError: null,
        });

        if (get().backgroundAlertsEnabled) {
          void syncForegroundAlertService({
            enabled: true,
            hostName: record.displayName,
            connected: true,
            pendingCount: computeInboxBadgeCount(nextApprovals, nextBriefing, nextHeartbeats),
          });
        }

        void get().flushOutbox();
        return record;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to pair with desktop computer.';
        set({
          connectionState: get().activeHostDeviceId ? 'offline' : 'idle',
          connectionError: message,
        });
        throw err;
      }
    },

    connectActiveComputer: async () => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return;
      const cache = getOfflineCache();
      const computer = cache.listComputers().find((c) => c.hostDeviceId === activeId);
      if (!computer) return;
      if (computer.status === 'revoked') {
        set({
          connectionState: 'revoked',
          connectionError: computer.revokedReason || 'Access revoked from desktop.',
        });
        return;
      }

      const token = await defaultTokenVault.getDeviceToken(activeId);
      if (!token) {
        cache.markComputerRevoked(activeId, 'Local session credential missing. Pair again.');
        set({
          computers: cache.listComputers(),
          connectionState: 'revoked',
          connectionError: 'Session credential missing on phone. Pair again.',
        });
        return;
      }

      const phoneId = get().phoneId ?? (await defaultTokenVault.getOrCreatePhoneId());
      set({ phoneId, connectionState: 'connecting', connectionError: null });

      const candidates = buildOrderedRouteCandidates(computer);
      let lastErr: Error | null = null;

      for (const candidate of candidates) {
        try {
          const session = await gatewayClient.connectSession({
            wsUrl: candidate.wsUrl,
            routeKind: candidate.routeKind,
            deviceToken: token,
            expectedHostDeviceId: computer.hostDeviceId,
            expectedHostFingerprint: computer.hostFingerprint,
            phoneId,
            displayName: get().phoneDisplayName,
            platform: Platform.OS === 'ios' ? 'ios' : 'android',
            osVersion: `${Platform.OS} ${String(Platform.Version)}`,
            appVersion: APP_VERSION,
            timeoutMs: candidate.connectTimeoutMs,
          });

          cache.upsertComputer({
            ...computer,
            activeRouteKind: session.routeKind,
            wsUrl: session.wsUrl,
            lastSeenAt: Date.now(),
          });

          set({
            computers: cache.listComputers(),
            connectionState: 'online',
            activeRouteKind: session.routeKind,
            connectionError: null,
          });
          await get().refreshActiveComputer();
          await get().flushOutbox();
          return;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
          if (
            err instanceof GatewayClientError &&
            (err.code === 'revoked' ||
              err.code === 'unpaired' ||
              err.code === 'auth_failed' ||
              err.code === 'fingerprint_mismatch')
          ) {
            if (err.code === 'revoked' || err.code === 'unpaired') {
              cache.markComputerRevoked(activeId, err.message);
              await defaultTokenVault.deleteDeviceToken(activeId);
              set({
                computers: cache.listComputers(),
                connectionState: 'revoked',
                connectionError: err.message,
                lastPingMs: null,
              });
            } else {
              set({
                connectionState: 'offline',
                connectionError: err.message,
                lastPingMs: null,
              });
            }
            return;
          }
        }
      }

      set({
        connectionState: 'offline',
        lastPingMs: null,
        connectionError:
          lastErr?.message ??
          'Computer is offline or unreachable right now. Showing your cached team.',
      });
    },

    refreshActiveComputer: async () => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return;
      if (!gatewayClient.connected) {
        await get().connectActiveComputer();
        return;
      }

      set({ syncing: true });
      try {
        const [
          identity,
          summary,
          channelsRes,
          museOv,
          approvalsRes,
          briefingRes,
          heartbeatsRes,
          rolesRes,
          appsRes,
          spacesRes,
          usageRes,
          crmRes,
          pingRes,
        ] = await Promise.all([
          gatewayClient.getHostIdentity().catch(() => null),
          gatewayClient.getWorkspaceSummary(),
          gatewayClient.listChannels().catch(() => null),
          gatewayClient.getMuseOverview().catch(() => null),
          gatewayClient.listApprovals().catch(() => null),
          gatewayClient.getBriefing(24).catch(() => null),
          gatewayClient.listHeartbeats().catch(() => null),
          gatewayClient.listRoles().catch(() => null),
          gatewayClient.listConnectedApps().catch(() => null),
          gatewayClient.listMuseSpaces().catch(() => null),
          gatewayClient
            .getUsageDashboard(
              get().usageDashboard?.range ?? '7d',
              get().usageDashboard?.groupBy ?? 'bot',
            )
            .catch(() => null),
          gatewayClient.getCrmOverview().catch(() => null),
          gatewayClient.ping().catch(() => null),
        ]);

        const cache = getOfflineCache();
        const existing = cache.listComputers().find((c) => c.hostDeviceId === activeId);
        const now = Date.now();
        const hostName = identity?.hostDisplayName || summary.hostDisplayName || existing?.displayName || 'M Bots Desktop';
        if (existing) {
          const liveSess = gatewayClient.session;
          cache.upsertComputer({
            ...existing,
            displayName: hostName,
            hostPlatform: identity?.hostPlatform || existing.hostPlatform,
            activeRouteKind: liveSess?.routeKind ?? existing.activeRouteKind,
            wsUrl: liveSess?.wsUrl ?? existing.wsUrl,
            availableRoutes: mergeAvailableRoutes(
              existing.availableRoutes,
              identity?.availableRoutes?.map((r) => ({
                routeKind: r.routeKind,
                enabled: r.enabled,
                endpoint: r.endpoint,
              })),
              liveSess ? { routeKind: liveSess.routeKind, wsUrl: liveSess.wsUrl } : undefined,
            ),
            lastSeenAt: now,
            lastSyncedAt: now,
          });
        }
        cache.replaceMinions(activeId, summary.minions, now);
        if (channelsRes) {
          cache.replaceChannels(activeId, channelsRes.channels);
        }
        if (museOv?.overview?.threads) {
          cache.replaceMuseThreads(activeId, museOv.overview.threads);
        }
        if (museOv?.overview?.recentTasks) {
          cache.upsertMuseTasks(activeId, museOv.overview.recentTasks);
        }
        const nextApprovals = approvalsRes ?? get().approvalsInbox;
        const nextBriefing = briefingRes?.briefing ?? get().briefing;
        const nextHeartbeats = heartbeatsRes ?? get().heartbeats;
        if (approvalsRes) cache.saveApprovalsInbox(activeId, approvalsRes);
        if (briefingRes?.briefing) cache.saveBriefing(activeId, briefingRes.briefing);
        if (heartbeatsRes) cache.saveHeartbeats(activeId, heartbeatsRes);
        if (rolesRes) cache.saveRolesAndOptions(activeId, rolesRes);
        if (appsRes) cache.saveConnectedApps(activeId, appsRes);
        if (spacesRes) cache.saveMuseSpaces(activeId, spacesRes.spaces);
        if (usageRes) cache.saveUsageDashboard(activeId, usageRes);
        if (crmRes) cache.saveCrmOverview(activeId, crmRes);

        const pulse = mapMusePulse(
          activeId,
          museOv,
          channelsRes?.channels.length ?? summary.channelsCount,
          summary.pairedComputersCount,
          summary.minions.length,
          summary.pendingApprovalsCount,
        );
        cache.saveMusePulse(pulse);

        set({
          computers: cache.listComputers(),
          minions: cache.listMinions(activeId),
          channels: cache.listChannels(activeId),
          musePulse: pulse,
          museThreads: cache.listMuseThreads(activeId),
          museTasks: cache.listMuseTasks(activeId),
          approvalsInbox: nextApprovals,
          briefing: nextBriefing,
          heartbeats: nextHeartbeats,
          roles: rolesRes?.roles ?? get().roles,
          providerAccounts: rolesRes?.accounts ?? get().providerAccounts,
          computerOptions: rolesRes?.computers ?? get().computerOptions,
          connectedApps: appsRes?.apps ?? get().connectedApps,
          appPermissions: appsRes?.permissions ?? get().appPermissions,
          museSpaces: spacesRes?.spaces ?? get().museSpaces,
          usageDashboard: usageRes ?? get().usageDashboard,
          crmOverview: crmRes ?? get().crmOverview,
          outbox: cache.listOutbox(activeId),
          lastPingMs: pingRes?.latencyMs ?? get().lastPingMs,
          connectionState: 'online',
          connectionError: null,
          syncing: false,
        });

        if (get().backgroundAlertsEnabled) {
          void syncForegroundAlertService({
            enabled: true,
            hostName,
            connected: true,
            pendingCount: computeInboxBadgeCount(nextApprovals, nextBriefing, nextHeartbeats),
          });
        }
      } catch (err) {
        set({
          syncing: false,
          connectionError: err instanceof Error ? err.message : 'Sync failed.',
        });
      }
    },

    pingActiveComputer: async () => {
      if (!gatewayClient.connected) {
        await get().connectActiveComputer();
        return get().lastPingMs;
      }
      try {
        const { latencyMs } = await gatewayClient.ping();
        set({ lastPingMs: latencyMs, connectionError: null });
        return latencyMs;
      } catch (err) {
        set({
          connectionState: 'offline',
          lastPingMs: null,
          connectionError: err instanceof Error ? err.message : 'Ping timed out.',
        });
        return null;
      }
    },

    selectComputer: async (hostDeviceId) => {
      const cache = getOfflineCache();
      gatewayClient.disconnect();
      cache.setPreference('active_host_device_id', hostDeviceId);
      const comp = cache.listComputers().find((c) => c.hostDeviceId === hostDeviceId);
      const rolesCache = cache.getRolesAndOptions(hostDeviceId);
      const appsCache = cache.getConnectedApps(hostDeviceId);
      set({
        activeHostDeviceId: hostDeviceId,
        minions: cache.listMinions(hostDeviceId),
        channels: cache.listChannels(hostDeviceId),
        musePulse: cache.getMusePulse(hostDeviceId),
        museThreads: cache.listMuseThreads(hostDeviceId),
        museTasks: cache.listMuseTasks(hostDeviceId),
        approvalsInbox: cache.getApprovalsInbox(hostDeviceId) ?? EMPTY_APPROVALS,
        briefing: cache.getBriefing(hostDeviceId),
        heartbeats: cache.getHeartbeats(hostDeviceId) ?? EMPTY_HEARTBEATS,
        roles: rolesCache?.roles ?? [],
        providerAccounts: rolesCache?.accounts ?? [],
        computerOptions: rolesCache?.computers ?? [],
        connectedApps: appsCache?.apps ?? [],
        appPermissions: appsCache?.permissions ?? [],
        museSpaces: cache.getMuseSpaces(hostDeviceId),
        usageDashboard: cache.getUsageDashboard(hostDeviceId),
        crmOverview: cache.getCrmOverview(hostDeviceId),
        outbox: cache.listOutbox(hostDeviceId),
        threadsByMinion: {},
        messagesByThread: {},
        channelMessagesById: {},
        museMessagesByThread: {},
        streamingChatByThread: {},
        streamingChannelById: {},
        minionExpressions: {},
        connectionState: comp?.status === 'revoked' ? 'revoked' : 'offline',
        activeRouteKind: comp?.activeRouteKind ?? null,
        lastPingMs: null,
        connectionError: comp?.status === 'revoked' ? comp.revokedReason : null,
      });
      if (comp && comp.status === 'paired') {
        await get().connectActiveComputer();
      }
    },

    setHomeComputer: (hostDeviceId) => {
      const cache = getOfflineCache();
      cache.setHomeComputer(hostDeviceId);
      set({ computers: cache.listComputers() });
    },

    updateComputerRelayUrl: async (hostDeviceId, relayUrl) => {
      const cache = getOfflineCache();
      const comp = cache.listComputers().find((c) => c.hostDeviceId === hostDeviceId);
      if (!comp) throw new Error('Paired computer not found.');
      const nextRoutes = withUpdatedRelayRoute(comp.availableRoutes, hostDeviceId, relayUrl);
      cache.upsertComputer({
        ...comp,
        availableRoutes: nextRoutes,
      });
      set({ computers: cache.listComputers() });
      if (
        get().activeHostDeviceId === hostDeviceId &&
        get().connectionState === 'offline' &&
        relayUrl.trim().length > 0
      ) {
        await get().connectActiveComputer();
      }
    },

    probeFastestRoute: async () => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) {
        return { upgraded: false, routeKind: null, message: 'No computer selected.' };
      }
      const cache = getOfflineCache();
      const computer = cache.listComputers().find((c) => c.hostDeviceId === activeId);
      if (!computer || computer.status === 'revoked') {
        return { upgraded: false, routeKind: null, message: 'Computer is not paired.' };
      }

      // If currently offline, run the full 4-route waterfall (LAN -> Tailscale -> Cloudflare -> Relay).
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        await get().connectActiveComputer();
        const nextRoute = get().activeRouteKind;
        const ok = get().connectionState === 'online' && nextRoute !== null;
        return {
          upgraded: ok,
          routeKind: nextRoute,
          message: ok
            ? `Connected via ${nextRoute!.toUpperCase()}.`
            : get().connectionError ?? 'All configured routes are currently unreachable.',
        };
      }

      const currentRoute = get().activeRouteKind ?? computer.activeRouteKind;
      const faster = pickHigherPriorityRoutes(computer, currentRoute);
      if (faster.length === 0) {
        const ms = await get().pingActiveComputer();
        return {
          upgraded: false,
          routeKind: currentRoute,
          message: `Already on fastest route (${currentRoute.toUpperCase()}${ms ? ` · ${ms}ms` : ''}).`,
        };
      }

      // Probe higher-priority direct routes WITHOUT dropping the active Relay session first!
      let reachableCandidate: (typeof faster)[number] | null = null;
      for (const candidate of faster) {
        try {
          const health = await probeGatewayHealth(candidate.wsUrl, candidate.connectTimeoutMs);
          if (health.hostDeviceId === computer.hostDeviceId) {
            reachableCandidate = candidate;
            break;
          }
        } catch {
          // Try next higher-priority candidate
        }
      }

      if (!reachableCandidate) {
        return {
          upgraded: false,
          routeKind: currentRoute,
          message: `Direct routes unreachable — staying securely on ${currentRoute.toUpperCase()}.`,
        };
      }

      const token = await defaultTokenVault.getDeviceToken(activeId);
      if (!token) {
        return {
          upgraded: false,
          routeKind: currentRoute,
          message: 'Session key missing — staying on active route.',
        };
      }
      const phoneId = get().phoneId ?? (await defaultTokenVault.getOrCreatePhoneId());

      try {
        const session = await gatewayClient.connectSession({
          wsUrl: reachableCandidate.wsUrl,
          routeKind: reachableCandidate.routeKind,
          deviceToken: token,
          expectedHostDeviceId: computer.hostDeviceId,
          expectedHostFingerprint: computer.hostFingerprint,
          phoneId,
          displayName: get().phoneDisplayName,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          osVersion: `${Platform.OS} ${String(Platform.Version)}`,
          appVersion: APP_VERSION,
          timeoutMs: 2500,
        });
        cache.upsertComputer({
          ...computer,
          activeRouteKind: session.routeKind,
          wsUrl: session.wsUrl,
          lastSeenAt: Date.now(),
        });
        set({
          computers: cache.listComputers(),
          connectionState: 'online',
          activeRouteKind: session.routeKind,
          connectionError: null,
        });
        await get().refreshActiveComputer();
        await get().flushOutbox();
        return {
          upgraded: true,
          routeKind: session.routeKind,
          message: `Upgraded to faster route (${session.routeKind.toUpperCase()}).`,
        };
      } catch {
        // Fallback immediately back onto the waterfall so we never leave the user stranded.
        await get().connectActiveComputer();
        const fallbackRoute = get().activeRouteKind;
        return {
          upgraded: false,
          routeKind: fallbackRoute,
          message: fallbackRoute
            ? `Direct handshake failed — connected via ${fallbackRoute.toUpperCase()}.`
            : 'Reconnect interrupted — tap Retry to reconnect.',
        };
      }
    },

    forgetComputer: async (hostDeviceId) => {
      const cache = getOfflineCache();
      if (get().activeHostDeviceId === hostDeviceId) {
        gatewayClient.disconnect();
      }
      await defaultTokenVault.deleteDeviceToken(hostDeviceId);
      cache.deleteComputer(hostDeviceId);
      const remaining = cache.listComputers();
      const next = pickInitialComputer(remaining, null);
      const nextId = next?.hostDeviceId ?? null;
      cache.setPreference('active_host_device_id', nextId ?? '');
      const rolesCache = nextId ? cache.getRolesAndOptions(nextId) : null;
      const appsCache = nextId ? cache.getConnectedApps(nextId) : null;
      set({
        computers: remaining,
        activeHostDeviceId: nextId,
        minions: nextId ? cache.listMinions(nextId) : [],
        channels: nextId ? cache.listChannels(nextId) : [],
        musePulse: nextId ? cache.getMusePulse(nextId) : null,
        museThreads: nextId ? cache.listMuseThreads(nextId) : [],
        museTasks: nextId ? cache.listMuseTasks(nextId) : [],
        approvalsInbox: (nextId ? cache.getApprovalsInbox(nextId) : null) ?? EMPTY_APPROVALS,
        briefing: nextId ? cache.getBriefing(nextId) : null,
        heartbeats: (nextId ? cache.getHeartbeats(nextId) : null) ?? EMPTY_HEARTBEATS,
        roles: rolesCache?.roles ?? [],
        providerAccounts: rolesCache?.accounts ?? [],
        computerOptions: rolesCache?.computers ?? [],
        connectedApps: appsCache?.apps ?? [],
        appPermissions: appsCache?.permissions ?? [],
        museSpaces: nextId ? cache.getMuseSpaces(nextId) : [],
        usageDashboard: nextId ? cache.getUsageDashboard(nextId) : null,
        crmOverview: nextId ? cache.getCrmOverview(nextId) : null,
        outbox: nextId ? cache.listOutbox(nextId) : [],
        threadsByMinion: {},
        messagesByThread: {},
        channelMessagesById: {},
        museMessagesByThread: {},
        connectionState: next ? (next.status === 'revoked' ? 'revoked' : 'offline') : 'idle',
        activeRouteKind: next?.activeRouteKind ?? null,
        lastPingMs: null,
        connectionError: null,
      });
      if (next && next.status === 'paired') {
        void get().connectActiveComputer();
      }
    },

    clearOfflineCache: () => {
      const cache = getOfflineCache();
      cache.clearWorkspaceCache();
      set({
        minions: [],
        channels: [],
        musePulse: null,
        threadsByMinion: {},
        messagesByThread: {},
        channelMessagesById: {},
        museThreads: [],
        museMessagesByThread: {},
        museTasks: [],
        approvalsInbox: EMPTY_APPROVALS,
        briefing: null,
        heartbeats: EMPTY_HEARTBEATS,
        roles: [],
        providerAccounts: [],
        computerOptions: [],
        connectedApps: [],
        appPermissions: [],
        museSpaces: [],
        usageDashboard: null,
        crmOverview: null,
        outbox: [],
      });
    },

    setThemePreference: (pref) => {
      getOfflineCache().setPreference('theme_preference', pref);
      set({ themePreference: pref });
    },

    setAvatarStyle: (style) => {
      getOfflineCache().setPreference('avatar_style', style);
      set({ avatarStyle: style });
    },

    setWorkspaceMode: (mode) => {
      getOfflineCache().setPreference('workspace_mode', mode);
      set({ workspaceMode: mode });
    },

    setBackgroundAlertsEnabled: async (enabled) => {
      if (enabled) {
        await requestAlertPermissions();
      }
      getOfflineCache().setPreference('background_alerts_enabled', enabled ? '1' : '0');
      set({ backgroundAlertsEnabled: enabled });
      const activeComp = get().computers.find(
        (c) => c.hostDeviceId === get().activeHostDeviceId,
      );
      await syncForegroundAlertService({
        enabled,
        hostName: activeComp?.displayName ?? 'M Bots Desktop',
        connected: get().connectionState === 'online',
        pendingCount: computeInboxBadgeCount(
          get().approvalsInbox,
          get().briefing,
          get().heartbeats,
        ),
      });
      return enabled;
    },

    setPhoneDisplayName: (name) => {
      const clean = name.trim().slice(0, 48) || 'My Android Phone';
      getOfflineCache().setPreference('phone_display_name', clean);
      set({ phoneDisplayName: clean });
    },

    disconnectNow: () => {
      gatewayClient.disconnect();
      set({
        connectionState: get().activeHostDeviceId ? 'offline' : 'idle',
        lastPingMs: null,
        streamingChatByThread: {},
        streamingChannelById: {},
        minionExpressions: {},
      });
    },

    // ---- Bucket M.03: 1-on-1 Bot Chat ----

    loadMinionThreads: async (minionId) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return [];
      const cache = getOfflineCache();
      const cached = cache.listThreads(activeId, minionId);
      set((s) => ({ threadsByMinion: { ...s.threadsByMinion, [minionId]: cached } }));

      if (!gatewayClient.connected) return cached;
      try {
        const res = await gatewayClient.listThreads(minionId);
        cache.replaceThreads(activeId, minionId, res.threads);
        const updated = cache.listThreads(activeId, minionId);
        set((s) => ({ threadsByMinion: { ...s.threadsByMinion, [minionId]: updated } }));
        return updated;
      } catch {
        return cached;
      }
    },

    createMinionThread: async (minionId, title) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId || !gatewayClient.connected) {
        throw new GatewayClientError('not_connected', 'Connect to desktop to start a new thread.');
      }
      const res = await gatewayClient.createThread(minionId, title);
      const cache = getOfflineCache();
      const list = await gatewayClient.listThreads(minionId);
      cache.replaceThreads(activeId, minionId, list.threads);
      set((s) => ({
        threadsByMinion: {
          ...s.threadsByMinion,
          [minionId]: cache.listThreads(activeId, minionId),
        },
      }));
      return res.thread;
    },

    loadThreadMessages: async (threadId) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return [];
      const cache = getOfflineCache();
      const cached = cache.listMessages(activeId, threadId);
      set((s) => ({ messagesByThread: { ...s.messagesByThread, [threadId]: cached } }));

      if (!gatewayClient.connected) return cached;
      try {
        const page = await gatewayClient.listMessages(threadId, { limit: 60 });
        cache.upsertMessages(activeId, page.messages);
        const updated = cache.listMessages(activeId, threadId);
        set((s) => ({ messagesByThread: { ...s.messagesByThread, [threadId]: updated } }));
        return updated;
      } catch {
        return cached;
      }
    },

    sendChatMessage: async (threadId, minionId, content, attachments = []) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) {
        throw new GatewayClientError('not_connected', 'No paired computer selected.');
      }
      const cache = getOfflineCache();
      const clientMessageId = makeClientMessageId();
      const clean = content.trim();

      if (!gatewayClient.connected || get().connectionState !== 'online') {
        cache.enqueueOutbox({
          clientMessageId,
          hostDeviceId: activeId,
          targetKind: 'chat',
          targetId: threadId,
          content: clean,
          attachments,
          status: 'queued',
          errorText: null,
          createdAt: Date.now(),
        });
        set({ outbox: cache.listOutbox(activeId) });
        return { queued: true, clientMessageId, threadId };
      }

      try {
        const ack = await gatewayClient.sendChatMessage({
          threadId,
          content: clean,
          clientMessageId,
          attachments: attachments.length > 0 ? attachments : undefined,
        });
        cache.upsertMessages(activeId, [ack.userMessage]);
        set((s) => ({
          messagesByThread: {
            ...s.messagesByThread,
            [threadId]: cache.listMessages(activeId, threadId),
          },
          streamingChatByThread: {
            ...s.streamingChatByThread,
            [threadId]: {
              messageId: ack.assistantMessage.id,
              minionId,
              content: '',
            },
          },
          minionExpressions: {
            ...s.minionExpressions,
            [minionId]: 'thinking',
          },
        }));
        return { queued: false, clientMessageId, threadId };
      } catch (err) {
        if (isTransientNetworkError(err)) {
          cache.enqueueOutbox({
            clientMessageId,
            hostDeviceId: activeId,
            targetKind: 'chat',
            targetId: threadId,
            content: clean,
            attachments,
            status: 'queued',
            errorText: null,
            createdAt: Date.now(),
          });
          set({ outbox: cache.listOutbox(activeId) });
          return { queued: true, clientMessageId, threadId };
        }
        throw err;
      }
    },

    stopChat: async (threadId) => {
      if (!gatewayClient.connected) return;
      try {
        await gatewayClient.stopChat(threadId);
      } catch {
        // Ignore stop error if turn already completed
      }
    },

    // ---- Bucket M.03: Group Channels ----

    loadChannelMessages: async (channelId) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return [];
      const cache = getOfflineCache();
      const cached = cache.listChannelMessages(activeId, channelId);
      set((s) => ({ channelMessagesById: { ...s.channelMessagesById, [channelId]: cached } }));

      if (!gatewayClient.connected) return cached;
      try {
        const page = await gatewayClient.listChannelMessages(channelId, { limit: 60 });
        cache.upsertChannelMessages(activeId, page.messages);
        const updated = cache.listChannelMessages(activeId, channelId);
        set((s) => ({
          channelMessagesById: { ...s.channelMessagesById, [channelId]: updated },
        }));
        return updated;
      } catch {
        return cached;
      }
    },

    sendChannelMessage: async (channelId, content, attachments = []) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) {
        throw new GatewayClientError('not_connected', 'No paired computer selected.');
      }
      const cache = getOfflineCache();
      const clientMessageId = makeClientMessageId();
      const clean = content.trim();

      if (!gatewayClient.connected || get().connectionState !== 'online') {
        cache.enqueueOutbox({
          clientMessageId,
          hostDeviceId: activeId,
          targetKind: 'channel',
          targetId: channelId,
          content: clean,
          attachments,
          status: 'queued',
          errorText: null,
          createdAt: Date.now(),
        });
        set({ outbox: cache.listOutbox(activeId) });
        return { queued: true, clientMessageId };
      }

      try {
        const ack = await gatewayClient.sendChannelMessage({
          channelId,
          content: clean,
          clientMessageId,
          attachments: attachments.length > 0 ? attachments : undefined,
        });
        cache.upsertChannelMessages(activeId, [ack.userMessage]);
        set((s) => ({
          channelMessagesById: {
            ...s.channelMessagesById,
            [channelId]: cache.listChannelMessages(activeId, channelId),
          },
        }));
        return { queued: false, clientMessageId };
      } catch (err) {
        if (isTransientNetworkError(err)) {
          cache.enqueueOutbox({
            clientMessageId,
            hostDeviceId: activeId,
            targetKind: 'channel',
            targetId: channelId,
            content: clean,
            attachments,
            status: 'queued',
            errorText: null,
            createdAt: Date.now(),
          });
          set({ outbox: cache.listOutbox(activeId) });
          return { queued: true, clientMessageId };
        }
        throw err;
      }
    },

    stopChannel: async (channelId) => {
      if (!gatewayClient.connected) return;
      try {
        await gatewayClient.stopChannel(channelId);
      } catch {
        // Ignore if channel turn already ended
      }
    },

    // ---- Bucket M.03: M Muse Bot Chat & Live Proposal Cards ----

    loadMuseData: async (threadId) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return;
      const cache = getOfflineCache();
      const cachedThreads = cache.listMuseThreads(activeId);
      const cachedTasks = cache.listMuseTasks(activeId);
      const targetTid = threadId ?? cachedThreads[0]?.id ?? null;

      set((s) => ({
        museThreads: cachedThreads,
        museTasks: cachedTasks,
        museMessagesByThread: targetTid
          ? {
              ...s.museMessagesByThread,
              [targetTid]: cache.listMuseMessages(activeId, targetTid),
            }
          : s.museMessagesByThread,
      }));

      if (!gatewayClient.connected) return;
      try {
        const ov = await gatewayClient.getMuseOverview();
        cache.replaceMuseThreads(activeId, ov.overview.threads);
        cache.upsertMuseTasks(activeId, ov.overview.recentTasks);
        const resolvedTid = threadId ?? ov.overview.threads[0]?.id ?? null;
        if (resolvedTid) {
          const msgRes = await gatewayClient.listMuseMessages(resolvedTid);
          cache.upsertMuseMessages(activeId, msgRes.messages);
        }
        set((s) => ({
          museThreads: cache.listMuseThreads(activeId),
          museTasks: cache.listMuseTasks(activeId),
          museMessagesByThread: resolvedTid
            ? {
                ...s.museMessagesByThread,
                [resolvedTid]: cache.listMuseMessages(activeId, resolvedTid),
              }
            : s.museMessagesByThread,
        }));
      } catch {
        // Keep cached data on error
      }
    },

    loadMuseMessages: async (threadId) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return [];
      const cache = getOfflineCache();
      const cached = cache.listMuseMessages(activeId, threadId);
      set((s) => ({
        museMessagesByThread: { ...s.museMessagesByThread, [threadId]: cached },
      }));

      if (!gatewayClient.connected) return cached;
      try {
        const res = await gatewayClient.listMuseMessages(threadId);
        cache.upsertMuseMessages(activeId, res.messages);
        const updated = cache.listMuseMessages(activeId, threadId);
        set((s) => ({
          museMessagesByThread: { ...s.museMessagesByThread, [threadId]: updated },
        }));
        return updated;
      } catch {
        return cached;
      }
    },

    sendMuseMessage: async (threadId, content) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) {
        throw new GatewayClientError('not_connected', 'No paired computer selected.');
      }
      const cache = getOfflineCache();
      const clientMessageId = makeClientMessageId();
      const clean = content.trim();

      if (!gatewayClient.connected || get().connectionState !== 'online') {
        cache.enqueueOutbox({
          clientMessageId,
          hostDeviceId: activeId,
          targetKind: 'muse',
          targetId: threadId ?? '',
          content: clean,
          attachments: [],
          status: 'queued',
          errorText: null,
          createdAt: Date.now(),
        });
        set({ outbox: cache.listOutbox(activeId) });
        return { queued: true, clientMessageId, threadId: threadId ?? undefined };
      }

      set({ museSending: true });
      try {
        const res = await gatewayClient.sendMuseMessage({
          threadId: threadId ?? undefined,
          content: clean,
          clientMessageId,
        });
        const existingThreads = cache
          .listMuseThreads(activeId)
          .filter((t) => t.id !== res.thread.id);
        cache.replaceMuseThreads(activeId, [res.thread, ...existingThreads]);
        cache.upsertMuseMessages(activeId, [res.userMessage, res.assistantMessage]);
        if (res.task) {
          cache.upsertMuseTasks(activeId, [res.task]);
        }
        set((s) => ({
          museSending: false,
          museThreads: cache.listMuseThreads(activeId),
          museTasks: cache.listMuseTasks(activeId),
          museMessagesByThread: {
            ...s.museMessagesByThread,
            [res.thread.id]: cache.listMuseMessages(activeId, res.thread.id),
          },
        }));
        return { queued: false, clientMessageId, threadId: res.thread.id };
      } catch (err) {
        set({ museSending: false });
        if (isTransientNetworkError(err)) {
          cache.enqueueOutbox({
            clientMessageId,
            hostDeviceId: activeId,
            targetKind: 'muse',
            targetId: threadId ?? '',
            content: clean,
            attachments: [],
            status: 'queued',
            errorText: null,
            createdAt: Date.now(),
          });
          set({ outbox: cache.listOutbox(activeId) });
          return { queued: true, clientMessageId, threadId: threadId ?? undefined };
        }
        throw err;
      }
    },

    stopMuseTask: async (taskId) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId || !gatewayClient.connected) return;
      const res = await gatewayClient.stopMuseTask(taskId);
      const cache = getOfflineCache();
      cache.upsertMuseTasks(activeId, [res.task]);
      set({ museTasks: cache.listMuseTasks(activeId) });
    },

    resolveMuseProposal: async (taskId, decision) => {
      const activeId = get().activeHostDeviceId;
      if (!activeId || !gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Approvals and proposals require a live desktop connection and cannot be queued offline.',
        );
      }
      try {
        const res = await gatewayClient.resolveMuseProposal(taskId, decision);
        const cache = getOfflineCache();
        cache.upsertMuseTasks(activeId, [res.task]);
        set({ museTasks: cache.listMuseTasks(activeId) });
        // Refresh workspace & pulse so newly hired bots appear immediately on Team Home!
        void get().refreshActiveComputer();
        return res;
      } catch (err) {
        if (isTransientNetworkError(err)) {
          void get().connectActiveComputer();
          throw new GatewayClientError(
            'uncertain_approval',
            'Connection dropped while confirming this proposal. Reconnecting to verify desktop status before trying again — never double-approved.',
          );
        }
        throw err;
      }
    },

    // ---- Bucket M.03: Strictly Sequential FIFO Outbox Flush on Reconnect ----

    flushOutbox: async () => {
      const activeId = get().activeHostDeviceId;
      if (!activeId || !gatewayClient.connected || get().flushingOutbox) return;
      const cache = getOfflineCache();
      const pending = cache.listOutbox(activeId).filter((o) => o.status !== 'failed');
      if (pending.length === 0) return;

      set({ flushingOutbox: true });
      try {
        for (const item of pending) {
          if (!gatewayClient.connected) break;
          cache.updateOutboxStatus(item.clientMessageId, 'sending', null);
          set({ outbox: cache.listOutbox(activeId) });

          try {
            if (item.targetKind === 'chat') {
              const ack = await gatewayClient.sendChatMessage({
                threadId: item.targetId,
                content: item.content,
                clientMessageId: item.clientMessageId,
                attachments: item.attachments.length > 0 ? item.attachments : undefined,
              });
              cache.upsertMessages(activeId, [ack.userMessage]);
              cache.removeOutboxItem(item.clientMessageId);
              set((s) => ({
                outbox: cache.listOutbox(activeId),
                messagesByThread: {
                  ...s.messagesByThread,
                  [item.targetId]: cache.listMessages(activeId, item.targetId),
                },
              }));
            } else if (item.targetKind === 'channel') {
              const ack = await gatewayClient.sendChannelMessage({
                channelId: item.targetId,
                content: item.content,
                clientMessageId: item.clientMessageId,
                attachments: item.attachments.length > 0 ? item.attachments : undefined,
              });
              cache.upsertChannelMessages(activeId, [ack.userMessage]);
              cache.removeOutboxItem(item.clientMessageId);
              set((s) => ({
                outbox: cache.listOutbox(activeId),
                channelMessagesById: {
                  ...s.channelMessagesById,
                  [item.targetId]: cache.listChannelMessages(activeId, item.targetId),
                },
              }));
            } else if (item.targetKind === 'muse') {
              const res = await gatewayClient.sendMuseMessage({
                threadId: item.targetId || undefined,
                content: item.content,
                clientMessageId: item.clientMessageId,
              });
              const existingThreads = cache
                .listMuseThreads(activeId)
                .filter((t) => t.id !== res.thread.id);
              cache.replaceMuseThreads(activeId, [res.thread, ...existingThreads]);
              cache.upsertMuseMessages(activeId, [res.userMessage, res.assistantMessage]);
              if (res.task) {
                cache.upsertMuseTasks(activeId, [res.task]);
              }
              cache.removeOutboxItem(item.clientMessageId);
              set((s) => ({
                outbox: cache.listOutbox(activeId),
                museThreads: cache.listMuseThreads(activeId),
                museTasks: cache.listMuseTasks(activeId),
                museMessagesByThread: {
                  ...s.museMessagesByThread,
                  [res.thread.id]: cache.listMuseMessages(activeId, res.thread.id),
                },
              }));
            }
          } catch (err) {
            if (isTransientNetworkError(err)) {
              cache.updateOutboxStatus(item.clientMessageId, 'queued', null);
              set({ outbox: cache.listOutbox(activeId) });
              break;
            }
            const errMsg = err instanceof Error ? err.message : 'Failed to deliver queued message.';
            cache.updateOutboxStatus(item.clientMessageId, 'failed', errMsg);
            set({ outbox: cache.listOutbox(activeId) });
          }
        }
      } finally {
        set({ flushingOutbox: false });
      }
    },

    dismissOutboxItem: (clientMessageId) => {
      const activeId = get().activeHostDeviceId;
      const cache = getOfflineCache();
      cache.removeOutboxItem(clientMessageId);
      if (activeId) {
        set({ outbox: cache.listOutbox(activeId) });
      }
    },

    // ---- Bucket M.04: Unified Approvals Inbox, Briefing & Heartbeats ----

    loadInboxData: async () => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return;
      const cache = getOfflineCache();
      set({
        approvalsInbox: cache.getApprovalsInbox(activeId) ?? EMPTY_APPROVALS,
        briefing: cache.getBriefing(activeId),
        heartbeats: cache.getHeartbeats(activeId) ?? EMPTY_HEARTBEATS,
      });

      if (!gatewayClient.connected) return;
      const [approvalsRes, briefingRes, heartbeatsRes] = await Promise.all([
        gatewayClient.listApprovals().catch(() => null),
        gatewayClient.getBriefing(24).catch(() => null),
        gatewayClient.listHeartbeats().catch(() => null),
      ]);
      const nextApprovals = approvalsRes ?? get().approvalsInbox;
      const nextBriefing = briefingRes?.briefing ?? get().briefing;
      const nextHeartbeats = heartbeatsRes ?? get().heartbeats;
      if (approvalsRes) cache.saveApprovalsInbox(activeId, approvalsRes);
      if (briefingRes?.briefing) cache.saveBriefing(activeId, briefingRes.briefing);
      if (heartbeatsRes) cache.saveHeartbeats(activeId, heartbeatsRes);
      set({
        approvalsInbox: nextApprovals,
        briefing: nextBriefing,
        heartbeats: nextHeartbeats,
      });
    },

    decideApproval: async ({ targetKind, targetId, decision, note }) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Approvals require a live connection to desktop and are never queued offline.',
        );
      }
      try {
        await gatewayClient.decideApproval({ targetKind, targetId, decision, note });
        await get().refreshActiveComputer();
      } catch (err) {
        if (isTransientNetworkError(err)) {
          void get().connectActiveComputer();
          throw new GatewayClientError(
            'uncertain_approval',
            'Connection dropped while confirming this action. Reconnecting to verify desktop status before trying again — never double-approved.',
          );
        }
        throw err;
      }
    },

    acknowledgeBriefing: async (runIds) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError('not_connected', 'Reconnect to desktop to mark briefing read.');
      }
      await gatewayClient.acknowledgeBriefing(runIds);
      await get().loadInboxData();
    },

    acknowledgeHeartbeat: async (runId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError('not_connected', 'Reconnect to desktop to acknowledge alert.');
      }
      await gatewayClient.acknowledgeHeartbeat(runId);
      await get().refreshActiveComputer();
    },

    // ---- Bucket M.05: Hire / Create Bots, Bot Management, Connected Apps (#4) & M Muse Spaces ----

    loadRolesAndOptions: async () => {
      const activeId = get().activeHostDeviceId;
      const cache = getOfflineCache();
      const cached = activeId ? cache.getRolesAndOptions(activeId) : null;
      if (cached) {
        set({
          roles: cached.roles,
          providerAccounts: cached.accounts,
          computerOptions: cached.computers,
        });
      }
      if (!activeId || !gatewayClient.connected) {
        return cached ?? { roles: [], accounts: [], computers: [] };
      }
      const res = await gatewayClient.listRoles();
      cache.saveRolesAndOptions(activeId, res);
      set({
        roles: res.roles,
        providerAccounts: res.accounts,
        computerOptions: res.computers,
      });
      return res;
    },

    createCustomRole: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Creating a custom role requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.createRole(params);
      await get().loadRolesAndOptions();
      return res.role;
    },

    hireMinion: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Hiring a bot requires a live desktop connection and is never queued offline.',
        );
      }
      const res = await gatewayClient.createMinion(params);
      await get().refreshActiveComputer();
      return res.minion;
    },

    loadMinionProfile: async (minionId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Connect to desktop to load full bot instructions, memory, and app permissions.',
        );
      }
      const profile = await gatewayClient.getMinionProfile(minionId);
      const activeId = get().activeHostDeviceId;
      if (activeId) {
        const cache = getOfflineCache();
        cache.saveRolesAndOptions(activeId, {
          roles: profile.roles,
          accounts: profile.accounts,
          computers: profile.computers,
        });
        set({
          roles: profile.roles,
          providerAccounts: profile.accounts,
          computerOptions: profile.computers,
          connectedApps: profile.apps,
        });
      }
      return profile;
    },

    updateMinionProfile: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Editing a bot profile requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.updateMinion(params);
      await get().refreshActiveComputer();
      return res.minion;
    },

    saveMinionInstructions: async (minionId, content) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Saving bot instructions requires a live desktop connection.',
        );
      }
      await gatewayClient.setMinionInstructions(minionId, content);
    },

    saveMinionMemory: async (minionId, content) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Saving bot memory requires a live desktop connection.',
        );
      }
      await gatewayClient.setMinionMemory(minionId, content);
    },

    loadConnectedApps: async () => {
      const activeId = get().activeHostDeviceId;
      const cache = getOfflineCache();
      const cached = activeId ? cache.getConnectedApps(activeId) : null;
      if (cached) {
        set({
          connectedApps: cached.apps,
          appPermissions: cached.permissions,
        });
      }
      if (!activeId || !gatewayClient.connected) {
        return cached ?? { apps: [], permissions: [] };
      }
      const res = await gatewayClient.listConnectedApps();
      cache.saveConnectedApps(activeId, res);
      set({
        connectedApps: res.apps,
        appPermissions: res.permissions,
      });
      return res;
    },

    setAppPermission: async (minionId, appId, accessMode) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Changing Connected App permissions requires a live desktop connection.',
        );
      }
      await gatewayClient.setAppPermission(minionId, appId, accessMode);
      await get().loadConnectedApps();
    },

    loadMuseSpaces: async () => {
      const activeId = get().activeHostDeviceId;
      const cache = getOfflineCache();
      const cached = activeId ? cache.getMuseSpaces(activeId) : [];
      if (cached.length > 0) {
        set({ museSpaces: cached });
      }
      if (!activeId || !gatewayClient.connected) {
        return cached;
      }
      const res = await gatewayClient.listMuseSpaces();
      cache.saveMuseSpaces(activeId, res.spaces);
      set({ museSpaces: res.spaces });
      return res.spaces;
    },

    createMuseSpace: async (prompt) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Creating an M Muse Space requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.createMuseSpace(prompt);
      const activeId = get().activeHostDeviceId;
      const list = await gatewayClient.listMuseSpaces();
      if (activeId) {
        getOfflineCache().saveMuseSpaces(activeId, list.spaces);
      }
      set({ museSpaces: list.spaces });
      void get().refreshActiveComputer();
      return res.space;
    },

    toggleMuseChecklist: async (widgetId, itemId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Toggling a Space checklist item requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.toggleMuseChecklist(widgetId, itemId);
      const activeId = get().activeHostDeviceId;
      const updated = get().museSpaces.map((sp) => (sp.id === res.space.id ? res.space : sp));
      const finalSpaces = updated.some((sp) => sp.id === res.space.id)
        ? updated
        : [res.space, ...updated];
      if (activeId) {
        getOfflineCache().saveMuseSpaces(activeId, finalSpaces);
      }
      set({ museSpaces: finalSpaces });
      return res.space;
    },

    toggleMuseSpacePin: async (spaceId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Pinning or unpinning a Space requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.toggleMuseSpacePin(spaceId);
      const activeId = get().activeHostDeviceId;
      const list = await gatewayClient.listMuseSpaces();
      if (activeId) {
        getOfflineCache().saveMuseSpaces(activeId, list.spaces);
      }
      set({ museSpaces: list.spaces });
      return res.space;
    },

    deleteMuseSpace: async (spaceId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Deleting a Space requires a live desktop connection.',
        );
      }
      await gatewayClient.deleteMuseSpace(spaceId);
      const activeId = get().activeHostDeviceId;
      const list = await gatewayClient.listMuseSpaces();
      if (activeId) {
        getOfflineCache().saveMuseSpaces(activeId, list.spaces);
      }
      set({ museSpaces: list.spaces });
      void get().refreshActiveComputer();
    },

    // ---- Bucket M.06: Usage Dashboard & Mobile CRM (#1) ----

    loadUsageDashboard: async (range = '7d', groupBy = 'bot') => {
      const activeId = get().activeHostDeviceId;
      const cache = getOfflineCache();
      const cached = activeId ? cache.getUsageDashboard(activeId) : null;
      if (cached && !get().usageDashboard) {
        set({ usageDashboard: cached });
      }
      if (!activeId || !gatewayClient.connected) {
        return cached;
      }
      const res = await gatewayClient.getUsageDashboard(range, groupBy);
      cache.saveUsageDashboard(activeId, res);
      set({ usageDashboard: res });
      return res;
    },

    acknowledgeUsageAlert: async (alertId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Dismissing a budget warning requires a live desktop connection.',
        );
      }
      await gatewayClient.acknowledgeUsageAlert(alertId);
      const cur = get().usageDashboard;
      await get().loadUsageDashboard(cur?.range ?? '7d', cur?.groupBy ?? 'bot');
    },

    loadCrmOverview: async () => {
      const activeId = get().activeHostDeviceId;
      const cache = getOfflineCache();
      const cached = activeId ? cache.getCrmOverview(activeId) : null;
      if (cached && !get().crmOverview) {
        set({ crmOverview: cached });
      }
      if (!activeId || !gatewayClient.connected) {
        return cached;
      }
      const res = await gatewayClient.getCrmOverview();
      cache.saveCrmOverview(activeId, res);
      set({ crmOverview: res });
      return res;
    },

    loadCrmDealDetail: async (dealId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Connect to desktop to load full CRM deal history and follow-ups.',
        );
      }
      return gatewayClient.getCrmDealDetail(dealId);
    },

    loadCrmContactDetail: async (contactId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Connect to desktop to load full CRM contact timeline.',
        );
      }
      return gatewayClient.getCrmContactDetail(contactId);
    },

    saveCrmDeal: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Saving a CRM deal requires a live desktop connection and is never queued offline.',
        );
      }
      const res = await gatewayClient.saveCrmDeal(params);
      await get().loadCrmOverview();
      return res.deal;
    },

    moveCrmDealStage: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Moving a deal stage requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.moveCrmDealStage(params);
      await get().loadCrmOverview();
      return res.deal;
    },

    addCrmNote: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Adding a CRM note requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.addCrmNote(params);
      await get().loadCrmOverview();
      return res.activity;
    },

    reviseCrmFollowup: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Revising a customer follow-up draft requires a live desktop connection.',
        );
      }
      const detail = await gatewayClient.reviseCrmFollowup(params);
      await get().loadCrmOverview();
      return detail;
    },

    decideCrmFollowup: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Follow-up approvals require a live desktop connection and are never queued offline.',
        );
      }
      try {
        const detail = await gatewayClient.decideCrmFollowup(params);
        await get().loadCrmOverview();
        return detail;
      } catch (err) {
        if (isTransientNetworkError(err)) {
          void get().connectActiveComputer();
          throw new GatewayClientError(
            'uncertain_approval',
            'Connection dropped while sending this follow-up approval. Reconnecting to check desktop delivery status — never double-sent.',
          );
        }
        throw err;
      }
    },

    stopCrmFollowup: async (followupId, reason) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Stopping a follow-up requires a live desktop connection.',
        );
      }
      const detail = await gatewayClient.stopCrmFollowup(followupId, reason);
      await get().loadCrmOverview();
      return detail;
    },

    // ---- Bucket M.08: Share-to-M-Bots (#8) & Remote Browser Live View (#11) ----

    setPendingShare: (payload) => {
      set({ pendingShare: payload });
    },

    loadBrowserStatus: async (minionId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Connect to desktop to inspect this bot’s Remote Browser.',
        );
      }
      const { status } = await gatewayClient.getBrowserStatus(minionId);
      set((s) => ({
        browserStatusByMinion: { ...s.browserStatusByMinion, [minionId]: status },
      }));
      return status;
    },

    openRemoteBrowser: async (minionId, startUrl) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Remote Browser Live View requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.openRemoteBrowser({ minionId, startUrl });
      set((s) => ({
        browserStatusByMinion: { ...s.browserStatusByMinion, [minionId]: res.status },
        browserFrameByMinion: res.frame
          ? { ...s.browserFrameByMinion, [minionId]: res.frame }
          : s.browserFrameByMinion,
      }));
      return res;
    },

    setBrowserControl: async (minionId, action) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Taking or releasing Remote Browser control requires a live desktop connection.',
        );
      }
      const res = await gatewayClient.setBrowserControl(minionId, action);
      set((s) => ({
        browserStatusByMinion: { ...s.browserStatusByMinion, [minionId]: res.status },
        browserFrameByMinion: res.frame
          ? { ...s.browserFrameByMinion, [minionId]: res.frame }
          : s.browserFrameByMinion,
      }));
      return res;
    },

    sendBrowserInput: async (params) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Remote Browser controls require a live desktop connection.',
        );
      }
      const res = await gatewayClient.sendBrowserInput(params);
      set((s) => ({
        browserStatusByMinion: { ...s.browserStatusByMinion, [params.minionId]: res.status },
        browserFrameByMinion: res.frame
          ? { ...s.browserFrameByMinion, [params.minionId]: res.frame }
          : s.browserFrameByMinion,
      }));
      return res;
    },

    stopBrowserStream: async (minionId) => {
      if (!gatewayClient.connected) return;
      try {
        const { status } = await gatewayClient.stopBrowserStream(minionId);
        set((s) => ({
          browserStatusByMinion: { ...s.browserStatusByMinion, [minionId]: status },
        }));
      } catch {
        // Ignore teardown network error
      }
    },

    closeRemoteBrowser: async (minionId) => {
      if (!gatewayClient.connected || get().connectionState !== 'online') {
        throw new GatewayClientError(
          'not_connected',
          'Closing the Remote Browser requires a live desktop connection.',
        );
      }
      const { status } = await gatewayClient.closeRemoteBrowser(minionId);
      set((s) => {
        const nextFrames = { ...s.browserFrameByMinion };
        delete nextFrames[minionId];
        return {
          browserStatusByMinion: { ...s.browserStatusByMinion, [minionId]: status },
          browserFrameByMinion: nextFrames,
        };
      });
      return status;
    },
  };
});
