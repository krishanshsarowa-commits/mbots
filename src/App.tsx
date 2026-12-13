import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { EmptyState } from './components/EmptyState';
import { Sidebar } from './components/Sidebar';
import { formatApiError, type Channel } from './lib/api';
import { reportReady, showMainWindow } from './lib/tauri';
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
const MorningBriefingView = lazy(() =>
  import('./components/MorningBriefingView').then((m) => ({ default: m.MorningBriefingView })),
);
const AutomationsView = lazy(() =>
  import('./components/AutomationsView').then((m) => ({ default: m.AutomationsView })),
);

let ready: Promise<void> | undefined;

export function App() {
  const hydrateTheme = useThemeStore((state) => state.hydrateTheme);
  const syncSystemTheme = useThemeStore((state) => state.syncSystemTheme);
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
  const [browserReady, setBrowserReady] = useState(false);
  const hydrateProviders = useProvidersStore((state) => state.hydrateProviders);
  const showToast = useToastStore((state) => state.showToast);

  const [hireModalOpen, setHireModalOpen] = useState(false);
  const [architectModalOpen, setArchitectModalOpen] = useState(false);
  const [orgChartModalOpen, setOrgChartModalOpen] = useState(false);
  const [appsModalOpen, setAppsModalOpen] = useState(false);
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [rolesModalOpen, setRolesModalOpen] = useState(false);
  const [providersModalOpen, setProvidersModalOpen] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<'briefing' | 'automations' | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<'instructions' | 'apps' | 'browser' | 'automations'>('instructions');
  const closeProfile = useCallback(() => {
    setProfileId(null);
    setProfileTab('instructions');
  }, []);
  const handleSelectConversation = useCallback(() => {
    setWorkspaceView(null);
    closeProfile();
  }, [closeProfile]);
  const openMinionChat = useCallback(
    (minionId: string, threadId?: string) => {
      if (threadId) {
        void useChatStore.getState().selectThread(minionId, threadId)
          .catch((err) => showToast(formatApiError(err)));
      }
      setWorkspaceView(null);
      selectChannel(null);
      selectMinion(minionId);
      closeProfile();
    },
    [closeProfile, selectChannel, selectMinion, showToast],
  );

  useEffect(() => {
    void hydrateTheme();
    void Promise.all([loadRoles(), loadMinions(), loadChannels()]).catch((err) => {
      showToast(formatApiError(err));
    });
    void ensureChatEventSubscription().catch((err) => showToast(formatApiError(err)));
    void ensureChannelEventSubscription().catch((err) => showToast(formatApiError(err)));
    void ensureActionApprovalSubscription().catch((err) => showToast(formatApiError(err)));

    let cleanupMedia: (() => void) | undefined;
    if (typeof window.matchMedia === 'function') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = () => syncSystemTheme();
      media.addEventListener('change', handleChange);
      cleanupMedia = () => media.removeEventListener('change', handleChange);
    }

    return () => {
      cleanupMedia?.();
      teardownChatEventSubscription();
      teardownChannelEventSubscription();
      teardownActionApprovalSubscription();
    };
  }, [hydrateTheme, loadChannels, loadMinions, loadRoles, showToast, syncSystemTheme]);

  useEffect(() => {
    let cancelled = false;
    let teardownAutomations: (() => void) | undefined;
    let teardownBrowser: (() => void) | undefined;
    // Share the first paint across Strict Mode remounts. Keep live events
    // subscribed above so a fast reply cannot slip through during hydration.
    ready ??= (async () => {
      await showMainWindow().catch((err) => console.error('Failed to show main window', err));
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      await reportReady().catch((err) => console.error('Failed to report ready', err));
    })();
    void ready.then(() => {
      if (cancelled) return;
      void hydrateProviders();
      void loadApps().catch((err) => showToast(formatApiError(err)));
      void import('./stores/automationsStore').then(async (store) => {
        if (cancelled) return;
        teardownAutomations = store.teardownAutomationEventSubscription;
        await store.ensureAutomationEventSubscription();
        if (!cancelled) await store.useAutomationsStore.getState().loadAutomationsData();
      }).catch((err) => {
        if (!cancelled) showToast(formatApiError(err));
      });
      void import('./stores/browserStore').then(async (browser) => {
        if (cancelled) return;
        teardownBrowser = browser.teardownBrowserEventSubscription;
        setBrowserReady(true);
        await Promise.all([
          browser.ensureBrowserEventSubscription(),
          browser.useBrowserStore.getState().loadBrowserData(),
        ]);
      }).catch((err) => { if (!cancelled) showToast(formatApiError(err)); });
    });
    return () => {
      cancelled = true;
      teardownBrowser?.();
      teardownAutomations?.();
    };
  }, [hydrateProviders, loadApps, showToast]);

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? null,
    [channels, selectedChannelId],
  );

  const selectedMinion = useMemo(
    () => minions.find((m) => m.id === selectedMinionId) ?? null,
    [minions, selectedMinionId],
  );

  const selectedRole = useMemo(
    () =>
      selectedMinion
        ? roles.find((r) => r.id === selectedMinion.roleId)
        : undefined,
    [roles, selectedMinion],
  );

  return (
    <div className="flex h-full w-full overflow-hidden bg-canvas text-fg-primary">
      <Sidebar
        activeWorkspace={workspaceView}
        onOpenBriefing={() => {
          closeProfile();
          setWorkspaceView('briefing');
        }}
        onOpenAutomations={() => {
          closeProfile();
          setWorkspaceView('automations');
        }}
        onOpenHire={() => setHireModalOpen(true)}
        onOpenArchitect={() => setArchitectModalOpen(true)}
        onOpenOrgChart={() => setOrgChartModalOpen(true)}
        onOpenApps={() => setAppsModalOpen(true)}
        onOpenNewChannel={() => {
          setEditingChannel(null);
          setChannelModalOpen(true);
        }}
        onOpenRoles={() => setRolesModalOpen(true)}
        onOpenProviders={() => setProvidersModalOpen(true)}
        onSelectMinion={handleSelectConversation}
        onSelectChannel={handleSelectConversation}
      />

      {workspaceView === 'briefing' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <MorningBriefingView
            onOpenAutomations={() => setWorkspaceView('automations')}
            onOpenMinionChat={openMinionChat}
          />
        </Suspense>
      ) : workspaceView === 'automations' ? (
        <Suspense fallback={<div className="flex-1 bg-canvas" />}>
          <AutomationsView
            onOpenBriefing={() => setWorkspaceView('briefing')}
            onOpenMinionChat={openMinionChat}
            onOpenHire={() => setHireModalOpen(true)}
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
            onOpenProviders={() => setProvidersModalOpen(true)}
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
              onOpenProviders={() => setProvidersModalOpen(true)}
              onOpenApps={() => setAppsModalOpen(true)}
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
            onOpenMinionBrowser={browserReady ? () => {
              setProfileTab('browser');
              setProfileId(selectedMinion.id);
            } : undefined}
            onOpenProviders={() => setProvidersModalOpen(true)}
            onOpenOrgChart={() => setOrgChartModalOpen(true)}
          />
        )
      ) : (
        <EmptyState
          onHire={() => setHireModalOpen(true)}
          onOpenArchitect={() => setArchitectModalOpen(true)}
          onOpenProviders={() => setProvidersModalOpen(true)}
        />
      )}

      {architectModalOpen ? (
        <Suspense fallback={null}>
          <TeamArchitectModal
            open={architectModalOpen}
            onClose={() => setArchitectModalOpen(false)}
            onOpenProviders={() => setProvidersModalOpen(true)}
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
            onSelectMinion={openMinionChat}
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
          />
        </Suspense>
      ) : null}

      {rolesModalOpen ? (
        <Suspense fallback={null}>
          <RolesModal
            open={rolesModalOpen}
            onClose={() => setRolesModalOpen(false)}
          />
        </Suspense>
      ) : null}

      {appsModalOpen ? (
        <Suspense fallback={null}>
          <ConnectedAppsModal
            open={appsModalOpen}
            onClose={() => setAppsModalOpen(false)}
          />
        </Suspense>
      ) : null}

      {providersModalOpen ? (
        <Suspense fallback={null}>
          <ProvidersModal
            open={providersModalOpen}
            onClose={() => setProvidersModalOpen(false)}
          />
        </Suspense>
      ) : null}

      <ToastViewport />
    </div>
  );
}

export default App;
