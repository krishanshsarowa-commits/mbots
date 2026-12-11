import { useEffect, useMemo, useState } from 'react';
import { EmptyState } from './components/EmptyState';
import { HireMinionModal } from './components/HireMinionModal';
import { MinionProfile } from './components/MinionProfile';
import { RolesModal } from './components/RolesModal';
import { Sidebar } from './components/Sidebar';
import { formatApiError } from './lib/api';
import { reportReady, showMainWindow } from './lib/tauri';
import { useMinionsStore } from './stores/minionsStore';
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
  const showToast = useToastStore((state) => state.showToast);

  const [hireModalOpen, setHireModalOpen] = useState(false);
  const [rolesModalOpen, setRolesModalOpen] = useState(false);

  useEffect(() => {
    void hydrateTheme();
    void Promise.all([loadRoles(), loadMinions()]).catch((err) => {
      showToast(formatApiError(err));
    });

    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => syncSystemTheme();
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, [hydrateTheme, loadMinions, loadRoles, showToast, syncSystemTheme]);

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
      />

      {selectedMinion ? (
        <MinionProfile minion={selectedMinion} role={selectedRole} />
      ) : (
        <EmptyState onHire={() => setHireModalOpen(true)} />
      )}

      <HireMinionModal
        open={hireModalOpen}
        onClose={() => setHireModalOpen(false)}
      />

      <RolesModal
        open={rolesModalOpen}
        onClose={() => setRolesModalOpen(false)}
      />

      <ToastViewport />
    </div>
  );
}

export default App;
