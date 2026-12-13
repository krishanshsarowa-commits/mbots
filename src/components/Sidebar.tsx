import { useShallow } from 'zustand/react/shallow';
import { plainText } from '../lib/ownerText';
import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Plus, Search, Sparkles, X } from 'lucide-react';
import type { Role } from '../lib/api';
import { formatRelativeTime } from '../lib/starterPrompts';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useChatStore } from '../stores/chatStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import {
  Avatar,
  IconButton,
  Input,
  ListItem,
  RoleBadge,
  type RoleTone,
  cn,
} from '../ui';
import { ProfileMenu } from './ProfileMenu';

export interface SidebarProps {
  onOpenHire: () => void;
  onOpenArchitect: () => void;
  onOpenRoles: () => void;
  onOpenProviders: () => void;
  onSelectMinion?: (id: string) => void;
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
          status={working ? 'busy' : undefined}
        />
      }
      title={name}
      badge={<RoleBadge label={roleName} tone={roleTone} />}
      subtitle={working ? 'Replying…' : subtitle}
      trailing={timeLabel || undefined}
    />
  );
});

interface PinnedTileProps {
  id: string;
  name: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  working: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}

const PinnedTile = memo(function PinnedTile({
  id,
  name,
  characterId,
  paletteId,
  working,
  selected,
  onSelect,
}: PinnedTileProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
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
        status={working ? 'busy' : undefined}
      />
      <span className="max-w-full truncate text-xs font-medium text-fg-primary">
        {name}
      </span>
    </button>
  );
});

export function Sidebar({
  onOpenHire,
  onOpenArchitect,
  onOpenRoles,
  onOpenProviders,
  onSelectMinion,
}: SidebarProps) {
  const minions = useMinionsStore((state) => state.minions);
  const selectedMinionId = useMinionsStore((state) => state.selectedMinionId);
  const selectMinion = useMinionsStore((state) => state.selectMinion);
  const roles = useRolesStore((state) => state.roles);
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
      if (main && id !== useMinionsStore.getState().selectedMinionId) {
        useChatStore.setState({
          activeThreadIdByMinionId: { ...chat.activeThreadIdByMinionId, [id]: main.id },
        });
      }
      selectMinion(id);
      onSelectMinion?.(id);
    },
    [onSelectMinion, selectMinion],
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
      <header className="h-14 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-border-subtle">
        <div className="flex items-center gap-2.5">
          <ProfileMenu
            onOpenArchitect={onOpenArchitect}
            onOpenRoles={onOpenRoles}
            onOpenProviders={onOpenProviders}
          />
          <span className="text-sm font-semibold tracking-tight text-fg-primary">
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
                  working={activeMinionIds.has(minion.id)}
                  selected={selectedMinionId === minion.id}
                  onSelect={handleSelectMinion}
                />
              ))}
            </div>
          </section>
          <div className="mx-3 border-t border-border-subtle shrink-0" />
        </>
      ) : null}

      {/* Team list */}
      <section aria-label="Team" className="flex-1 min-h-0 flex flex-col pt-2.5">
        <div className="px-4 mb-1.5 flex items-center justify-between shrink-0">
          <h2 className="text-2xs font-semibold uppercase tracking-wider text-fg-muted">
            Team
          </h2>
          <span className="text-2xs text-fg-muted">{filteredMinions.length}</span>
        </div>

        <div
          ref={listRef}
          onKeyDown={handleListKeyDown}
          className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-2 pb-3 space-y-0.5"
        >
          {minions.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-fg-muted">
              No minions hired yet. Click + to build your team.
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
                  working={activeMinionIds.has(minion.id)}
                  selected={selectedMinionId === minion.id}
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
