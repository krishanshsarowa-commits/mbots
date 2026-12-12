import { useEffect, useMemo, useState } from 'react';
import { ChatWorkspace } from './components/ChatWorkspace';
import { EmptyState } from './components/EmptyState';
import { HireMinionModal } from './components/HireMinionModal';
import { MinionProfile } from './components/MinionProfile';
import { ProvidersModal } from './components/ProvidersModal';
import { RolesModal } from './components/RolesModal';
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
  const [rolesModalOpen, setRolesModalOpen] = useState(false);
  const [providersModalOpen, setProvidersModalOpen] = useState(false);
  const [rightView, setRightView] = useState<'chat' | 'profile'>('chat');

  useEffect(() => {
    void hydrateTheme();
    void Promise.all([loadRoles(), loadMinions()]).catch((err) => {
      showToast(formatApiError(err));
    });
    void ensureChatEventSubscription();

    // Non-blocking provider detection after initial frame so cold start stays fast.
    const providerTimer = setTimeout(() => {
      void hydrateProviders();
    }, 50);

    let cleanupMedia: (() => void) | undefined;
    if (typeof window.matchMedia === 'function') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = () => syncSystemTheme();
      media.addEventListener('change', handleChange);
      cleanupMedia = () => media.removeEventListener('change', handleChange);
    }

    return () => {
      clearTimeout(providerTimer);
      cleanupMedia?.();
      teardownChatEventSubscription();
    };
  }, [
    hydrateProviders,
    hydrateTheme,
    loadMinions,
    loadRoles,
    showToast,
    syncSystemTheme,
  ]);

  useEffect(() => {
    if (startupReported) return;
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
          void reportReady().catch((err) => {
            console.error('Failed to report ready:', err);
          });
        });
      });
    })();
  }, []);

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
        onOpenRoles={() => setRolesModalOpen(true)}
        onOpenProviders={() => setProvidersModalOpen(true)}
        onSelectMinion={() => setRightView('chat')}
      />

      {selectedMinion ? (
        rightView === 'profile' ? (
          <MinionProfile
            minion={selectedMinion}
            role={selectedRole}
            onBackToChat={() => setRightView('chat')}
            onOpenProviders={() => setProvidersModalOpen(true)}
          />
        ) : (
          <ChatWorkspace
            minion={selectedMinion}
            role={selectedRole}
            onOpenProfile={() => setRightView('profile')}
            onOpenProviders={() => setProvidersModalOpen(true)}
          />
        )
      ) : (
        <EmptyState
          onHire={() => setHireModalOpen(true)}
          onOpenProviders={() => setProvidersModalOpen(true)}
        />
      )}

      <HireMinionModal
        open={hireModalOpen}
        onClose={() => setHireModalOpen(false)}
      />

      <RolesModal
        open={rolesModalOpen}
        onClose={() => setRolesModalOpen(false)}
      />

      <ProvidersModal
        open={providersModalOpen}
        onClose={() => setProvidersModalOpen(false)}
      />

      <ToastViewport />
    </div>
  );
}

export default App;
