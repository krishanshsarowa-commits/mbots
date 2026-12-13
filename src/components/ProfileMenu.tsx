import { useEffect, useRef, useState } from 'react';
import { Briefcase, Check, Cpu, GitFork, Monitor, Moon, Plug, Sparkles, Sun, User } from 'lucide-react';
import { useAppsStore } from '../stores/appsStore';
import { useProvidersStore } from '../stores/providersStore';
import { useThemeStore, type ThemePreference } from '../stores/themeStore';
import { IconButton, cn } from '../ui';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

export interface ProfileMenuProps {
  onOpenArchitect: () => void;
  onOpenOrgChart: () => void;
  onOpenApps: () => void;
  onOpenRoles: () => void;
  onOpenProviders: () => void;
}

export function ProfileMenu({
  onOpenArchitect,
  onOpenOrgChart,
  onOpenApps,
  onOpenRoles,
  onOpenProviders,
}: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);
  const providers = useProvidersStore((state) => state.providers);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const hasReadyProvider = providers.some((p) => p.ready);
  const connectedAppCount = useAppsStore(
    (state) => state.apps.filter((a) => a.status === 'connected').length,
  );

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative flex items-center gap-2">
      <IconButton
        aria-label="Open profile and theme menu"
        aria-haspopup="menu"
        aria-expanded={open}
        variant="subtle"
        active={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <User className="h-4 w-4" />
      </IconButton>

      {open ? (
        <div
          role="menu"
          aria-label="Profile and settings"
          className={cn(
            'absolute left-0 top-10 z-40 w-48 rounded-lg border border-border-subtle',
            'bg-surface p-1.5 shadow-md transition-all duration-fast ease-out',
          )}
        >
          <div className="px-2 py-1.5 text-2xs font-semibold uppercase tracking-wider text-fg-muted">
            Team
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              containerRef.current?.querySelector('button')?.focus();
              onOpenArchitect();
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-sm text-sm text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
          >
            <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Team Architect</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              containerRef.current?.querySelector('button')?.focus();
              onOpenOrgChart();
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-sm text-sm text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
          >
            <GitFork className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Team org chart</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              containerRef.current?.querySelector('button')?.focus();
              onOpenApps();
            }}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-sm text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
          >
            <span className="flex items-center gap-2">
              <Plug className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Connected Apps</span>
            </span>
            {connectedAppCount > 0 ? (
              <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-2xs font-semibold text-emerald-700 dark:text-emerald-300">
                {connectedAppCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenProviders();
            }}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-sm text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
          >
            <span className="flex items-center gap-2">
              <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AI Providers</span>
            </span>
            {providersLoaded ? (
              <span
                className={cn(
                  'h-2 w-2 rounded-full',
                  hasReadyProvider ? 'bg-emerald-500' : 'bg-amber-500',
                )}
                aria-label={hasReadyProvider ? 'Ready' : 'Needs setup'}
              />
            ) : null}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenRoles();
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-sm text-sm text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
          >
            <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Roles</span>
          </button>

          <div className="my-1.5 border-t border-border-subtle" />

          <div className="px-2 py-1 text-2xs font-semibold uppercase tracking-wider text-fg-muted">
            Theme
          </div>
          {THEME_OPTIONS.map(({ value, label, Icon }) => {
            const active = preference === value;
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  void setTheme(value);
                  setOpen(false);
                }}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-sm',
                  'transition-colors duration-fast ease-out',
                  active
                    ? 'bg-active text-accent font-medium'
                    : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <span className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {active ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
