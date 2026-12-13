import { useShallow } from 'zustand/react/shallow';
import { plainText } from '../lib/ownerText';
import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarClock, GitFork, Hash, Plug, Plus, Search, Sparkles, Sun, X } from 'lucide-react';
import type { Channel, Minion, Role } from '../lib/api';
import { formatRelativeTime } from '../lib/starterPrompts';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useAppsStore } from '../stores/appsStore';
import { useScheduleCounts } from '../stores/scheduleCounts';
import { useChannelsStore } from '../stores/channelsStore';
import { useChatStore } from '../stores/chatStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import {
  Avatar,
  AvatarGroup,
  IconButton,
  Input,
  ListItem,
  RoleBadge,
  type RoleTone,
  cn,
} from '../ui';
import { ProfileMenu } from './ProfileMenu';

export interface SidebarProps {
  activeWorkspace?: 'briefing' | 'automations' | null;
  onOpenBriefing?: () => void;
  onOpenAutomations?: () => void;
  onOpenHire: () => void;
  onOpenArchitect: () => void;
  onOpenOrgChart: () => void;
  onOpenApps: () => void;
  onOpenNewChannel: () => void;
  onOpenRoles: () => void;
  onOpenProviders: () => void;
  onSelectMinion?: (id: string) => void;
  onSelectChannel?: (id: string) => void;
}

function ApprovalIndicator() {
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-300">
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-500" />
      Needs approval
    </span>
  );
}

interface MinionRowProps {
  id: string;
  name: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  roleName: string;
  roleTone: RoleTone;
  subtitle: string;
  timeLabel: string;
  working: boolean;
  pending: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}

const MinionRow = memo(function MinionRow({
  id,
  name,
  characterId,
  paletteId,
  roleName,
  roleTone,
  subtitle,
  timeLabel,
  working,
  pending,
  selected,
  onSelect,
}: MinionRowProps) {
  return (
    <ListItem
      data-minion-item="true"
      selected={selected}
      onClick={() => onSelect(id)}
      leading={
        <Avatar
          characterId={characterId}
          paletteId={paletteId}
          size="md"
          name={name}
          status={pending || working ? 'busy' : undefined}
        />
      }
      title={name}
      badge={pending ? undefined : <RoleBadge label={roleName} tone={roleTone} />}
      subtitle={pending ? roleName : working ? 'Replying…' : subtitle}
      trailing={pending ? <ApprovalIndicator /> : timeLabel || undefined}
    />
  );
});

interface PinnedTileProps {
  id: string;
  name: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  working: boolean;
  pending: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}

const PinnedTile = memo(function PinnedTile({
  id,
  name,
  characterId,
  paletteId,
  working,
  pending,
  selected,
  onSelect,
}: PinnedTileProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={pending ? name + ', needs approval' : name}
      onClick={() => onSelect(id)}
      className={cn(
        'flex flex-col items-center gap-1.5 py-2 px-1 rounded-lg',
        'transition-colors duration-fast ease-out',
        selected ? 'bg-active' : 'hover:bg-hover',
      )}
    >
      <Avatar
        characterId={characterId}
        paletteId={paletteId}
        size="lg"
        name={name}
        status={pending || working ? 'busy' : undefined}
      />
      <span className="max-w-full truncate text-xs font-medium text-fg-primary">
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
  selected: boolean;
  onSelect: (id: string) => void;
}

const ChannelRow = memo(function ChannelRow({
  channel,
  members,
  working,
  pending,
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
          <AvatarGroup members={members} busy={working} />
        ) : (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-subtle text-fg-muted">
            <Hash className="h-4 w-4" aria-hidden="true" />
          </span>
        )
      }
      title={`#${channel.name}`}
      badge={<span className="shrink-0 rounded-full bg-surface px-1.5 text-2xs text-fg-secondary">{members.length}</span>}
      subtitle={pending ? 'Waiting for you' : subtitle}
      trailing={pending ? <ApprovalIndicator /> : formatRelativeTime(channel.lastMessageAt) || undefined}
    />
  );
});

