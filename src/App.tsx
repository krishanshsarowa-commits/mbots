import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { EmptyState } from './components/EmptyState';
import { Sidebar } from './components/Sidebar';
import type { ReviewInChatResult } from './components/MorningBriefingView';
import type { CrmInitialTarget } from './components/CrmView';
import type { MuseJumpTarget } from './components/MuseWorkspace';
import type { OriginatingChatResult } from './components/LibraryPreviewPane';
import type { LibraryItem } from './lib/libraryApi';
import { formatApiError, listThreads, type ActionApproval, type Channel } from './lib/api';
import { markAppReadyComplete, markAppReadyPending } from './lib/appReady';
import {
  getBrowserSettingSync,
  getSetting,
  isTauriEnvironment,
  reportReady,
  setSetting,
  showMainWindow,
} from './lib/tauri';
import {
  ensureActionApprovalSubscription,
  teardownActionApprovalSubscription,
  useAppsStore,
} from './stores/appsStore';
import {
  ensureChannelEventSubscription,
  teardownChannelEventSubscription,
  useChannelsStore,
} from './stores/channelsStore';
import {
  ensureChatEventSubscription,
  teardownChatEventSubscription,
  useChatStore,
} from './stores/chatStore';
import { useMinionsStore } from './stores/minionsStore';
import { useBotActivityStore } from './stores/botActivityStore';
import { useComputersStore } from './stores/computersStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';
import { useThemeStore } from './stores/themeStore';
import { useToastStore } from './stores/toastStore';
import { ToastViewport } from './ui';

const HireMinionModal = lazy(() =>
  import('./components/HireMinionModal').then((m) => ({ default: m.HireMinionModal })),
);
const MinionProfile = lazy(() =>
  import('./components/MinionProfile').then((m) => ({ default: m.MinionProfile })),
);
const ProvidersModal = lazy(() =>
  import('./components/ProvidersModal').then((m) => ({ default: m.ProvidersModal })),
);
const ProvidersView = lazy(() =>
  import('./components/ProvidersView').then((m) => ({ default: m.ProvidersView })),
);
const RolesModal = lazy(() =>
  import('./components/RolesModal').then((m) => ({ default: m.RolesModal })),
);
const TeamArchitectModal = lazy(() =>
  import('./components/TeamArchitectModal').then((m) => ({ default: m.TeamArchitectModal })),
);
const OrgChartModal = lazy(() =>
  import('./components/OrgChartModal').then((m) => ({ default: m.OrgChartModal })),
);
const ChannelModal = lazy(() =>
  import('./components/ChannelModal').then((m) => ({ default: m.ChannelModal })),
);
const ChannelWorkspace = lazy(() =>
  import('./components/ChannelWorkspace').then((m) => ({ default: m.ChannelWorkspace })),
);
const ConnectedAppsModal = lazy(() =>
  import('./components/ConnectedAppsModal').then((m) => ({ default: m.ConnectedAppsModal })),
);
const ConnectedAppsView = lazy(() =>
  import('./components/ConnectedAppsView').then((m) => ({ default: m.ConnectedAppsView })),
);
const MorningBriefingView = lazy(() =>
  import('./components/MorningBriefingView').then((m) => ({ default: m.MorningBriefingView })),
);
const AutomationsView = lazy(() =>
  import('./components/AutomationsView').then((m) => ({ default: m.AutomationsView })),
);
const CalendarView = lazy(() =>
  import('./components/CalendarView').then((m) => ({ default: m.CalendarView })),
);
const CrmView = lazy(() =>
  import('./components/CrmView').then((m) => ({ default: m.CrmView })),
);
const LibraryView = lazy(() =>
  import('./components/LibraryView').then((m) => ({ default: m.LibraryView })),
);
const UsageView = lazy(() =>
  import('./components/UsageView').then((m) => ({ default: m.UsageView })),
);
const ComputersView = lazy(() =>
  import('./components/ComputersView').then((m) => ({ default: m.ComputersView })),
);
const PhoneAccessView = lazy(() =>
  import('./components/PhoneAccessView').then((m) => ({ default: m.PhoneAccessView })),
);
const RemoteWorkspaceView = lazy(() =>
  import('./components/RemoteWorkspaceView').then((m) => ({ default: m.RemoteWorkspaceView })),
);
const MuseWorkspace = lazy(() =>
  import('./components/MuseWorkspace').then((m) => ({ default: m.MuseWorkspace })),
);

let ready: Promise<void> | undefined;

