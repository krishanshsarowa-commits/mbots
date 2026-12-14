import type { ProfileMenuProps } from './ProfileMenu';
import { useEffect, useRef } from 'react';
import {
  Briefcase,
  CalendarClock,
  Check,
  Cpu,
  GitFork,
  Monitor,
  Moon,
  Plug,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useAppsStore } from '../stores/appsStore';
import { useScheduleCounts } from '../stores/scheduleCounts';
import { useProvidersStore } from '../stores/providersStore';
import { useThemeStore, type ThemePreference } from '../stores/themeStore';
import { cn } from '../ui';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

export function ProfileMenuItems({
  close,
  onOpenBriefing,
  onOpenAutomations,
  onOpenArchitect,
  onOpenOrgChart,
  onOpenApps,
  onOpenRoles,
  onOpenProviders,
}: ProfileMenuProps & { close: () => void }) {
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);
  const providers = useProvidersStore((state) => state.providers);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const hasReadyProvider = providers.some((p) => p.ready);
  const connectedAppCount = useAppsStore(
    (state) => state.apps.filter((a) => a.status === 'connected').length,
  );
  const { active: activeAutomationsCount, unread } = useScheduleCounts();
  const briefingUnread = unread + useAppsStore((state) => state.pendingApprovals.length);

  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector('button')?.focus();
  }, []);

  return (
    <div
      ref={menu}
      role="menu"
      onKeyDown={(e) => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const buttons = Array.from(e.currentTarget.querySelectorAll('button'));
        const step = e.key === 'ArrowUp' ? -1 : 1;
        const index =
          (buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) %
          buttons.length;
        buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : index]?.focus();
      }}
      aria-label="Profile and settings"
      className={cn(
        'absolute left-full bottom-0 ml-2 z-50 w-52 max-h-[calc(100vh-1.5rem)] overflow-y-auto mbots-scroll',
        'rounded-lg border border-border-strong bg-surface p-1.5 shadow-lg transition-colors duration-fast ease-out',
      )}
    >
      <div className="px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
        Workspace
      </div>
      {onOpenBriefing ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            close();
            onOpenBriefing();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
        >
          <span className="flex items-center gap-2">
            <Sun className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Morning Briefing</span>
          </span>
          {briefingUnread > 0 ? (
            <span className="rounded-full bg-danger px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-white">
              {briefingUnread}
            </span>
          ) : null}
        </button>
      ) : null}
      {onOpenAutomations ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            close();
            onOpenAutomations();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
        >
          <span className="flex items-center gap-2">
            <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Schedules</span>
          </span>
          {activeAutomationsCount > 0 ? (
            <span className="rounded-full border border-border-strong bg-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-fg-primary">
              {activeAutomationsCount}
            </span>
          ) : null}
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          onOpenArchitect();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
      >
        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Team Architect</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          onOpenOrgChart();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
      >
        <GitFork className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Team org chart</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          onOpenApps();
        }}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
      >
        <span className="flex items-center gap-2">
          <Plug className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Connected Apps</span>
        </span>
        {connectedAppCount > 0 ? (
          <span className="rounded-full border border-border-strong bg-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-fg-primary">
            {connectedAppCount}
          </span>
        ) : null}
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          onOpenProviders();
        }}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
      >
        <span className="flex items-center gap-2">
          <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>AI Providers</span>
        </span>
        {providersLoaded ? (
          <span
            className={cn(
              'inline-flex items-center gap-1 text-[10px] font-medium',
              hasReadyProvider ? 'text-fg-muted' : 'text-danger-ink',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                hasReadyProvider ? 'bg-fg-primary' : 'bg-danger',
              )}
              aria-hidden="true"
            />
            <span>{hasReadyProvider ? 'Ready' : 'Setup'}</span>
          </span>
        ) : null}
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          close();
          onOpenRoles();
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
      >
        <Briefcase className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Roles</span>
      </button>

      <div className="my-1.5 border-t border-border-subtle" />

      <div className="px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
        Appearance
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
              close();
            }}
            className={cn(
              'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium',
              'transition-colors duration-fast ease-out',
              active
                ? 'bg-accent text-accent-fg'
                : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <span className="flex items-center gap-2">
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </span>
            {active ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}