export function Sidebar({
  activeWorkspace = null,
  onOpenBriefing,
  onOpenAutomations,
  onOpenHire,
  onOpenArchitect,
  onOpenOrgChart,
  onOpenApps,
  onOpenNewChannel,
  onOpenRoles,
  onOpenProviders,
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
  const roles = useRolesStore((state) => state.roles);
  const pendingApprovals = useAppsStore((state) => state.pendingApprovals);
  const { active: activeAutomationsCount, unread: briefingUnreadRuns } = useScheduleCounts();
  const briefingUnreadCount = briefingUnreadRuns + pendingApprovals.length;
  // Delegated requests belong to the manager's conversation.
  const threads = useChatStore((state) => state.threadsByMinionId);
  const waiting = useMemo(() => {
    const byMinion = new Map<string, string>();
    const byChannel = new Set<string>();
    for (const card of pendingApprovals) {
      if (card.channelId) byChannel.add(card.channelId);
      else if (card.threadId) {
        const owner = Object.values(threads).flat().find((t) => t.id === card.threadId)?.minionId ?? card.minionId;
        if (owner && !byMinion.has(owner)) byMinion.set(owner, card.threadId);
      }
    }
    return { byMinion, byChannel };
  }, [pendingApprovals, threads]);
  const activeMinionIds = useChatStore(useShallow((state) =>
    new Set(Object.values(state.streamingByThreadId).map((buffer) => buffer.minionId)),
  ));

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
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

  const channelMembers = useMemo(() => new Map(channels.map((channel) => [
    channel.id,
    channel.memberIds.map((id) => minionMap.get(id)).filter((m): m is Minion => Boolean(m)),
  ])), [channels, minionMap]);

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
      const target = waiting.byMinion.get(id) ??
        (id !== useMinionsStore.getState().selectedMinionId ? main?.id : undefined);
      if (target) {
        useChatStore.setState({
          activeThreadIdByMinionId: { ...chat.activeThreadIdByMinionId, [id]: target },
        });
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

  const toggleSearch = () => {
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        requestAnimationFrame(() => searchInputRef.current?.focus());
      } else {
        setQuery('');
      }
      return next;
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

  return (
    <aside
      aria-label="Team sidebar"
      className="w-sidebar shrink-0 h-full flex flex-col border-r border-border-subtle bg-sidebar select-none"
    >
      {/* Top bar */}
      <header className="h-14 shrink-0 px-2 lg:px-3 flex items-center justify-between gap-1 border-b border-border-subtle">
        <div className="flex items-center gap-2.5">
          <ProfileMenu
            onOpenBriefing={onOpenBriefing}
            onOpenAutomations={onOpenAutomations}
            onOpenArchitect={onOpenArchitect}
            onOpenOrgChart={onOpenOrgChart}
            onOpenApps={onOpenApps}
            onOpenRoles={onOpenRoles}
            onOpenProviders={onOpenProviders}
          />
          <span className="whitespace-nowrap text-sm font-semibold tracking-tight text-fg-primary">
            M Bots
          </span>
        </div>

        <div className="flex items-center gap-1">
          <IconButton
            aria-label={searchOpen ? 'Close search' : 'Search team'}
            aria-pressed={searchOpen}
            active={searchOpen}
            onClick={toggleSearch}
          >
            <Search className="h-4 w-4" />
          </IconButton>
          <div className="relative">
            <IconButton
              aria-label="Open Connected Apps"
              title="Connected Apps"
              onClick={onOpenApps}
            >
              <Plug className="h-4 w-4" />
            </IconButton>
            {pendingApprovals.length > 0 ? (
              <span
                aria-label={`${pendingApprovals.length} pending approval`}
                className="pointer-events-none absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-sidebar"
              />
            ) : null}
          </div>
          <IconButton
            aria-label="Build team with Architect"
            title="Team Architect"
            onClick={onOpenArchitect}
          >
            <Sparkles className="h-4 w-4" />
          </IconButton>
          <IconButton aria-label="Hire a minion" title="Hire a minion" onClick={onOpenHire}>
            <Plus className="h-4 w-4" />
          </IconButton>
        </div>
      </header>

      {/* Morning Briefing & Automations quick switch */}
      {onOpenBriefing || onOpenAutomations ? (
        <div className="px-2.5 py-2 shrink-0 grid grid-cols-[0.85fr_1.15fr] lg:grid-cols-2 gap-1.5 border-b border-border-subtle">
          {onOpenBriefing ? (
            <button
              type="button"
              aria-label="Open Morning Briefing"
              aria-description={briefingUnreadCount ? `${briefingUnreadCount} unread updates` : undefined}
              aria-pressed={activeWorkspace === 'briefing'}
              onClick={onOpenBriefing}
              className={cn(
                'relative flex items-center justify-center gap-1 lg:gap-1.5 rounded-lg border px-1 lg:px-2 py-1.5 text-xs font-medium transition-colors duration-fast',
                activeWorkspace === 'briefing'
                  ? 'border-accent/40 bg-accent-subtle text-accent dark:text-indigo-300'
                  : 'border-border-subtle bg-surface/80 text-fg-secondary hover:bg-hover hover:text-fg-primary',
              )}
            >
              <Sun className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
              <span className="truncate">Briefing</span>
              {briefingUnreadCount > 0 ? (
                <span
                  aria-label={`${briefingUnreadCount} unread briefing updates`}
                  className="inline-flex min-w-[16px] items-center justify-center rounded-full bg-amber-200 px-1 text-[10px] font-semibold leading-4 text-amber-950 dark:bg-amber-400"
                >
                  {briefingUnreadCount > 9 ? '9+' : briefingUnreadCount}
                </span>
              ) : null}
            </button>
          ) : null}
          {onOpenAutomations ? (
            <button
              type="button"
              aria-label="Open Automations"
              aria-description={`${activeAutomationsCount} active schedules`}
              aria-pressed={activeWorkspace === 'automations'}
              onClick={onOpenAutomations}
              className={cn(
                'flex items-center justify-center gap-1 lg:gap-1.5 rounded-lg border px-1 lg:px-2 py-1.5 text-xs font-medium transition-colors duration-fast',
                activeWorkspace === 'automations'
                  ? 'border-accent/40 bg-accent-subtle text-accent dark:text-indigo-300'
                  : 'border-border-subtle bg-surface/80 text-fg-secondary hover:bg-hover hover:text-fg-primary',
              )}
            >
              <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Automations</span>
              {activeAutomationsCount > 0 ? (
                <span className="inline-flex min-w-[16px] items-center justify-center rounded-full bg-emerald-500/15 px-1 text-[10px] font-semibold leading-4 text-emerald-700 dark:text-emerald-300">
                  {activeAutomationsCount > 9 ? '9+' : activeAutomationsCount}
                </span>
              ) : null}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Expandable search filter */}
      {searchOpen ? (
        <div className="px-3 pt-2.5 pb-1 shrink-0">
          <Input
            ref={searchInputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearchOpen(false);
                setQuery('');
              }
              if (event.key === 'Enter' && filteredMinions[0]) handleSelectMinion(filteredMinions[0].id);
            }}
            placeholder="Search minions or roles…"
            aria-label="Search team"
            leadingIcon={<Search className="h-3.5 w-3.5" />}
            trailingSlot={
              query ? (
                <IconButton
                  aria-label="Clear search"
                  size="sm"
                  onClick={() => setQuery('')}
                >
                  <X className="h-3 w-3" />
                </IconButton>
              ) : null
            }
          />
        </div>
      ) : null}

      {/* Pinned minions (hidden when empty) */}
      {pinnedMinions.length > 0 ? (
        <>
          <section aria-label="Pinned minions" className="px-3 pt-3 pb-2.5 shrink-0">
            <h2 className="px-1 mb-2 text-2xs font-semibold uppercase tracking-wider text-fg-muted">
              Pinned
            </h2>
            <div className="grid grid-cols-3 gap-2">
              {pinnedMinions.map((minion) => (
                <PinnedTile
                  key={minion.id}
                  id={minion.id}
                  name={minion.name}
                  characterId={minion.characterId}
                  paletteId={minion.paletteId}
                  pending={waiting.byMinion.has(minion.id)}
                  working={activeMinionIds.has(minion.id)}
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
          <div className="mx-3 border-t border-border-subtle shrink-0" />
        </>
      ) : null}

      {/* Channels (shown once at least one minion exists or channels exist) */}
      {minions.length > 0 || channels.length > 0 ? (
        <section aria-label="Channels" className="px-2 pt-2.5 pb-1 shrink-0">
          <div className="px-2 mb-1 flex items-center justify-between gap-2">
            <h2 className="text-2xs font-semibold uppercase tracking-wider text-fg-muted">
              Channels
            </h2>
            <button
              type="button"
              onClick={onOpenNewChannel}
              aria-label="New channel"
              title="New team channel"
              className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          {filteredChannels.length > 0 ? (
            <div className="space-y-0.5 max-h-[min(10rem,23vh)] overflow-y-auto mbots-scroll">
              {filteredChannels.map((ch) => {
                const members = channelMembers.get(ch.id) ?? [];
                return (
                  <ChannelRow
                    key={ch.id}
                    channel={ch}
                    members={members}
                    pending={waiting.byChannel.has(ch.id)}
                    working={Boolean(activeChannelIds[ch.id])}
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
              className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
            >
              + Create a group channel
            </button>
          ) : null}
          <div className="mx-1 mt-2 border-t border-border-subtle" />
        </section>
      ) : null}

      {/* Team list */}
      <section aria-label="Team" className="flex-1 min-h-0 flex flex-col pt-2.5">
        <div className="px-4 mb-1.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="text-2xs font-semibold uppercase tracking-wider text-fg-muted">
              Team
            </h2>
            <span className="text-2xs text-fg-muted">{filteredMinions.length}</span>
          </div>
          {minions.length >= 2 ? (
            <button
              type="button"
              onClick={onOpenOrgChart}
              aria-label="Open team org chart"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
            >
              <GitFork className="h-3 w-3" aria-hidden="true" />
              <span>Org chart</span>
            </button>
          ) : null}
        </div>

        <div
          ref={listRef}
          onKeyDown={handleListKeyDown}
          className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-2 pb-3 space-y-0.5"
        >
          {minions.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-fg-muted">
              Your team will appear here.
            </p>
          ) : filteredMinions.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-fg-muted">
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
                  roleTone={role?.tone ?? 'neutral'}
                  subtitle={plainText(minion.lastMessagePreview ?? role?.purpose ?? '')}
                  timeLabel={formatRelativeTime(minion.lastMessageAt)}
                  pending={waiting.byMinion.has(minion.id)}
                  working={activeMinionIds.has(minion.id)}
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
    </aside>
  );
}
