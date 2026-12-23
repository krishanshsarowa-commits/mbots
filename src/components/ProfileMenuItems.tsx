import type { ProfileMenuProps } from './ProfileMenu';
import { useEffect, useRef } from 'react';
import {
  Briefcase,
  CalendarClock,
  Cpu,
  GitFork,
  Laptop,
  Monitor,
  Moon,
  Plug,
  Smartphone,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useAppsStore } from '../stores/appsStore';
import { useComputersStore } from '../stores/computersStore';
import { useMobileGatewayStore } from '../stores/mobileGatewayStore';
import { useScheduleCounts } from '../stores/scheduleCounts';
import { useProvidersStore } from '../stores/providersStore';
import {
  useThemeStore,
  type AvatarPaletteMode,
  type MotionPreference,
  type ThemePreference,
} from '../stores/themeStore';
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

const AVATAR_PALETTE_OPTIONS: ReadonlyArray<{
  value: AvatarPaletteMode;
  label: string;
}> = [
  { value: 'color', label: 'Colour' },
  { value: 'mono', label: 'Mono' },
];

const MOTION_OPTIONS: ReadonlyArray<{
  value: MotionPreference;
  label: string;
}> = [
  { value: 'standard', label: 'Standard' },
  { value: 'static', label: 'Static' },
];

export function ProfileMenuItems({
  close,
  onOpenMuse,
  onOpenBriefing,
  onOpenAutomations,
  onOpenArchitect,
  onOpenOrgChart,
  onOpenApps,
  onOpenRoles,
  onOpenProviders,
  onOpenComputers,
  onOpenPhoneAccess,
}: ProfileMenuProps & { close: () => void }) {
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);
  const avatarPalette = useThemeStore((state) => state.avatarPalette);
  const setAvatarPalette = useThemeStore((state) => state.setAvatarPalette);
  const motionPreference = useThemeStore((state) => state.motionPreference);
  const setMotionPreference = useThemeStore((state) => state.setMotionPreference);
  const systemReducedMotion = useThemeStore((state) => state.systemReducedMotion);

  const providers = useProvidersStore((state) => state.providers);
  const accounts = useProvidersStore((state) => state.accounts);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const readyAccountCount =
    accounts.length > 0
      ? accounts.filter((a) => a.enabled && a.ready).length
      : providers.filter((p) => p.ready).length;
  const hasReadyProvider = readyAccountCount > 0;
  const connectedAppCount = useAppsStore(
    (state) => state.apps.filter((a) => a.status === 'connected').length,
  );
  const { active: activeAutomationsCount, unread } = useScheduleCounts();
  const briefingUnread = unread + useAppsStore((state) => state.pendingApprovals.length);
  const computersOverview = useComputersStore((state) => state.overview);
  const computersBadge =
    computersOverview?.activeHome?.status === 'connected'
      ? 'LAN'
      : computersOverview?.activeHome?.status === 'offline'
        ? 'Offline'
        : computersOverview?.activeHome?.status === 'revoked'
          ? 'Revoked'
          : computersOverview?.lanServerRunning
            ? 'Home'
            : null;
  const mobileOverview = useMobileGatewayStore((state) => state.overview);
  const mobileOnlineCount =
    mobileOverview?.pairedPhones.filter((p) => p.status === 'paired' && p.online).length ?? 0;
  const mobileBadge = mobileOnlineCount > 0
    ? `${mobileOnlineCount} live`
    : mobileOverview?.running
      ? 'On'
      : null;

  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector('button')?.focus();
  }, []);

  const segBtnClass = (active: boolean) =>
    cn(
      'flex items-center justify-center gap-1 rounded-sm px-2 py-1 text-[11px] font-medium transition-colors duration-fast ease-out',
      active
        ? 'bg-accent text-accent-fg shadow-xs'
        : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
    );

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
        'absolute left-full bottom-0 ml-2 z-50 w-56 max-h-[calc(100vh-1.5rem)] overflow-y-auto mbots-scroll',
        'rounded-lg border border-border-strong bg-surface p-1.5 shadow-lg transition-colors duration-fast ease-out',
      )}
    >
      <div className="px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
        Workspace
      </div>
      {onOpenMuse ? (
        <button
          type="button"
          role="menuitem"
          data-testid="switch-to-muse-menu"
          onClick={() => {
            close();
            onOpenMuse();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
        >
          <span className="flex items-center gap-2">
            <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
              <span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />
            </span>
            <span>M Muse</span>
          </span>
          <span className="rounded-full border border-border-strong bg-subtle px-1.5 py-0.5 font-mono text-[9.5px] font-semibold leading-none text-fg-primary">
            Simple
          </span>
        </button>
      ) : null}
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
      {onOpenComputers ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            close();
            onOpenComputers();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
        >
          <span className="flex items-center gap-2">
            <Laptop className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Paired Computers</span>
          </span>
          {computersBadge ? (
            <span
              className={cn(
                'rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none',
                computersBadge === 'Revoked'
                  ? 'border-danger-border bg-danger-subtle text-danger-ink'
                  : 'border-border-strong bg-subtle text-fg-primary',
              )}
            >
              {computersBadge}
            </span>
          ) : null}
        </button>
      ) : null}
      {onOpenPhoneAccess ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            close();
            onOpenPhoneAccess();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-sm text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast ease-out"
        >
          <span className="flex items-center gap-2">
            <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Phone Access</span>
          </span>
          {mobileBadge ? (
            <span className="rounded-full border border-border-strong bg-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-fg-primary">
              {mobileBadge}
            </span>
          ) : null}
        </button>
      ) : null}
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

      <div className="px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
        Appearance
      </div>

      {/* Theme selector */}
      <div className="px-1.5 py-1">
        <div
          role="group"
          aria-label="Theme"
          className="grid grid-cols-3 gap-0.5 rounded-md border border-border-subtle bg-subtle p-0.5"
        >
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
                className={segBtnClass(active)}
              >
                <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bot faces selector */}
      <div className="px-1.5 py-1 space-y-1">
        <div className="px-1 flex items-center justify-between text-[11px] font-medium text-fg-secondary">
          <span>Bot faces</span>
        </div>
        <div
          role="group"
          aria-label="Bot faces"
          className="grid grid-cols-2 gap-0.5 rounded-md border border-border-subtle bg-subtle p-0.5"
        >
          {AVATAR_PALETTE_OPTIONS.map(({ value, label }) => {
            const active = avatarPalette === value;
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  void setAvatarPalette(value);
                  close();
                }}
                className={segBtnClass(active)}
              >
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Motion selector */}
      <div className="px-1.5 py-1 space-y-1">
        <div className="px-1 flex items-center justify-between text-[11px] font-medium text-fg-secondary">
          <span>Motion</span>
          {systemReducedMotion ? (
            <span className="text-[10px] text-fg-muted">OS reduced</span>
          ) : null}
        </div>
        <div
          role="group"
          aria-label="Face motion"
          className="grid grid-cols-2 gap-0.5 rounded-md border border-border-subtle bg-subtle p-0.5"
        >
          {MOTION_OPTIONS.map(({ value, label }) => {
            const active = motionPreference === value;
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  void setMotionPreference(value);
                  close();
                }}
                className={segBtnClass(active)}
              >
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
