import { plainText } from '../lib/ownerText';
import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  BarChart3,
  CalendarClock,
  CalendarDays,
  FolderOpen,
  GitFork,
  Hash,
  LayoutGrid,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sparkles,
  Sun,
  Users,
  X,
} from 'lucide-react';
import type { Channel, Minion, Role } from '../lib/api';
import { formatRelativeTime } from '../lib/starterPrompts';
import {
  getBotExpressionLabel,
  type MinionCharacterId,
  type MinionPaletteId,
} from '../minions';
import { useAppsStore } from '../stores/appsStore';
import { useBotExpression } from '../stores/botActivityStore';
import { useScheduleCounts } from '../stores/scheduleCounts';
import { useChannelsStore } from '../stores/channelsStore';
import { useChatStore } from '../stores/chatStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useProvidersStore } from '../stores/providersStore';
import { useRolesStore } from '../stores/rolesStore';
import {
  Avatar,
  AvatarGroup,
  BotStatusBadge,
  DotText,
  IconButton,
  Input,
  ListItem,
  cn,
} from '../ui';
import { ProfileMenu } from './ProfileMenu';

export interface SidebarProps {
  activeWorkspace?:
    | 'briefing'
    | 'calendar'
    | 'automations'
    | 'crm'
    | 'library'
    | 'apps'
    | 'providers'
    | 'computers'
    | 'phone'
    | 'usage'
    | null;
  remoteWorkspaceActive?: boolean;
  listCollapsed?: boolean;
  onToggleListCollapsed?: () => void;
  onOpenTeam?: () => void;
  onOpenBriefing?: () => void;
  onOpenCalendar?: () => void;
  onOpenAutomations?: () => void;
  onOpenCrm?: () => void;
  onOpenLibrary?: () => void;
  onOpenUsage?: () => void;
  onOpenHire: () => void;
  onOpenArchitect: () => void;
  onOpenOrgChart: () => void;
  onOpenApps: () => void;
  onOpenAppsModal?: () => void;
  onOpenNewChannel: () => void;
  onOpenRoles: () => void;
  onOpenProviders: () => void;
  onOpenComputers?: () => void;
  onOpenPhoneAccess?: () => void;
  onOpenMuse?: () => void;
  onSelectMinion?: (id: string) => void;
  onSelectChannel?: (id: string) => void;
}

function DraftPill() {
  return (
    <span className="shrink-0 rounded-full min-[900px]:border border-border-strong min-[900px]:px-1.5 py-px font-mono text-[10px] font-medium leading-tight text-fg-secondary">
      Draft
    </span>
  );
}

interface MinionRowProps {
  id: string;
  name: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  roleName: string;
  subtitle: string;
  timeLabel: string;
  hasDraft: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}

const MinionRow = memo(function MinionRow({
  id,
  name,
  characterId,
  paletteId,
  roleName,
  subtitle,
  timeLabel,
  hasDraft,
  selected,
  onSelect,
}: MinionRowProps) {
  const expression = useBotExpression(id);
  const isAttention = expression === 'waiting' || expression === 'error';

  return (
    <ListItem
      data-minion-item="true"
      selected={selected}
      onClick={() => onSelect(id)}
      leading={
        <Avatar
          characterId={characterId}
          paletteId={paletteId}
          expression={expression}
          size="sm"
          name={name}
        />
      }
      title={name}
      badge={hasDraft ? <DraftPill /> : undefined}
      subtitle={
        <BotStatusBadge
          expression={expression}
          className="max-[899px]:text-[11px] max-[899px]:gap-1"
          secondary={expression === 'idle' ? subtitle || roleName : undefined}
        />
      }
      trailing={isAttention || hasDraft ? undefined : timeLabel && (
        <span className="hidden min-[900px]:inline">{timeLabel}</span>
      )}
    />
  );
});

interface PinnedTileProps {
  id: string;
  name: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  selected: boolean;
  onSelect: (id: string) => void;
}

