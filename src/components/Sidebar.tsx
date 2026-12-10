import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Plus, Search, X } from 'lucide-react';
import {
  PLACEHOLDER_PINNED,
  generatePlaceholderChats,
  type PlaceholderChatRow,
} from '../dev/placeholder';
import { useToastStore } from '../stores/toastStore';
import {
  Avatar,
  AvatarGroup,
  IconButton,
  Input,
  ListItem,
  RoleBadge,
  cn,
} from '../ui';
import { ProfileMenu } from './ProfileMenu';

export function Sidebar() {
  const showToast = useToastStore((state) => state.showToast);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const allChats = useMemo(() => generatePlaceholderChats(50), []);

  const filteredChats = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return allChats;
    return allChats.filter(
      (chat) =>
        chat.name.toLowerCase().includes(trimmed) ||
        chat.role.toLowerCase().includes(trimmed) ||
        chat.preview.toLowerCase().includes(trimmed),
    );
  }, [allChats, query]);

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
      'button[data-chat-item="true"]',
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

  const handleSelectChat = (chat: PlaceholderChatRow) => {
    setSelectedId(chat.id);
  };

  return (
    <aside
      aria-label="Minions and chats"
      className="w-sidebar shrink-0 h-full flex flex-col border-r border-border-subtle bg-sidebar select-none"
    >
      {/* Top bar */}
      <header className="h-14 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-border-subtle">
        <div className="flex items-center gap-2.5">
          <ProfileMenu />
          <span className="text-sm font-semibold tracking-tight text-fg-primary">
            M Bots
          </span>
        </div>

        <div className="flex items-center gap-1">
          <IconButton
            aria-label={searchOpen ? 'Close search' : 'Search chats'}
            aria-pressed={searchOpen}
            active={searchOpen}
            onClick={toggleSearch}
          >
            <Search className="h-4 w-4" />
          </IconButton>
          <IconButton
            aria-label="New minion or chat"
            onClick={() => showToast('Coming in the next bucket')}
          >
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
            placeholder="Search minions or roles…"
            aria-label="Search chats"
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

      {/* Pinned minions */}
      <section aria-label="Pinned minions" className="px-3 pt-3 pb-2.5 shrink-0">
        <h2 className="px-1 mb-2 text-2xs font-semibold uppercase tracking-wider text-fg-muted">
          Pinned
        </h2>
        <div className="grid grid-cols-3 gap-2">
          {PLACEHOLDER_PINNED.map((minion) => {
            const active = selectedId === minion.id;
            return (
              <button
                key={minion.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(minion.id)}
                className={cn(
                  'flex flex-col items-center gap-1.5 py-2 px-1 rounded-lg',
                  'transition-colors duration-fast ease-out',
                  active ? 'bg-active' : 'hover:bg-hover',
                )}
              >
                <Avatar
                  characterId={minion.characterId}
                  paletteId={minion.paletteId}
                  size="lg"
                  status={minion.status}
                  name={minion.name}
                />
                <span className="max-w-full truncate text-xs font-medium text-fg-primary">
                  {minion.name}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="mx-3 border-t border-border-subtle shrink-0" />

      {/* Chats list */}
      <section
        aria-label="Chats"
        className="flex-1 min-h-0 flex flex-col pt-2.5"
      >
        <div className="px-4 mb-1.5 flex items-center justify-between shrink-0">
          <h2 className="text-2xs font-semibold uppercase tracking-wider text-fg-muted">
            Chats
          </h2>
          <span className="text-2xs text-fg-muted">
            {filteredChats.length}
          </span>
        </div>

        <div
          ref={listRef}
          onKeyDown={handleListKeyDown}
          className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-2 pb-3 space-y-0.5"
        >
          {filteredChats.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-fg-muted">
              No chats match “{query}”.
            </p>
          ) : (
            filteredChats.map((chat) => (
              <ListItem
                key={chat.id}
                data-chat-item="true"
                selected={selectedId === chat.id}
                onClick={() => handleSelectChat(chat)}
                leading={
                  chat.kind === 'group' ? (
                    <AvatarGroup members={chat.members} />
                  ) : (
                    <Avatar
                      characterId={chat.characterId}
                      paletteId={chat.paletteId}
                      size="md"
                      status={chat.status}
                      name={chat.name}
                    />
                  )
                }
                title={chat.name}
                badge={<RoleBadge label={chat.role} tone={chat.roleTone} />}
                subtitle={chat.preview}
                trailing={chat.time}
              />
            ))
          )}
        </div>
      </section>
    </aside>
  );
}
