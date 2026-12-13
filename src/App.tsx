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

let startupReported = false;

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
  const [profileId, setProfileId] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<'instructions' | 'apps'>('instructions');
  const closeProfile = useCallback(() => {
    setProfileId(null);
    setProfileTab('instructions');
  }, []);

  useEffect(() => {
    void hydrateTheme();
    void Promise.all([loadRoles(), loadMinions(), loadChannels(), loadApps()]).catch((err) => {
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
  }, [hydrateTheme, loadApps, loadChannels, loadMinions, loadRoles, showToast, syncSystemTheme]);

  useEffect(() => {
    let cancelled = false;
    const kickOffProviders = () => {
      if (!cancelled) {
        void hydrateProviders();
      }
    };

    if (startupReported) {
      // Subsequent mounts (e.g., Vitest / HMR) still hydrate providers promptly.
      kickOffProviders();
      return () => {
        cancelled = true;
      };
    }
    startupReported = true;

    void (async () => {
      try {
        // Show the window first so requestAnimationFrame runs reliably in WebKitGTK/WebView2.
        await showMainWindow();
      } catch (err) {
        console.error('Failed to show main window:', err);
      }

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          void reportReady()
            .catch((err) => {
              console.error('Failed to report ready:', err);
            })
            .finally(() => {
              // Run CLI availability probes strictly after first interactive paint so cold start stays fast.
              kickOffProviders();
            });
        });
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrateProviders]);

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
        onSelectMinion={closeProfile}
        onSelectChannel={closeProfile}
      />

      {selectedChannel ? (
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
            onTeamHired={() => setProfileId(null)}
          />
        </Suspense>
      ) : null}

      {orgChartModalOpen ? (
        <Suspense fallback={null}>
          <OrgChartModal
            open={orgChartModalOpen}
            onClose={() => setOrgChartModalOpen(false)}
            onSelectMinion={(id) => {
              selectChannel(null);
              selectMinion(id);
              setProfileId(null);
            }}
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
