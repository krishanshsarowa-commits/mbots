import { Globe } from 'lucide-react';
import type { Minion } from '../lib/api';
import { useBrowserStore } from '../stores/browserStore';

export default function BrowserShortcut({ minion, onOpenMinionBrowser }: {
  minion: Minion;
  onOpenMinionBrowser: () => void;
}) {
  const browserSettings = useBrowserStore((state) => state.settingsByMinionId[minion.id]);
  const browserStatus = useBrowserStore((state) => state.statusByMinionId[minion.id]);
  const browserEnabled = Boolean(browserSettings && browserSettings.accessMode !== 'off');
  if (!browserEnabled && !browserStatus?.running) return null;
  return (
    <button
      type="button"
      onClick={onOpenMinionBrowser}
      title={`Manage ${minion.name}’s browser and Show Me workflows`}
      aria-label="Browser"
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/12 focus-visible:ring-2 focus-visible:ring-accent px-2 py-0.5 text-2xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition-colors duration-fast"
    >
      {browserStatus?.running ? (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      ) : null}
      <Globe className="h-2.5 w-2.5" aria-hidden="true" />
      <span className="hidden min-[900px]:inline">Browser</span>
    </button>
  );
}