async function resolveThreadOwner(
  threadId: string,
  hintMinionId: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  const activeMinions = useMinionsStore.getState().minions;
  const activeSet = new Set(activeMinions.map((m) => m.id));
  const cachedByMinion = useChatStore.getState().threadsByMinionId;

  // 1. Check already-cached threads for active minions first.
  for (const [mid, list] of Object.entries(cachedByMinion)) {
    if (activeSet.has(mid) && list.some((t) => t.id === threadId)) {
      return mid;
    }
  }

  // 2. Build search order: hinted minion, its manager chain (delegations), then remaining active minions.
  const searchOrder: string[] = [];
  const queued = new Set<string>();
  const enqueue = (id: string | null | undefined) => {
    if (id && activeSet.has(id) && !queued.has(id)) {
      queued.add(id);
      searchOrder.push(id);
    }
  };

  let cursorId = hintMinionId;
  while (cursorId) {
    enqueue(cursorId);
    const mgr = activeMinions.find((m) => m.id === cursorId)?.managerId ?? null;
    if (!mgr || queued.has(mgr)) break;
    cursorId = mgr;
  }
  for (const m of activeMinions) {
    enqueue(m.id);
  }

  for (const mid of searchOrder) {
    if (signal?.aborted) return null;
    try {
      const threads = await listThreads(mid);
      if (signal?.aborted) return null;
      if (threads.some((t) => t.id === threadId)) {
        useChatStore.setState((state) => ({
          threadsByMinionId: { ...state.threadsByMinionId, [mid]: threads },
        }));
        return mid;
      }
    } catch {
      // Ignore individual lookup failures; continue checking active minions.
    }
  }

  return null;
}

