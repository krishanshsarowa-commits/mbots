import { memo, useState, type ReactElement } from 'react';
import { ShieldCheck } from 'lucide-react';
import { formatApiError, type AppAccessMode } from '../lib/api';
import { useAppsStore } from '../stores/appsStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useToastStore } from '../stores/toastStore';
import { cn } from '../ui';

export interface AppAccessControlProps {
  appId: string;
  minionId: string;
}

const ACCESS_OPTIONS: ReadonlyArray<{ value: AppAccessMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'read_only', label: 'Read only' },
  { value: 'ask_to_act', label: 'Can act' },
];

export const AppAccessControl = memo(function AppAccessControl({
  appId,
  minionId,
}: AppAccessControlProps): ReactElement {
  const app = useAppsStore((s) => s.apps.find((a) => a.id === appId));
  const savedMode = useAppsStore((s) => s.permissionsByMinionId[minionId]?.[appId]);
  const setMinionAppAccess = useAppsStore((s) => s.setMinionAppAccess);
  const minionName = useMinionsStore(
    (s) => s.minions.find((m) => m.id === minionId)?.name ?? 'Bot',
  );
  const showToast = useToastStore((s) => s.showToast);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentMode: AppAccessMode = savedMode ?? 'off';
  const appName = app?.name ?? 'App';
  const isReady = app?.status === 'connected';

  const handleSelect = async (mode: AppAccessMode) => {
    if (saving || mode === currentMode) return;
    if (!isReady && mode !== 'off') return;
    setSaving(true);
    setError(null);
    try {
      await setMinionAppAccess(minionId, appId, mode);
      showToast(
        mode === 'off'
          ? `Turned off ${appName} for ${minionName}`
          : mode === 'read_only'
            ? `${minionName} can read from ${appName}`
            : `${minionName} can act in ${appName} (approval card required)`,
      );
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      showToast(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1 shrink-0">
      <div
        role="group"
        aria-label={`${appName} access for ${minionName}`}
        className="inline-flex rounded-full border border-border-subtle bg-subtle p-0.5 text-xs"
      >
        {ACCESS_OPTIONS.map((opt) => {
          const selected = currentMode === opt.value;
          const disabled = saving || (!isReady && opt.value !== 'off');
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => void handleSelect(opt.value)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors duration-fast',
                'disabled:opacity-50 disabled:pointer-events-none',
                selected
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              {opt.value === 'ask_to_act' ? (
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              ) : null}
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
      {error ? (
        <p role="alert" className="text-2xs font-medium text-danger-ink max-w-[260px] text-right">
          {error}
        </p>
      ) : null}
    </div>
  );
});