const PinnedTile = memo(function PinnedTile({
  id,
  name,
  characterId,
  paletteId,
  selected,
  onSelect,
}: PinnedTileProps) {
  const expression = useBotExpression(id);
  const statusLabel = getBotExpressionLabel(expression);
  const isAttention = expression === 'waiting' || expression === 'error';

  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={name}
      aria-description={statusLabel}
      title={`${name} — ${statusLabel}`}
      onClick={() => onSelect(id)}
      className={cn(
        'flex flex-col items-center gap-1 py-1.5 px-0.5 rounded-md border min-w-0',
        'transition-colors duration-fast ease-out',
        selected
          ? 'bg-surface border-border-strong shadow-xs'
          : isAttention
            ? 'border-danger-border/60 hover:bg-hover'
            : 'border-transparent hover:bg-hover',
      )}
    >
      <Avatar
        characterId={characterId}
        paletteId={paletteId}
        expression={expression}
        size="md"
        name={name}
      />
      <span className="max-w-full truncate text-[10px] min-[900px]:text-[11px] font-semibold text-fg-primary">
        {name}
      </span>
    </button>
  );
});

interface ChannelRowProps {
  channel: Channel;
  members: Minion[];
  working: boolean;
  pending: boolean;
  hasDraft: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}

const ChannelRow = memo(function ChannelRow({
  channel,
  members,
  working,
  pending,
  hasDraft,
  selected,
  onSelect,
}: ChannelRowProps) {
  const subtitle = working
    ? 'Teammates replying…'
    : plainText(
        channel.lastMessagePreview ??
          (members.length > 0
            ? members.map((m) => m.name).join(', ')
            : 'No teammates yet'),
      );

  return (
    <ListItem
      data-channel-item="true"
      selected={selected}
      onClick={() => onSelect(channel.id)}
      leading={
        members.length > 0 ? (
          <AvatarGroup members={members} />
        ) : (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-subtle text-fg-muted">
            <Hash className="h-4 w-4" aria-hidden="true" />
          </span>
        )
      }
      title={`#${channel.name}`}
      badge={
        hasDraft ? (
          <DraftPill />
        ) : (
          <span className="shrink-0 rounded-full border border-border-subtle bg-surface px-1.5 font-mono text-[10px] text-fg-secondary">
            {members.length}
          </span>
        )
      }
      subtitle={pending
        ? <BotStatusBadge expression="waiting" className="max-[899px]:text-[11px] max-[899px]:gap-1" />
        : subtitle}
      trailing={pending || hasDraft ? undefined : (
        <span className="hidden min-[900px]:inline">{formatRelativeTime(channel.lastMessageAt)}</span>
      )}
    />
  );
});