export function App() {
  const hydrateTheme = useThemeStore((state) => state.hydrateTheme);
  const syncSystemTheme = useThemeStore((state) => state.syncSystemTheme);
  const syncSystemMotion = useThemeStore((state) => state.syncSystemMotion);
  const loadRoles = useRolesStore((state) => state.loadRoles);
  const roles = useRolesStore((state) => state.roles);
  const loadMinions = useMinionsStore((state) => state.loadMinions);
  const minions = useMinionsStore((state) => state.minions);
  const selectedMinionId = useMinionsStore((state) => state.selectedMinionId);
  const selectMinion = useMinionsStore((state) => state.selectMinion);
  const loadChannels = useChannelsStore((state) => state.loadChannels);
  const channels = useChannelsStore((state) => state.channels);
  const selectedChannelId = useChannelsStore((state) => state.selectedChannelId);
  const selectChannel = useChannelsStore((state) => state.selectChannel);
  const loadApps = useAppsStore((state) => state.loadApps);
  const appsLoaded = useAppsStore((state) => state.loaded);
  const [browserReady, setBrowserReady] = useState(false);
  const hydrateProviders = useProvidersStore((state) => state.hydrateProviders);
  const providers = useProvidersStore((state) => state.providers);
  const accounts = useProvidersStore((state) => state.accounts);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const defaultProviderId = useProvidersStore((state) => state.defaultProviderId);
  const defaultAccountId = useProvidersStore((state) => state.defaultAccountId);
  const defaultModels = useProvidersStore((state) => state.defaultModels);
  const showToast = useToastStore((state) => state.showToast);

  const [listCollapsed, setListCollapsed] = useState(false);
  const [uiMode, setUiModeState] = useState<'full' | 'muse'>(() =>
    !isTauriEnvironment() && getBrowserSettingSync('ui_mode') === 'muse' ? 'muse' : 'full',
  );
  const [hireModalOpen, setHireModalOpen] = useState(false);
  const [architectModalOpen, setArchitectModalOpen] = useState(false);
  const [orgChartModalOpen, setOrgChartModalOpen] = useState(false);
  const [appsModalOpen, setAppsModalOpen] = useState(false);
  const [appsModalInitialAppId, setAppsModalInitialAppId] = useState<string | null>(null);
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [rolesModalOpen, setRolesModalOpen] = useState(false);
  const [providersModalOpen, setProvidersModalOpen] = useState(false);
  const [providersModalInitialAccountId, setProvidersModalInitialAccountId] = useState<string | null>(null);
  const remoteWorkspaceActive = useComputersStore((state) => state.remoteWorkspaceActive);
  const remoteSnapshot = useComputersStore((state) => state.remoteSnapshot);
  const [workspaceView, setWorkspaceView] = useState<
    | 'briefing'
    | 'calendar'
    | 'automations'
    | 'crm'
    | 'library'
    | 'apps'
    | 'providers'
    | 'computers'
    | 'phone'
    | 'usage'
    | null
  >(null);
  const [libraryTargetItemId, setLibraryTargetItemId] = useState<string | null>(null);
  const [crmTarget, setCrmTarget] = useState<CrmInitialTarget | null>(null);
  const calendarReturnView = useRef<
    'briefing' | 'automations' | 'crm' | 'library' | 'apps' | 'providers' | 'computers' | 'phone' | 'usage' | null
  >(null);
  const calendarReturnFocusRef = useRef<HTMLElement | null>(null);
  const crmReturnView = useRef<
    'briefing' | 'calendar' | 'automations' | 'library' | 'apps' | 'providers' | 'computers' | 'phone' | 'usage' | null
  >(null);
  const crmReturnFocusRef = useRef<HTMLElement | null>(null);
  const libraryReturnView = useRef<
    'briefing' | 'calendar' | 'automations' | 'crm' | 'apps' | 'providers' | 'computers' | 'phone' | 'usage' | null
  >(null);
  const libraryReturnFocusRef = useRef<HTMLElement | null>(null);
  const appsReturnView = useRef<
    'briefing' | 'calendar' | 'automations' | 'crm' | 'library' | 'providers' | 'computers' | 'phone' | 'usage' | null
  >(null);
  const appsReturnFocusRef = useRef<HTMLElement | null>(null);
  const providersReturnView = useRef<
    'briefing' | 'calendar' | 'automations' | 'crm' | 'library' | 'apps' | 'computers' | 'phone' | 'usage' | null
  >(null);
  const providersReturnFocusRef = useRef<HTMLElement | null>(null);
  const computersReturnView = useRef<
    'briefing' | 'calendar' | 'automations' | 'crm' | 'library' | 'apps' | 'providers' | 'phone' | 'usage' | null
  >(null);
  const computersReturnFocusRef = useRef<HTMLElement | null>(null);
  const phoneReturnView = useRef<
    'briefing' | 'calendar' | 'automations' | 'crm' | 'library' | 'apps' | 'providers' | 'computers' | 'usage' | null
  >(null);
  const phoneReturnFocusRef = useRef<HTMLElement | null>(null);
  const usageReturnView = useRef<
    'briefing' | 'calendar' | 'automations' | 'crm' | 'library' | 'apps' | 'providers' | 'computers' | 'phone' | null
  >(null);
  const usageReturnFocusRef = useRef<HTMLElement | null>(null);
  const usageReturnFromBriefingLinkRef = useRef(false);
  const [usageFocusSection, setUsageFocusSection] = useState<'budgets' | null>(null);
  const [briefingRestoreUsageFocus, setBriefingRestoreUsageFocus] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<'instructions' | 'apps' | 'browser' | 'automations'>('instructions');
  const closeProfile = useCallback(() => {
    setProfileId(null);
    setProfileTab('instructions');
  }, []);
  const openCalendarWorkspace = useCallback(() => {
    if (workspaceView === 'calendar') return;
    calendarReturnView.current = workspaceView;
    calendarReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeProfile();
    setWorkspaceView('calendar');
  }, [closeProfile, workspaceView]);
  const closeCalendarWorkspace = useCallback(() => {
    setWorkspaceView(calendarReturnView.current);
    requestAnimationFrame(() => {
      const target = calendarReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const openCrmWorkspace = useCallback(() => {
    if (workspaceView === 'crm') return;
    crmReturnView.current = workspaceView;
    crmReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeProfile();
    setWorkspaceView('crm');
  }, [closeProfile, workspaceView]);
  const openCrmFollowup = useCallback(
    (followupId: string) => {
      setCrmTarget({ tab: 'followups', followupId });
      if (workspaceView !== 'crm') {
        crmReturnView.current = workspaceView;
        crmReturnFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        closeProfile();
        setWorkspaceView('crm');
      }
    },
    [closeProfile, workspaceView],
  );
  const openCrmDeal = useCallback(
    (dealId: string) => {
      setCrmTarget({ tab: 'deals', dealId });
      if (workspaceView !== 'crm') {
        crmReturnView.current = workspaceView;
        crmReturnFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        closeProfile();
        setWorkspaceView('crm');
      }
    },
    [closeProfile, workspaceView],
  );
  const closeCrmWorkspace = useCallback(() => {
    setWorkspaceView(crmReturnView.current);
    requestAnimationFrame(() => {
      const target = crmReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const openChannelById = useCallback(
    (channelId: string) => {
      const exists = useChannelsStore.getState().channels.some((c) => c.id === channelId);
      if (!exists) {
        showToast('This channel is no longer available.');
        return;
      }
      setWorkspaceView(null);
      selectChannel(channelId);
      closeProfile();
    },
    [closeProfile, selectChannel, showToast],
  );
  const openLibraryWorkspace = useCallback(() => {
    if (workspaceView === 'library') return;
    libraryReturnView.current = workspaceView;
    libraryReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeProfile();
    setWorkspaceView('library');
  }, [closeProfile, workspaceView]);
  const openLibraryItem = useCallback(
    (itemId: string) => {
      setLibraryTargetItemId(itemId);
      if (workspaceView !== 'library') {
        libraryReturnView.current = workspaceView;
        libraryReturnFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        closeProfile();
        setWorkspaceView('library');
      }
    },
    [closeProfile, workspaceView],
  );
  const closeLibraryWorkspace = useCallback(() => {
    setWorkspaceView(libraryReturnView.current);
    requestAnimationFrame(() => {
      const target = libraryReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const openAppsWorkspace = useCallback(() => {
    if (workspaceView === 'apps') return;
    appsReturnView.current = workspaceView;
    appsReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setWorkspaceView('apps');
  }, [workspaceView]);
  const openComputersWorkspace = useCallback(() => {
    if (workspaceView === 'computers') return;
    computersReturnView.current = workspaceView;
    computersReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeProfile();
    setWorkspaceView('computers');
  }, [closeProfile, workspaceView]);
  const closeComputersWorkspace = useCallback(() => {
    setWorkspaceView(computersReturnView.current);
    requestAnimationFrame(() => {
      const target = computersReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const openPhoneWorkspace = useCallback(() => {
    if (workspaceView === 'phone') return;
    phoneReturnView.current = workspaceView;
    phoneReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeProfile();
    setWorkspaceView('phone');
  }, [closeProfile, workspaceView]);
  const closePhoneWorkspace = useCallback(() => {
    setWorkspaceView(phoneReturnView.current);
    requestAnimationFrame(() => {
      const target = phoneReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const closeAppsWorkspace = useCallback(() => {
    setWorkspaceView(appsReturnView.current);
    requestAnimationFrame(() => {
      const target = appsReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const openProvidersWorkspace = useCallback(() => {
    if (workspaceView === 'providers') return;
    providersReturnView.current = workspaceView;
    providersReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setWorkspaceView('providers');
  }, [workspaceView]);
  const closeProvidersWorkspace = useCallback(() => {
    setWorkspaceView(providersReturnView.current);
    requestAnimationFrame(() => {
      const target = providersReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const openUsageWorkspace = useCallback(() => {
    if (workspaceView === 'usage') return;
    usageReturnView.current = workspaceView;
    usageReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    usageReturnFromBriefingLinkRef.current = false;
    setUsageFocusSection(null);
    setWorkspaceView('usage');
  }, [workspaceView]);
  const openUsageFromBriefing = useCallback(() => {
    usageReturnView.current = 'briefing';
    usageReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    usageReturnFromBriefingLinkRef.current = true;
    setUsageFocusSection('budgets');
    setWorkspaceView('usage');
  }, []);
  const closeUsageWorkspace = useCallback(() => {
    const returnTo = usageReturnView.current;
    const fromBriefingLink = usageReturnFromBriefingLinkRef.current;
    usageReturnFromBriefingLinkRef.current = false;
    setUsageFocusSection(null);
    setWorkspaceView(returnTo);
    if (returnTo === 'briefing' && fromBriefingLink) {
      setBriefingRestoreUsageFocus(true);
      return;
    }
    requestAnimationFrame(() => {
      const target = usageReturnFocusRef.current;
      if (target && document.contains(target)) {
        target.focus();
      }
    });
  }, []);
  const openContextualProvidersModal = useCallback((accountId?: string | null) => {
    setProvidersModalInitialAccountId(accountId ?? null);
    setProvidersModalOpen(true);
  }, []);
  const closeContextualProvidersModal = useCallback(() => {
    setProvidersModalOpen(false);
    setProvidersModalInitialAccountId(null);
  }, []);
  const openContextualAppsModal = useCallback((appId?: string | null) => {
    setAppsModalInitialAppId(appId ?? null);
    setAppsModalOpen(true);
  }, []);
  const closeContextualAppsModal = useCallback(() => {
    setAppsModalOpen(false);
    setAppsModalInitialAppId(null);
  }, []);
  const handleSelectConversation = useCallback(() => {
    setWorkspaceView(null);
    closeProfile();
  }, [closeProfile]);

  const openMinionChat = useCallback(
    async (minionId: string, threadId?: string): Promise<ReviewInChatResult> => {
      const exists = useMinionsStore.getState().minions.some((m) => m.id === minionId);
      if (!exists) {
        const message = 'This conversation is no longer available.';
        showToast(message);
        return { ok: false, message };
      }

      if (threadId) {
        const ownerId = await resolveThreadOwner(threadId, minionId);
        if (!ownerId) {
          const message = 'Original conversation is no longer available.';
          showToast(message);
          return { ok: false, message };
        }
        try {
          await useChatStore.getState().selectThread(ownerId, threadId);
        } catch (err) {
          const message = formatApiError(err);
          showToast(message);
          return { ok: false, message };
        }
        setWorkspaceView(null);
        selectChannel(null);
        selectMinion(ownerId);
        closeProfile();
        return { ok: true };
      }

      setWorkspaceView(null);
      selectChannel(null);
      selectMinion(minionId);
      closeProfile();
      return { ok: true };
    },
    [closeProfile, selectChannel, selectMinion, showToast],
  );

  const openApprovalConversation = useCallback(
    async (approval: ActionApproval, signal: AbortSignal): Promise<ReviewInChatResult> => {
      if (approval.channelId) {
        let currentChannels = useChannelsStore.getState().channels;
        if (!useChannelsStore.getState().loaded) {
          try {
            currentChannels = await loadChannels();
          } catch {
            // Fall through to availability check below.
          }
        }
        const channelExists = currentChannels.some((c) => c.id === approval.channelId);
        if (signal.aborted || !channelExists) {
          return {
            ok: false,
            message: 'This channel is no longer available. Stayed in Briefing.',
          };
        }
        setWorkspaceView(null);
        selectChannel(approval.channelId);
        closeProfile();
        return { ok: true };
      }

      if (approval.threadId) {
        const ownerId = await resolveThreadOwner(approval.threadId, approval.minionId, signal);
        if (signal.aborted || !ownerId) {
          return {
            ok: false,
            message: 'Original conversation is no longer available. Stayed in Briefing.',
          };
        }
        try {
          await useChatStore.getState().selectThread(ownerId, approval.threadId, signal);
          if (signal.aborted) return { ok: true };
        } catch {
          return {
            ok: false,
            message: 'Original conversation could not be opened. Stayed in Briefing.',
          };
        }
        setWorkspaceView(null);
        selectChannel(null);
        selectMinion(ownerId);
        closeProfile();
        return { ok: true };
      }

      return {
        ok: false,
        message: 'This request is not linked to a conversation. Stayed in Briefing.',
      };
    },
    [closeProfile, loadChannels, selectChannel, selectMinion],
  );

  const openLibraryOriginatingChat = useCallback(
    async (item: LibraryItem): Promise<OriginatingChatResult> => {
      if (item.minionArchived) {
        return {
          ok: false,
          message: `${item.minionNameSnapshot ?? 'This bot'} was archived when it was let go. Its work stays safely preserved here in Library.`,
        };
      }
      if (item.channelId) {
        let currentChannels = useChannelsStore.getState().channels;
        if (!useChannelsStore.getState().loaded) {
          try {
            currentChannels = await loadChannels();
          } catch {
            // Fall through to availability check.
          }
        }
        if (!currentChannels.some((c) => c.id === item.channelId)) {
          return {
            ok: false,
            message: 'The originating channel is no longer available. Your file remains safe in Library.',
          };
        }
        setWorkspaceView(null);
        selectChannel(item.channelId);
        closeProfile();
        return { ok: true };
      }
      if (item.threadId) {
        const ownerId = await resolveThreadOwner(item.threadId, item.minionId);
        if (!ownerId) {
          return {
            ok: false,
            message: 'The originating chat thread is no longer available. Your file remains safe in Library.',
          };
        }
        try {
          await useChatStore.getState().selectThread(ownerId, item.threadId);
        } catch {
          return {
            ok: false,
            message: 'The originating chat could not be opened right now. Your file remains safe in Library.',
          };
        }
        setWorkspaceView(null);
        selectChannel(null);
        selectMinion(ownerId);
        closeProfile();
        return { ok: true };
      }
      if (item.minionId) {
        const res = await openMinionChat(item.minionId);
        return res.ok
          ? { ok: true }
          : {
              ok: false,
              message: 'This bot is no longer active. Your file remains safe in Library.',
            };
      }
      return {
        ok: false,
        message: 'This file was uploaded directly and is not linked to a chat conversation.',
      };
    },
    [closeProfile, loadChannels, openMinionChat, selectChannel, selectMinion],
  );

  useEffect(() => {
    void hydrateTheme();
    void getSetting('ui_mode')
      .then((val) => {
        if (val === 'muse') setUiModeState('muse');
      })
      .catch(() => {});
    void Promise.all([loadRoles(), loadMinions(), loadChannels()]).catch((err) => {
      showToast(formatApiError(err));
    });
    void ensureChatEventSubscription().catch((err) => showToast(formatApiError(err)));
    void ensureChannelEventSubscription().catch((err) => showToast(formatApiError(err)));
    void ensureActionApprovalSubscription().catch((err) => showToast(formatApiError(err)));

    let cleanupMedia: (() => void) | undefined;
    if (typeof window.matchMedia === 'function') {
      const colorMedia = window.matchMedia('(prefers-color-scheme: dark)');
      const motionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
      const handleThemeChange = () => syncSystemTheme();
      const handleMotionChange = () => syncSystemMotion();
      colorMedia.addEventListener('change', handleThemeChange);
      motionMedia.addEventListener('change', handleMotionChange);
      cleanupMedia = () => {
        colorMedia.removeEventListener('change', handleThemeChange);
        motionMedia.removeEventListener('change', handleMotionChange);
      };
    }

    return () => {
      cleanupMedia?.();
      teardownChatEventSubscription();
      teardownChannelEventSubscription();
      teardownActionApprovalSubscription();
    };
  }, [hydrateTheme, loadChannels, loadMinions, loadRoles, showToast, syncSystemMotion, syncSystemTheme]);

  useEffect(() => {
    let cancelled = false;
    let teardownAutomations: (() => void) | undefined;
    let teardownBrowser: (() => void) | undefined;
    // Share the first paint across Strict Mode remounts. Keep live events
    // subscribed above so a fast reply cannot slip through during hydration.
    if (!ready) {
      markAppReadyPending();
      ready = (async () => {
        await showMainWindow().catch((err) => console.error('Failed to show main window', err));
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        await reportReady().catch((err) => console.error('Failed to report ready', err));
        markAppReadyComplete();
      })();
    }
    void ready.then(() => {
      markAppReadyComplete();
      if (cancelled) return;
      void hydrateProviders();
      void loadApps().catch((err) => showToast(formatApiError(err)));
      void import('./stores/automationsStore')
        .then(async (store) => {
          if (cancelled) return;
          teardownAutomations = store.teardownAutomationEventSubscription;
          await store.ensureAutomationEventSubscription();
          if (!cancelled) await store.useAutomationsStore.getState().loadAutomationsData();
        })
        .catch((err) => {
          if (!cancelled) showToast(formatApiError(err));
        });
      void import('./stores/browserStore')
        .then(async (browser) => {
          if (cancelled) return;
          teardownBrowser = browser.teardownBrowserEventSubscription;
          setBrowserReady(true);
          await Promise.all([
            browser.ensureBrowserEventSubscription(),
            browser.useBrowserStore.getState().loadBrowserData(),
          ]);
        })
        .catch((err) => {
          if (!cancelled) showToast(formatApiError(err));
        });
    });
    return () => {
      cancelled = true;
      teardownBrowser?.();
      teardownAutomations?.();
    };
  }, [hydrateProviders, loadApps, showToast]);

  useEffect(() => {
    useBotActivityStore.getState().syncEnvironment({
      minions,
      providers,
      accounts,
      providersLoaded,
      defaultProviderId,
      defaultAccountId,
      defaultModels,
      appsLoaded,
    });
  }, [accounts, appsLoaded, defaultAccountId, defaultModels, defaultProviderId, minions, providers, providersLoaded]);

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? null,
    [channels, selectedChannelId],
  );

  const selectedMinion = useMemo(
    () => minions.find((m) => m.id === selectedMinionId) ?? null,
    [minions, selectedMinionId],
  );

  const selectedRole = useMemo(
    () => (selectedMinion ? roles.find((r) => r.id === selectedMinion.roleId) : undefined),
    [roles, selectedMinion],
  );

  const switchToMuse = useCallback(() => {
    closeProfile();
    setUiModeState('muse');
    void setSetting('ui_mode', 'muse');
  }, [closeProfile]);

  const switchToFull = useCallback(
    (target?: MuseJumpTarget) => {
      setUiModeState('full');
      void setSetting('ui_mode', 'full');
      if (!target) return;
      if (target.kind === 'crm') {
        if (target.dealId) openCrmDeal(target.dealId);
        else openCrmWorkspace();
      } else if (target.kind === 'library') {
        if (target.itemId) openLibraryItem(target.itemId);
        else openLibraryWorkspace();
      } else if (target.kind === 'automations') {
        closeProfile();
        setWorkspaceView('automations');
      } else if (target.kind === 'briefing') {
        closeProfile();
        setWorkspaceView('briefing');
      } else if (target.kind === 'apps') {
        if (target.appId) openContextualAppsModal(target.appId);
        else openAppsWorkspace();
      } else if (target.kind === 'phone') {
        openPhoneWorkspace();
      } else if (target.kind === 'team') {
        setWorkspaceView(null);
        if (target.minionId) {
          void openMinionChat(target.minionId);
        }
      }
    },
    [
      closeProfile,
      openAppsWorkspace,
      openContextualAppsModal,
      openCrmDeal,
      openCrmWorkspace,
      openLibraryItem,
      openLibraryWorkspace,
      openMinionChat,
      openPhoneWorkspace,
    ],
  );

  if (uiMode === 'muse') {
    return (
      <div className="flex h-full w-full overflow-hidden bg-canvas text-fg-primary">
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <MuseWorkspace
            onSwitchToFull={switchToFull}
            onManageApprovalPermissions={(approval) => {
              setUiModeState('full');
              void setSetting('ui_mode', 'full');
              openContextualAppsModal(approval.appId);
            }}
          />
        </Suspense>
        <ToastViewport />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-canvas text-fg-primary">
      <Sidebar
        activeWorkspace={workspaceView}
        remoteWorkspaceActive={workspaceView === null && remoteWorkspaceActive && Boolean(remoteSnapshot)}
        listCollapsed={listCollapsed}
        onToggleListCollapsed={() => setListCollapsed((prev) => !prev)}
        onOpenMuse={switchToMuse}
        onOpenTeam={() => setWorkspaceView(null)}
        onOpenBriefing={() => {
          closeProfile();
          setWorkspaceView('briefing');
        }}
        onOpenCalendar={openCalendarWorkspace}
        onOpenAutomations={() => {
          closeProfile();
          setWorkspaceView('automations');
        }}
        onOpenCrm={openCrmWorkspace}
        onOpenLibrary={openLibraryWorkspace}
        onOpenUsage={openUsageWorkspace}
        onOpenHire={() => setHireModalOpen(true)}
        onOpenArchitect={() => setArchitectModalOpen(true)}
        onOpenOrgChart={() => setOrgChartModalOpen(true)}
        onOpenApps={openAppsWorkspace}
        onOpenAppsModal={() => openContextualAppsModal(null)}
        onOpenNewChannel={() => {
          setEditingChannel(null);
          setChannelModalOpen(true);
        }}
        onOpenRoles={() => setRolesModalOpen(true)}
        onOpenProviders={openProvidersWorkspace}
        onOpenComputers={openComputersWorkspace}
        onOpenPhoneAccess={openPhoneWorkspace}
        onSelectMinion={handleSelectConversation}
        onSelectChannel={handleSelectConversation}
      />

      {workspaceView === 'briefing' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <MorningBriefingView
            onOpenAutomations={() => setWorkspaceView('automations')}
            onOpenCalendar={openCalendarWorkspace}
            onOpenCrmFollowup={openCrmFollowup}
            onOpenUsage={openUsageFromBriefing}
            restoreUsageFocus={briefingRestoreUsageFocus}
            onUsageFocusRestored={() => setBriefingRestoreUsageFocus(false)}
            onOpenMinionChat={openMinionChat}
            onOpenLibraryItem={openLibraryItem}
            onReviewApprovalInChat={openApprovalConversation}
            onManageApprovalPermissions={(approval) => openContextualAppsModal(approval.appId)}
          />
        </Suspense>
      ) : workspaceView === 'calendar' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <CalendarView
            onClose={closeCalendarWorkspace}
            onOpenAutomations={() => {
              closeProfile();
              setWorkspaceView('automations');
            }}
            onOpenBriefing={() => {
              closeProfile();
              setWorkspaceView('briefing');
            }}
            onOpenMinionChat={(id, threadId) => void openMinionChat(id, threadId)}
            onOpenLibraryItem={openLibraryItem}
            onOpenCrmFollowup={openCrmFollowup}
            onOpenCrmDeal={openCrmDeal}
            onOpenHire={() => setHireModalOpen(true)}
          />
        </Suspense>
      ) : workspaceView === 'automations' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <AutomationsView
            onOpenBriefing={() => setWorkspaceView('briefing')}
            onOpenCalendar={openCalendarWorkspace}
            onOpenMinionChat={(id) => void openMinionChat(id)}
            onOpenHire={() => setHireModalOpen(true)}
          />
        </Suspense>
      ) : workspaceView === 'crm' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <CrmView
            onClose={closeCrmWorkspace}
            onOpenLibraryItem={openLibraryItem}
            onOpenMinionChat={(id, threadId) => void openMinionChat(id, threadId)}
            onOpenChannel={openChannelById}
            onOpenApps={openAppsWorkspace}
            onOpenCalendar={openCalendarWorkspace}
            initialTarget={crmTarget}
            onConsumedInitialTarget={() => setCrmTarget(null)}
          />
        </Suspense>
      ) : workspaceView === 'library' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <LibraryView
            onClose={closeLibraryWorkspace}
            onOpenOriginatingChat={openLibraryOriginatingChat}
            initialItemId={libraryTargetItemId}
            onConsumedInitialItem={() => setLibraryTargetItemId(null)}
          />
        </Suspense>
      ) : workspaceView === 'apps' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <ConnectedAppsView onClose={closeAppsWorkspace} />
        </Suspense>
      ) : workspaceView === 'providers' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <ProvidersView
            onClose={closeProvidersWorkspace}
            onOpenUsage={openUsageWorkspace}
          />
        </Suspense>
      ) : workspaceView === 'computers' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <ComputersView
            onClose={closeComputersWorkspace}
            onOpenSharedWorkspace={() => setWorkspaceView(null)}
            onOpenMinionChat={(id) => {
              setWorkspaceView(null);
              void openMinionChat(id);
            }}
          />
        </Suspense>
      ) : workspaceView === 'phone' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <PhoneAccessView
            onClose={closePhoneWorkspace}
            onOpenComputers={openComputersWorkspace}
          />
        </Suspense>
      ) : workspaceView === 'usage' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <UsageView
            onClose={closeUsageWorkspace}
            onOpenProviders={openProvidersWorkspace}
            focusSection={usageFocusSection}
            onHandledFocusSection={() => setUsageFocusSection(null)}
          />
        </Suspense>
      ) : remoteWorkspaceActive && remoteSnapshot ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <RemoteWorkspaceView
            onOpenComputers={openComputersWorkspace}
            onReturnToLocal={() => setWorkspaceView(null)}
          />
        </Suspense>
      ) : selectedChannel ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <ChannelWorkspace
            key={selectedChannel.id}
            channel={selectedChannel}
            onEditChannel={(ch) => {
              setEditingChannel(ch);
              setChannelModalOpen(true);
            }}
            onOpenProviders={(accountId) => openContextualProvidersModal(accountId)}
            onOpenLibraryItem={openLibraryItem}
            onManageApprovalPermissions={(approval) => openContextualAppsModal(approval.appId)}
          />
        </Suspense>
      ) : selectedMinion ? (
        profileId === selectedMinion.id ? (
          <Suspense fallback={<div className="flex-1 bg-canvas" />}>
            <MinionProfile
              key={`${selectedMinion.id}:${profileTab}`}
              minion={selectedMinion}
              role={selectedRole}
              initialTab={profileTab}
              onBackToChat={closeProfile}
              onOpenProviders={(accountId) => openContextualProvidersModal(accountId)}
              onOpenApps={() => openContextualAppsModal(null)}
              onOpenAutomations={() => {
                closeProfile();
                setWorkspaceView('automations');
              }}
              onAskInChat={(prompt) => {
                const state = useChatStore.getState();
                const threadId =
                  state.activeThreadIdByMinionId[selectedMinion.id] ??
                  state.threadsByMinionId[selectedMinion.id]?.[0]?.id;
                if (threadId) {
                  state.setDraft(threadId, prompt);
                }
                closeProfile();
              }}
            />
          </Suspense>
        ) : (
          <ChatWorkspace
            key={selectedMinion.id}
            minion={selectedMinion}
            role={selectedRole}
            onOpenProfile={() => {
              setProfileTab('instructions');
              setProfileId(selectedMinion.id);
            }}
            onOpenMinionApps={() => {
              setProfileTab('apps');
              setProfileId(selectedMinion.id);
            }}
            onOpenMinionBrowser={
              browserReady
                ? () => {
                    setProfileTab('browser');
                    setProfileId(selectedMinion.id);
                  }
                : undefined
            }
            onOpenProviders={(accountId) => openContextualProvidersModal(accountId)}
            onOpenLibraryItem={openLibraryItem}
            onOpenOrgChart={() => setOrgChartModalOpen(true)}
            onManageApprovalPermissions={(approval) => openContextualAppsModal(approval.appId)}
          />
        )
      ) : (
        <EmptyState
          onHire={() => setHireModalOpen(true)}
          onOpenArchitect={() => setArchitectModalOpen(true)}
          onOpenProviders={() => openContextualProvidersModal(null)}
          onOpenMuse={switchToMuse}
        />
      )}

      {architectModalOpen ? (
        <Suspense fallback={null}>
          <TeamArchitectModal
            open={architectModalOpen}
            onClose={() => setArchitectModalOpen(false)}
            onOpenProviders={() => openContextualProvidersModal(null)}
            onTeamHired={() => {
              setWorkspaceView(null);
              setProfileId(null);
            }}
          />
        </Suspense>
      ) : null}

      {orgChartModalOpen ? (
        <Suspense fallback={null}>
          <OrgChartModal
            open={orgChartModalOpen}
            onClose={() => setOrgChartModalOpen(false)}
            onSelectMinion={(id) => void openMinionChat(id)}
          />
        </Suspense>
      ) : null}

      {channelModalOpen ? (
        <Suspense fallback={null}>
          <ChannelModal
            open={channelModalOpen}
            channel={editingChannel}
            onClose={() => {
              setChannelModalOpen(false);
              setEditingChannel(null);
            }}
          />
        </Suspense>
      ) : null}

      {hireModalOpen ? (
        <Suspense fallback={null}>
          <HireMinionModal
            open={hireModalOpen}
            onClose={() => setHireModalOpen(false)}
            onOpenProviders={(accountId) => openContextualProvidersModal(accountId)}
          />
        </Suspense>
      ) : null}

      {rolesModalOpen ? (
        <Suspense fallback={null}>
          <RolesModal open={rolesModalOpen} onClose={() => setRolesModalOpen(false)} />
        </Suspense>
      ) : null}

      {appsModalOpen ? (
        <Suspense fallback={null}>
          <ConnectedAppsModal
            open={appsModalOpen}
            initialAppId={appsModalInitialAppId}
            onClose={closeContextualAppsModal}
          />
        </Suspense>
      ) : null}

      {providersModalOpen ? (
        <Suspense fallback={null}>
          <ProvidersModal
            open={providersModalOpen}
            initialAccountId={providersModalInitialAccountId}
            onClose={closeContextualProvidersModal}
          />
        </Suspense>
      ) : null}

      <ToastViewport />
    </div>
  );
}

export default App;
