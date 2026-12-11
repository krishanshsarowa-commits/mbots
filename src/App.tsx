import { useEffect } from 'react';
import { EmptyState } from './components/EmptyState';
import { Sidebar } from './components/Sidebar';
import { reportReady, showMainWindow } from './lib/tauri';
import { useThemeStore } from './stores/themeStore';
import { ToastViewport } from './ui';

let startupReported = false;

export function App() {
  const hydrateTheme = useThemeStore((state) => state.hydrateTheme);
  const syncSystemTheme = useThemeStore((state) => state.syncSystemTheme);

  useEffect(() => {
    void hydrateTheme();

    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => syncSystemTheme();
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, [hydrateTheme, syncSystemTheme]);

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

  return (
    <div className="flex h-full w-full overflow-hidden bg-canvas text-fg-primary">
      <Sidebar />
      <EmptyState />
      <ToastViewport />
    </div>
  );
}

export default App;