export function Sidebar({
  activeWorkspace = null,
  remoteWorkspaceActive = false,
  listCollapsed: controlledCollapsed,
  onToggleListCollapsed,
  onOpenTeam,
  onOpenBriefing,
  onOpenCalendar,
  onOpenAutomations,
  onOpenCrm,
  onOpenLibrary,
  onOpenUsage,
  onOpenHire,
  onOpenArchitect,
  onOpenOrgChart,
  onOpenApps,
  onOpenAppsModal,
  onOpenNewChannel,
  onOpenRoles,
  onOpenProviders,
  onOpenComputers,
  onOpenPhoneAccess,
  onOpenMuse,
  onSelectMinion,
  onSelectChannel,
}: SidebarProps) {
  const minions = useMinionsStore((state) => state.minions);
  const selectedMinionId = useMinionsStore((state) => state.selectedMinionId);
  const selectMinion = useMinionsStore((state) => state.selectMinion);
  const channels = useChannelsStore((state) => state.channels);
  const selectedChannelId = useChannelsStore((state) => state.selectedChannelId);
  const selectChannel = useChannelsStore((state) => state.selectChannel);
  const activeChannelIds = useChannelsStore((state) => state.activeChannelIds);
  const channelDrafts = useChannelsStore((state) => state.drafts);
  const roles = useRolesStore((state) => state.roles);
  const connectedApps = useAppsStore((state) => state.apps);
  const pendingApprovals = useAppsStore((state) => state.pendingApprovals);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const hasReadyProvider = useProvidersStore((state) =>
    state.accounts.length > 0
      ? state.accounts.some((a) => a.enabled && a.ready)
      : state.providers.some((p) => p.ready),
  );
  const { active: activeAutomationsCount, unread: briefingUnreadRuns } = useScheduleCounts();
  const briefingUnreadCount = briefingUnreadRuns + pendingApprovals.length;
  const appNeedsAttention = useMemo(
    () =>
      pendingApprovals.length > 0 ||
      connectedApps.some(
        (a) => a.status === 'needs_auth' || a.status === 'error' || a.status === 'disabled',
      ),
    [connectedApps, pendingApprovals.length],
  );

  // Delegated requests belong to the manager's conversation.
  const threads = useChatStore((state) => state.threadsByMinionId);
  const threadDrafts = useChatStore((state) => state.drafts);
  const waiting = useMemo(() => {
    const byMinion = new Map<string, string>();
    const byChannel = new Set<string>();
    for (const card of pendingApprovals) {
      if (card.channelId) byChannel.add(card.channelId);
      else if (card.threadId) {
        const owner =
          Object.values(threads).flat().find((t) => t.id === card.threadId)?.minionId ??
          card.minionId;
        if (owner && !byMinion.has(owner)) byMinion.set(owner, card.threadId);
      }
    }
    return { byMinion, byChannel };
  }, [pendingApprovals, threads]);

  const minionsWithDrafts = useMemo(() => {
    const set = new Set<string>();
    for (const [minionId, minionThreads] of Object.entries(threads)) {
      if (minionThreads.some((t) => Boolean(threadDrafts[t.id]?.trim()))) {
        set.add(minionId);
      }
    }
    return set;
  }, [threads, threadDrafts]);

  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(false);
  const isCollapsed = controlledCollapsed ?? uncontrolledCollapsed;
  const collapseBtnRef = useRef<HTMLButtonElement>(null);
  const expandBtnRef = useRef<HTMLButtonElement>(null);

  const toggleCollapse = useCallback(() => {
    const nextCollapsed = !isCollapsed;
    if (onToggleListCollapsed) {
      onToggleListCollapsed();
    } else {
      setUncontrolledCollapsed(nextCollapsed);
    }
    requestAnimationFrame(() => {
      if (nextCollapsed) expandBtnRef.current?.focus();
      else collapseBtnRef.current?.focus();
    });
  }, [isCollapsed, onToggleListCollapsed]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const roleMap = useMemo(() => {
    const map = new Map<string, Role>();
    for (const role of roles) {
      map.set(role.id, role);
    }
    return map;
  }, [roles]);

  const pinnedMinions = useMemo(
    () =>
      minions
        .filter((m) => m.pinnedAt !== null)
        .sort((a, b) => (a.pinnedAt ?? 0) - (b.pinnedAt ?? 0))
        .slice(0, 3),
    [minions],
  );

  const minionMap = useMemo(() => {
    const map = new Map<string, Minion>();
    for (const m of minions) map.set(m.id, m);
    return map;
  }, [minions]);

  const channelMembers = useMemo(
    () =>
      new Map(
        channels.map((channel) => [
          channel.id,
          channel.memberIds
            .map((id) => minionMap.get(id))
            .filter((m): m is Minion => Boolean(m)),
        ]),
      ),
    [channels, minionMap],
  );

  const filteredChannels = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return channels;
    return channels.filter((ch) => {
      const memberNames = ch.memberIds
        .map((id) => minionMap.get(id)?.name ?? '')
        .join(' ')
        .toLowerCase();
      return (
        ch.name.toLowerCase().includes(trimmed) ||
        ch.description.toLowerCase().includes(trimmed) ||
        memberNames.includes(trimmed)
      );
    });
  }, [channels, query, minionMap]);

  const filteredMinions = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return minions;
    return minions.filter((minion) => {
      const roleName = roleMap.get(minion.roleId)?.name ?? '';
      return (
        minion.name.toLowerCase().includes(trimmed) ||
        roleName.toLowerCase().includes(trimmed)
      );
    });
  }, [minions, query, roleMap]);

  const handleSelectMinion = useCallback(
    (id: string) => {
      const chat = useChatStore.getState();
      const main = chat.threadsByMinionId[id]?.find((thread) => thread.isMain);
      const pendingThread = waiting.byMinion.get(id);
      const target =
        pendingThread ??
        (id !== useMinionsStore.getState().selectedMinionId ? main?.id : undefined);
      if (target) {
        if (target in chat.messagesByThreadId) {
          useChatStore.setState({
            activeThreadIdByMinionId: { ...chat.activeThreadIdByMinionId, [id]: target },
          });
        } else {
          void chat.selectThread(id, target).catch(() => {});
        }
      }
      selectChannel(null);
      selectMinion(id);
      onSelectMinion?.(id);
    },
    [onSelectMinion, selectChannel, selectMinion, waiting],
  );

  const handleSelectChannel = useCallback(
    (id: string) => {
      selectChannel(id);
      onSelectChannel?.(id);
    },
    [onSelectChannel, selectChannel],
  );

  const handleOpenTeam = () => {
    if (activeWorkspace !== null) {
      onOpenTeam?.();
    } else if (isCollapsed) {
      toggleCollapse();
    }
  };

  const toggleSearch = () => {
    setSearchOpen(!searchOpen);
    if (searchOpen) setQuery('');
    requestAnimationFrame(() => {
      if (searchOpen) searchButtonRef.current?.focus();
      else searchInputRef.current?.focus();
    });
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>(
      'button[data-minion-item="true"]',
    );
    if (!buttons || buttons.length === 0) return;
    const currentIndex = Array.from(buttons).findIndex(
      (btn) => btn === document.activeElement,
    );
    if (currentIndex === -1) return;
    event.preventDefault();
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = (currentIndex + delta + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
  };

  const railBtnBase =
    'relative w-full flex flex-col items-center justify-center gap-0.5 min-[900px]:gap-1 rounded-md py-1 min-[900px]:py-1.5 transition-colors duration-fast ease-out select-none';

  return (
    <aside
      aria-label="Team sidebar"
      data-list-collapsed={isCollapsed ? 'true' : 'false'}
      className="shrink-0 h-full flex select-none"
    >
      {/* Primary Section Rail — 72px desktop / 60px compact */}
      <nav
        aria-label="Primary navigation"
        className="w-rail shrink-0 h-full flex flex-col items-center px-0.5 min-[900px]:px-1 py-1.5 min-[900px]:py-2.5 gap-0.5 min-[900px]:gap-1 bg-rail border-r border-border-subtle"
      >
        {/* Expand button when team list is collapsed */}
        {isCollapsed &&
        activeWorkspace !== 'calendar' &&
        activeWorkspace !== 'crm' &&
        activeWorkspace !== 'library' &&
        activeWorkspace !== 'apps' &&
        activeWorkspace !== 'providers' &&
        activeWorkspace !== 'usage' ? (
          <IconButton
            ref={expandBtnRef}
            aria-label="Expand team list"
            aria-expanded="false"
            title="Expand team list"
            size="sm"
            onClick={toggleCollapse}
            className="mb-0.5"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        ) : onOpenMuse ? (
          <button
            type="button"
            data-testid="switch-to-muse-rail"
            aria-label="M Muse — Switch to Simple Mode"
            title="Switch to M Muse (Simple Mode)"
            onClick={onOpenMuse}
            className="mb-0.5 flex h-6 w-6 min-[900px]:h-7 min-[900px]:w-7 items-center justify-center rounded-full border border-border-subtle bg-surface hover:border-border-strong hover:bg-hover transition-colors duration-fast"
          >
            <span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />
          </button>
        ) : (
          <div
            aria-hidden="true"
            className="mb-0.5 flex h-6 w-6 min-[900px]:h-7 min-[900px]:w-7 items-center justify-center rounded-full border border-border-subtle bg-surface"
          >
            <span className="h-2 w-2 rounded-full bg-danger" />
          </div>
        )}

        <button
          type="button"
          aria-label="Team"
          aria-current={activeWorkspace === null ? 'page' : undefined}
          onClick={handleOpenTeam}
          className={cn(
            railBtnBase,
            activeWorkspace === null
              ? 'bg-accent text-accent-fg'
              : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
          )}
        >
          <MessageSquare className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
          <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
            Team
          </span>
          {pendingApprovals.length > 0 && activeWorkspace !== null ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-2 top-1.5 h-2 w-2 rounded-full bg-danger ring-2 ring-rail"
            />
          ) : null}
        </button>

        {onOpenBriefing ? (
          <button
            type="button"
            aria-label="Briefing — Open Morning Briefing"
            aria-description={
              briefingUnreadCount > 0 ? `${briefingUnreadCount} unread updates` : undefined
            }
            aria-current={activeWorkspace === 'briefing' ? 'page' : undefined}
            onClick={onOpenBriefing}
            className={cn(
              railBtnBase,
              activeWorkspace === 'briefing'
                ? 'bg-accent text-accent-fg'
                : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <Sun className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
            <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
              Briefing
            </span>
            {briefingUnreadCount > 0 ? (
              <span
                aria-label={`${briefingUnreadCount} unread briefing updates`}
                className="pointer-events-none absolute right-1 min-[900px]:right-1.5 top-1 inline-flex min-w-[15px] h-[15px] items-center justify-center rounded-full bg-danger px-1 font-mono text-[9.5px] font-bold leading-none text-white"
              >
                {briefingUnreadCount > 9 ? '9+' : briefingUnreadCount}
              </span>
            ) : null}
          </button>
        ) : null}

        {onOpenCalendar ? (
          <button
            type="button"
            aria-label="Calendar — Open Calendar"
            aria-current={activeWorkspace === 'calendar' ? 'page' : undefined}
            title="Calendar"
            onClick={onOpenCalendar}
            className={cn(
              railBtnBase,
              activeWorkspace === 'calendar'
                ? 'bg-accent text-accent-fg'
                : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <CalendarDays className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
            <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
              Calendar
            </span>
          </button>
        ) : null}

        {onOpenAutomations ? (
          <button
            type="button"
            aria-label="Schedules — Open Automations"
            aria-description={`${activeAutomationsCount} active schedules`}
            aria-current={activeWorkspace === 'automations' ? 'page' : undefined}
            onClick={onOpenAutomations}
            className={cn(
              railBtnBase,
              activeWorkspace === 'automations'
                ? 'bg-accent text-accent-fg'
                : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <CalendarClock className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
            <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
              Schedules
            </span>
            {activeAutomationsCount > 0 ? (
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute right-1 min-[900px]:right-1.5 top-1 inline-flex min-w-[15px] h-[15px] items-center justify-center rounded-full px-1 font-mono text-[9.5px] font-bold leading-none border',
                  activeWorkspace === 'automations'
                    ? 'border-accent-fg/30 bg-accent-fg/15 text-accent-fg'
                    : 'border-border-strong bg-surface text-fg-primary',
                )}
              >
                {activeAutomationsCount > 9 ? '9+' : activeAutomationsCount}
              </span>
            ) : null}
          </button>
        ) : null}

        {onOpenCrm ? (
          <button
            type="button"
            aria-label="CRM — Open Contacts and Companies"
            aria-current={activeWorkspace === 'crm' ? 'page' : undefined}
            title="CRM"
            onClick={onOpenCrm}
            className={cn(
              railBtnBase,
              activeWorkspace === 'crm'
                ? 'bg-accent text-accent-fg'
                : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <Users className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
            <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
              CRM
            </span>
          </button>
        ) : null}

        {onOpenLibrary ? (
          <button
            type="button"
            aria-label="Library — Open Library"
            aria-current={activeWorkspace === 'library' ? 'page' : undefined}
            title="Library"
            onClick={onOpenLibrary}
            className={cn(
              railBtnBase,
              activeWorkspace === 'library'
                ? 'bg-accent text-accent-fg'
                : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <FolderOpen className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
            <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
              Library
            </span>
          </button>
        ) : null}

        <button
          type="button"
          aria-label="Apps — Open Connected Apps"
          aria-current={activeWorkspace === 'apps' ? 'page' : undefined}
          title="Connected Apps"
          onClick={onOpenApps}
          className={cn(
            railBtnBase,
            activeWorkspace === 'apps'
              ? 'bg-accent text-accent-fg'
              : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
          )}
        >
          <LayoutGrid className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
          <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
            Apps
          </span>
          {appNeedsAttention ? (
            <span
              aria-label={
                pendingApprovals.length > 0
                  ? `${pendingApprovals.length} pending approval`
                  : 'App needs attention'
              }
              className="pointer-events-none absolute right-2 top-1.5 h-2 w-2 rounded-full bg-danger ring-2 ring-rail"
            />
          ) : null}
        </button>

        {onOpenUsage ? (
          <button
            type="button"
            aria-label="Usage — Open Usage and History"
            aria-current={activeWorkspace === 'usage' ? 'page' : undefined}
            title="Usage and History"
            onClick={onOpenUsage}
            className={cn(
              railBtnBase,
              activeWorkspace === 'usage'
                ? 'bg-accent text-accent-fg'
                : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <BarChart3 className="h-[19px] w-[19px] shrink-0" aria-hidden="true" />
            <span className="text-[10px] min-[900px]:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
              Usage
            </span>
          </button>
        ) : null}

        <div className="flex-1" />
        <div className="w-7 h-px bg-border-subtle my-0.5" aria-hidden="true" />

        <ProfileMenu
          onOpenMuse={onOpenMuse}
          onOpenBriefing={onOpenBriefing}
          onOpenAutomations={onOpenAutomations}
          onOpenArchitect={onOpenArchitect}
          onOpenOrgChart={onOpenOrgChart}
          onOpenApps={onOpenAppsModal ?? onOpenApps}
          onOpenRoles={onOpenRoles}
          onOpenProviders={onOpenProviders}
          onOpenComputers={onOpenComputers}
          onOpenPhoneAccess={onOpenPhoneAccess}
          providerAttention={providersLoaded && !hasReadyProvider}
        />
      </nav>

      {/* Collapsible Contextual Team List — 240px desktop / 186px compact */}
      {!isCollapsed &&
      !remoteWorkspaceActive &&
      activeWorkspace !== 'calendar' &&
      activeWorkspace !== 'crm' &&
      activeWorkspace !== 'library' &&
      activeWorkspace !== 'apps' &&
      activeWorkspace !== 'providers' &&
      activeWorkspace !== 'computers' &&
      activeWorkspace !== 'phone' &&
      activeWorkspace !== 'usage' ? (
        <div
          aria-label="Team list panel"
          className="w-sidebar shrink-0 h-full flex flex-col border-r border-border-subtle bg-sidebar min-h-0 overflow-hidden"
        >
          {/* Wordmark + collapse control */}
          <header className="h-11 min-[900px]:h-12 shrink-0 px-2.5 min-[900px]:px-3 flex items-center justify-between gap-2 border-b border-border-subtle">
            <div className="flex items-center gap-2 min-w-0">
              <DotText
                text="M BOTS"
                label="M Bots"
                height={15}
                className="text-fg-primary"
              />
            </div>

            <IconButton
              ref={collapseBtnRef}
              aria-label="Collapse team list"
              aria-expanded="true"
              title="Collapse team list"
              size="sm"
              onClick={toggleCollapse}
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </header>

          {/* Search & quick team actions */}
          <div className="px-2 min-[900px]:px-2.5 py-2 shrink-0 flex items-center gap-1 border-b border-border-subtle">
            {searchOpen ? (
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    toggleSearch();
                  }
                  if (event.key === 'Enter' && filteredMinions[0]) {
                    handleSelectMinion(filteredMinions[0].id);
                  }
                }}
                placeholder="Search team…"
                aria-label="Search team"
                wrapperClassName="flex-1 min-w-0 h-7 px-2 rounded-full"
                className="text-xs"
                leadingIcon={<Search className="h-3.5 w-3.5" />}
                trailingSlot={
                  query ? (
                    <IconButton
                      aria-label="Clear search"
                      size="sm"
                      onClick={() => setQuery('')}
                      className="h-5 w-5"
                    >
                      <X className="h-3 w-3" />
                    </IconButton>
                  ) : (
                    <IconButton
                      aria-label="Close search"
                      size="sm"
                      onClick={toggleSearch}
                      className="h-5 w-5"
                    >
                      <X className="h-3 w-3" />
                    </IconButton>
                  )
                }
              />
            ) : (
              <>
                <button
                  type="button"
                  aria-label="Search team"
                  ref={searchButtonRef}
                  onClick={toggleSearch}
                  className="flex-1 min-w-0 h-7 inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-2.5 text-xs text-fg-muted hover:border-border-strong hover:text-fg-primary transition-colors duration-fast"
                >
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Search</span>
                </button>
                <IconButton
                  aria-label="Build team with Architect"
                  title="Team Architect"
                  size="sm"
                  onClick={onOpenArchitect}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                </IconButton>
                <IconButton
                  aria-label="Hire a minion"
                  title="Hire a minion"
                  size="sm"
                  variant="subtle"
                  onClick={onOpenHire}
                >
                  <Plus className="h-3.5 w-3.5" />
                </IconButton>
              </>
            )}
          </div>

          {/* Pinned minions (hidden when empty) */}
          {pinnedMinions.length > 0 ? (
            <section
              aria-label="Pinned minions"
              className="px-2 min-[900px]:px-2.5 pt-2.5 pb-2 shrink-0 border-b border-border-subtle"
            >
              <div className="px-1 mb-1.5 flex items-center justify-between font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
                <h2>Pinned</h2>
                <span>{pinnedMinions.length}</span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {pinnedMinions.map((minion) => (
                  <PinnedTile
                    key={minion.id}
                    id={minion.id}
                    name={minion.name}
                    characterId={minion.characterId}
                    paletteId={minion.paletteId}
                    selected={
                      activeWorkspace === null &&
                      selectedChannelId === null &&
                      selectedMinionId === minion.id
                    }
                    onSelect={handleSelectMinion}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Channels (shown once at least one minion exists or channels exist) */}
          {minions.length > 0 || channels.length > 0 ? (
            <section
              aria-label="Channels"
              className="px-1.5 min-[900px]:px-2 pt-2.5 pb-2 shrink-0 border-b border-border-subtle"
            >
              <div className="px-1.5 mb-1 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
                  <h2>Channels</h2>
                  <span>{filteredChannels.length}</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenNewChannel}
                  aria-label="New channel"
                  title="New team channel"
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-fg-muted hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              {filteredChannels.length > 0 ? (
                <div className="space-y-0.5 max-h-[min(9rem,22vh)] overflow-y-auto mbots-scroll">
                  {filteredChannels.map((ch) => {
                    const members = channelMembers.get(ch.id) ?? [];
                    return (
                      <ChannelRow
                        key={ch.id}
                        channel={ch}
                        members={members}
                        pending={waiting.byChannel.has(ch.id)}
                        working={Boolean(activeChannelIds[ch.id])}
                        hasDraft={Boolean(channelDrafts[ch.id]?.trim())}
                        selected={activeWorkspace === null && selectedChannelId === ch.id}
                        onSelect={handleSelectChannel}
                      />
                    );
                  })}
                </div>
              ) : !query.trim() ? (
                <button
                  type="button"
                  onClick={onOpenNewChannel}
                  className="w-full rounded-md px-2 py-1.5 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
                >
                  + Create a group channel
                </button>
              ) : null}
            </section>
          ) : null}

          {/* Team list */}
          <section aria-label="Team" className="flex-1 min-h-0 flex flex-col pt-2.5">
            <div className="px-3 mb-1.5 flex items-center justify-between gap-1.5 shrink-0">
              <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
                <h2>Team</h2>
                <span>{filteredMinions.length}</span>
              </div>
              {minions.length >= 2 ? (
                <button
                  type="button"
                  onClick={onOpenOrgChart}
                  aria-label="Open team org chart"
                  className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
                >
                  <GitFork className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">Org chart</span>
                </button>
              ) : null}
            </div>

            <div
              ref={listRef}
              onKeyDown={handleListKeyDown}
              className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-1.5 min-[900px]:px-2 pb-3 space-y-0.5"
            >
              {minions.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-fg-muted">
                  Your team will appear here.
                </p>
              ) : filteredMinions.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-fg-muted">
                  No minions match “{query}”.
                </p>
              ) : (
                filteredMinions.map((minion) => {
                  const role = roleMap.get(minion.roleId);
                  return (
                    <MinionRow
                      key={minion.id}
                      id={minion.id}
                      name={minion.name}
                      characterId={minion.characterId}
                      paletteId={minion.paletteId}
                      roleName={role?.name ?? 'Minion'}
                      subtitle={plainText(minion.lastMessagePreview ?? '')}
                      timeLabel={formatRelativeTime(minion.lastMessageAt)}
                      hasDraft={minionsWithDrafts.has(minion.id)}
                      selected={
                        activeWorkspace === null &&
                        selectedChannelId === null &&
                        selectedMinionId === minion.id
                      }
                      onSelect={handleSelectMinion}
                    />
                  );
                })
              )}
            </div>
          </section>
        </div>
      ) : null}
    </aside>
  );
}
