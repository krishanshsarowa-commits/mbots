import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { EmptyState } from './components/EmptyState';
import { Sidebar } from './components/Sidebar';
import { formatApiError } from './lib/api';
import { reportReady, showMainWindow } from './lib/tauri';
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

let startupReported = false;

export function App() {
  const hydrateTheme = useThemeStore((state) => state.hydrateTheme);
  const syncSystemTheme = useThemeStore((state) => state.syncSystemTheme);
  const loadRoles = useRolesStore((state) => state.loadRoles);
  const roles = useRolesStore((state) => state.roles);
  const loadMinions = useMinionsStore((state) => state.loadMinions);
  const minions = useMinionsStore((state) => state.minions);
  const selectedMinionId = useMinionsStore((state) => state.selectedMinionId);
  const hydrateProviders = useProvidersStore((state) => state.hydrateProviders);
  const showToast = useToastStore((state) => state.showToast);

  const [hireModalOpen, setHireModalOpen] = useState(false);
  const [architectModalOpen, setArchitectModalOpen] = useState(false);
  const [rolesModalOpen, setRolesModalOpen] = useState(false);
  const [providersModalOpen, setProvidersModalOpen] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);

  useEffect(() => {
    void hydrateTheme();
    void Promise.all([loadRoles(), loadMinions()]).catch((err) => {
      showToast(formatApiError(err));
    });
    void ensureChatEventSubscription().catch((err) => showToast(formatApiError(err)));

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
    };
  }, [hydrateTheme, loadMinions, loadRoles, showToast, syncSystemTheme]);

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
        onOpenRoles={() => setRolesModalOpen(true)}
        onOpenProviders={() => setProvidersModalOpen(true)}
        onSelectMinion={() => setProfileId(null)}
      />

      {selectedMinion ? (
        profileId === selectedMinion.id ? (
          <Suspense fallback={<div className="flex-1 bg-canvas" />}>
            <MinionProfile
              key={selectedMinion.id}
              minion={selectedMinion}
              role={selectedRole}
              onBackToChat={() => setProfileId(null)}
              onOpenProviders={() => setProvidersModalOpen(true)}
            />
          </Suspense>
        ) : (
          <ChatWorkspace
            key={selectedMinion.id}
            minion={selectedMinion}
            role={selectedRole}
            onOpenProfile={() => setProfileId(selectedMinion.id)}
            onOpenProviders={() => setProvidersModalOpen(true)}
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
