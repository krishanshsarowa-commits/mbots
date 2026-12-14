import { useShallow } from 'zustand/react/shallow';
import { plainText } from '../lib/ownerText';
import { useState, type FormEvent } from 'react';
import {
  Check,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { formatApiError, type Thread } from '../lib/api';
import { formatRelativeTime } from '../lib/starterPrompts';
import { useChatStore } from '../stores/chatStore';
import { useToastStore } from '../stores/toastStore';
import { Button, IconButton, Input, cn } from '../ui';

export interface ThreadsDrawerProps {
  minionId: string;
  minionName: string;
  open: boolean;
  onClose: () => void;
}

const EMPTY_THREADS: Thread[] = [];

export function ThreadsDrawer({
  minionId,
  minionName,
  open,
  onClose,
}: ThreadsDrawerProps) {
  const threads = useChatStore((state) => state.threadsByMinionId[minionId] ?? EMPTY_THREADS);
  const activeThreadId = useChatStore(
    (state) => state.activeThreadIdByMinionId[minionId],
  );
  const streamingIds = useChatStore(useShallow((state) => Object.keys(state.streamingByThreadId)));
  const selectThread = useChatStore((state) => state.selectThread);
  const createThread = useChatStore((state) => state.createThread);
  const renameThread = useChatStore((state) => state.renameThread);
  const deleteThread = useChatStore((state) => state.deleteThread);
  const showToast = useToastStore((state) => state.showToast);

  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (!open) return null;

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title || creating) return;
    setCreating(true);
    try {
      await createThread(minionId, title);
      setNewTitle('');
      if (window.innerWidth <= 1040) onClose();
      showToast(`Started thread "${plainText(title)}"`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setCreating(false);
    }
  };

  const handleRenameSubmit = async (thread: Thread) => {
    const clean = editTitle.trim();
    if (!clean || clean === thread.title) {
      setEditingId(null);
      return;
    }
    try {
      await renameThread(minionId, thread.id, clean);
      setEditingId(null);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleDelete = async (thread: Thread) => {
    try {
      await deleteThread(minionId, thread.id);
      setConfirmDeleteId(null);
      showToast(`Deleted "${plainText(thread.title)}"`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  return (
    <aside
      aria-label={`${minionName} threads`}
      className="w-64 shrink-0 h-full border-l border-border-subtle bg-sidebar flex flex-col overflow-hidden max-[1040px]:absolute max-[1040px]:right-0 max-[1040px]:z-30 max-[1040px]:shadow-lg"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        if (editingId) setEditingId(null);
        else if (confirmDeleteId) setConfirmDeleteId(null);
        else onClose();
      }}
    >
      <div className="h-14 shrink-0 px-3.5 flex items-center justify-between border-b border-border-subtle">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-fg-primary truncate">Threads</h2>
          <p className="text-2xs text-fg-muted truncate">
            Separate topics with {minionName}
          </p>
        </div>
        <IconButton aria-label="Close threads panel" size="sm" onClick={onClose}>
          <X className="h-4 w-4" />
        </IconButton>
      </div>

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="p-3 border-b border-border-subtle flex items-center gap-1.5 shrink-0"
      >
        <Input
          autoFocus
          wrapperClassName="min-w-0 flex-1"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="New thread topic…"
          aria-label="New thread title"
          maxLength={80}
        />
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={!newTitle.trim() || creating}
          aria-label="Create thread"
          className="shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </form>

      <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll p-2 space-y-1">
        {threads.map((thread) => {
          const isActive = thread.id === activeThreadId;
          const isStreaming = streamingIds.includes(thread.id);
          const isEditing = editingId === thread.id;
          const isConfirmingDelete = confirmDeleteId === thread.id;

          if (isEditing) {
            return (
              <div
                key={thread.id}
                className="flex items-center gap-1 rounded-md border border-accent bg-surface p-1.5"
              >
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleRenameSubmit(thread);
                    if (e.key === 'Escape') setEditingId(null);
                  }}
                  autoFocus
                  maxLength={80}
                  aria-label="Edit thread title"
                  className="min-w-0 flex-1 bg-transparent px-1 text-xs text-fg-primary focus:outline-none"
                />
                <IconButton
                  aria-label="Save thread title"
                  size="sm"
                  onClick={() => void handleRenameSubmit(thread)}
                >
                  <Check className="h-3.5 w-3.5" />
                </IconButton>
                <IconButton
                  aria-label="Cancel rename"
                  size="sm"
                  onClick={() => setEditingId(null)}
                >
                  <X className="h-3.5 w-3.5" />
                </IconButton>
              </div>
            );
          }

          return (
            <div
              key={thread.id}
              className={cn(
                'group rounded-lg border transition-colors duration-fast',
                isActive
                  ? 'border-accent/30 bg-active'
                  : 'border-transparent hover:bg-hover',
              )}
            >
              <div className="flex items-center gap-1.5 px-2.5 py-2">
                <button
                  type="button"
                  onClick={() => {
                    void selectThread(minionId, thread.id)
                      .then(() => { if (window.innerWidth <= 1040) onClose(); })
                      .catch((err) => showToast(formatApiError(err)));
                  }}
                  aria-current={isActive ? 'true' : undefined}
                  title={plainText(thread.title)}
                  className="min-w-0 flex-1 text-left flex items-start gap-2"
                >
                  <MessageSquare
                    className={cn(
                      'mt-0.5 h-3.5 w-3.5 shrink-0',
                      isActive ? 'text-accent' : 'text-fg-muted',
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-fg-primary">
                        {plainText(thread.title)}
                      </span>
                      {isStreaming ? (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-fg-primary motion-safe:animate-pulse"
                          aria-label="Replying"
                        />
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-2xs text-fg-muted">
                      {thread.messageCount === 0
                        ? 'No messages yet'
                        : `${thread.messageCount} ${thread.messageCount === 1 ? 'message' : 'messages'}`}
                      {thread.updatedAt ? ` · ${formatRelativeTime(thread.updatedAt)}` : ''}
                    </p>
                  </div>
                </button>

                {!thread.isMain && !isConfirmingDelete ? (
                  <div className="flex items-center opacity-70 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <IconButton
                      aria-label={`Rename ${plainText(thread.title)}`}
                      size="sm"
                      onClick={() => {
                        setEditingId(thread.id);
                        setEditTitle(plainText(thread.title));
                        setConfirmDeleteId(null);
                      }}
                    >
                      <Pencil className="h-3 w-3" />
                    </IconButton>
                    <IconButton
                      aria-label={`Delete ${plainText(thread.title)}`}
                      size="sm"
                      onClick={() => setConfirmDeleteId(thread.id)}
                    >
                      <Trash2 className="h-3 w-3 text-danger-ink" />
                    </IconButton>
                  </div>
                ) : null}
              </div>

              {isConfirmingDelete ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-2.5 py-2 text-xs">
                  <span className="text-fg-secondary">Delete this thread and all its messages?</span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void handleDelete(thread)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
