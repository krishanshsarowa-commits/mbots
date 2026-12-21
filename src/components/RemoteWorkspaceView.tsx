import { useMemo, useState, type KeyboardEvent } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Laptop,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import { platformLabel, scopeLabel } from '../lib/computersApi';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useComputersStore } from '../stores/computersStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, IndustrialBackdrop, RoleBadge, cn } from '../ui';

export interface RemoteWorkspaceViewProps {
  onOpenComputers: () => void;
  onReturnToLocal: () => void;
}

function formatMessageTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function RemoteWorkspaceView({
  onOpenComputers,
  onReturnToLocal,
}: RemoteWorkspaceViewProps) {
  const overview = useComputersStore((s) => s.overview);
  const remoteSnapshot = useComputersStore((s) => s.remoteSnapshot);
  const selectedMinionId = useComputersStore((s) => s.remoteSelectedMinionId);
  const selectedThreadByMinionId = useComputersStore((s) => s.remoteSelectedThreadByMinionId);
  const messagesByThreadId = useComputersStore((s) => s.remoteMessagesByThreadId);
  const draftsByMinionId = useComputersStore((s) => s.remoteDraftsByMinionId);
  const loadingMessages = useComputersStore((s) => s.loadingRemoteMessages);

  const selectRemoteMinion = useComputersStore((s) => s.selectRemoteMinion);
  const selectRemoteThread = useComputersStore((s) => s.selectRemoteThread);
  const loadRemoteMessages = useComputersStore((s) => s.loadRemoteMessages);
  const sendRemoteMessage = useComputersStore((s) => s.sendRemoteMessage);
  const setRemoteDraft = useComputersStore((s) => s.setRemoteDraft);
  const disconnectHome = useComputersStore((s) => s.disconnectHome);
  const connectToHome = useComputersStore((s) => s.connectToHome);
  const returnToLocal = useComputersStore((s) => s.returnToLocal);
  const showToast = useToastStore((s) => s.showToast);

  const [sending, setSending] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [narrowShowList, setNarrowShowList] = useState(false);

  const activeHome = overview?.activeHome ?? null;
  const rolesById = useMemo(
    () => new Map((remoteSnapshot?.roles ?? []).map((r) => [r.id, r])),
    [remoteSnapshot?.roles],
  );
  const minions = useMemo(() => remoteSnapshot?.minions ?? [], [remoteSnapshot?.minions]);
  const selectedMinion = useMemo(
    () => minions.find((m) => m.id === selectedMinionId) ?? minions[0] ?? null,
    [minions, selectedMinionId],
  );
  const threads = useMemo(
    () => (selectedMinion ? remoteSnapshot?.threadsByMinion[selectedMinion.id] ?? [] : []),
    [remoteSnapshot?.threadsByMinion, selectedMinion],
  );
  const selectedThreadId = selectedMinion
    ? selectedThreadByMinionId[selectedMinion.id] ?? threads[0]?.id ?? null
    : null;
  const messages = selectedThreadId ? messagesByThreadId[selectedThreadId] ?? [] : [];
  const draft = selectedMinion ? draftsByMinionId[selectedMinion.id] ?? '' : '';

  const isConnected = activeHome?.status === 'connected';
  const isOffline = activeHome?.status === 'offline';
  const isRevoked = activeHome?.status === 'revoked';
  const canWrite = isConnected && remoteSnapshot?.scope === 'workspace_read_write';

  const handleDisconnect = async () => {
    try {
      await disconnectHome('Disconnected from Home computer. Unsent local drafts are preserved.');
      showToast('Disconnected from Home. Your unsent draft stays safe locally.');
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleReconnect = async () => {
    if (!activeHome) return;
    setReconnecting(true);
    try {
      await connectToHome(activeHome.homeDeviceId);
      showToast(`Reconnected to ${activeHome.homeName} and synced latest messages.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setReconnecting(false);
    }
  };

  const handleSwitchLocal = async () => {
    await returnToLocal();
    onReturnToLocal();
  };

  const handleSend = async () => {
    if (!selectedMinion || !selectedThreadId || !draft.trim() || !canWrite) return;
    setSending(true);
    try {
      await sendRemoteMessage(selectedThreadId, selectedMinion.id, draft.trim());
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSending(false);
    }
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canWrite && draft.trim() && !sending) {
        void handleSend();
      }
    }
  };

  if (!remoteSnapshot) {
    return null;
  }

  return (
    <main
      aria-label={`Shared Home workspace on ${remoteSnapshot.homeName}`}
      data-testid="remote-workspace-view"
      className="relative flex-1 min-w-0 h-full flex flex-col bg-canvas text-fg-primary overflow-hidden"
    >
      {/* Persistent Connection Status Bar */}
      <header
        data-testid="remote-workspace-banner"
        className={cn(
          'shrink-0 border-b px-3 min-[900px]:px-4 py-2 flex flex-wrap items-center justify-between gap-2',
          isRevoked
            ? 'border-danger-border bg-danger-subtle text-danger-ink'
            : isOffline
              ? 'border-border-strong bg-surface-2 text-fg-primary'
              : 'border-border-subtle bg-surface text-fg-primary',
        )}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            data-testid="remote-connection-pill"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold',
              isConnected
                ? 'border-fg-primary bg-fg-primary text-canvas'
                : isRevoked
                  ? 'border-danger-border bg-canvas text-danger-ink'
                  : 'border-border-strong bg-canvas text-fg-primary',
            )}
          >
            {isConnected ? (
              <Wifi className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : isRevoked ? (
              <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
            )}
            <span>
              {isConnected
                ? 'Connected · LAN'
                : isRevoked
                  ? 'Access revoked'
                  : 'Home offline'}
            </span>
          </span>

          <span className="text-xs font-semibold truncate">
            Home: {remoteSnapshot.homeName} ({platformLabel(remoteSnapshot.homePlatform)})
          </span>
          <span className="hidden md:inline font-mono text-[10.5px] text-fg-secondary">
            {scopeLabel(remoteSnapshot.scope)} · {remoteSnapshot.homeFingerprint}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isConnected ? (
            <>
              {selectedThreadId ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={loadingMessages}
                  onClick={() => void loadRemoteMessages(selectedThreadId)}
                >
                  <RefreshCw
                    className={cn('h-3.5 w-3.5', loadingMessages ? 'motion-safe:animate-spin' : '')}
                    aria-hidden="true"
                  />
                  <span>Sync</span>
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                data-testid="remote-disconnect-btn"
                onClick={() => void handleDisconnect()}
              >
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Disconnect</span>
              </Button>
            </>
          ) : isOffline ? (
            <Button
              variant="action"
              size="sm"
              data-testid="remote-reconnect-btn"
              disabled={reconnecting}
              onClick={() => void handleReconnect()}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', reconnecting ? 'motion-safe:animate-spin' : '')}
                aria-hidden="true"
              />
              <span>{reconnecting ? 'Reconnecting…' : 'Reconnect'}</span>
            </Button>
          ) : null}

          <Button variant="secondary" size="sm" onClick={onOpenComputers}>
            <Laptop className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Computers</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            data-testid="remote-switch-local-btn"
            onClick={() => void handleSwitchLocal()}
          >
            <span>Local</span>
          </Button>
        </div>
      </header>

      {/* Main Split: Home Bots List + Shared Conversation */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        <IndustrialBackdrop />

        {/* Shared Bot List */}
        <aside
          aria-label="Home workspace bots"
          data-testid="remote-bot-list"
          className={cn(
            'relative z-10 w-full min-[820px]:w-[240px] shrink-0 h-full overflow-y-auto mbots-scroll border-r border-border-subtle bg-surface/92 p-2 space-y-1',
            selectedMinion && !narrowShowList ? 'hidden min-[820px]:block' : 'block',
          )}
        >
          <div className="px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
            Home bots ({minions.length})
          </div>
          {minions.map((m) => {
            const active = selectedMinion?.id === m.id;
            const role = rolesById.get(m.roleId);
            const hasDraft = Boolean(draftsByMinionId[m.id]?.trim());
            return (
              <button
                key={m.id}
                type="button"
                data-remote-bot={m.id}
                onClick={() => {
                  setNarrowShowList(false);
                  void selectRemoteMinion(m.id);
                }}
                className={cn(
                  'w-full rounded-xl border px-2.5 py-2 text-left transition-colors duration-fast flex items-center gap-2.5',
                  active
                    ? 'border-fg-primary bg-surface-2 shadow-xs'
                    : 'border-transparent hover:bg-hover',
                )}
              >
                <Avatar
                  characterId={m.characterId as MinionCharacterId}
                  paletteId={m.paletteId as MinionPaletteId}
                  size="sm"
                  staticFace
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-fg-primary truncate">
                      {m.name}
                    </span>
                    {hasDraft ? (
                      <span className="rounded-full border border-border-strong px-1.5 py-px font-mono text-[9.5px] font-semibold text-fg-primary">
                        Draft
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-fg-secondary truncate">
                    {m.lastMessagePreview || role?.name || m.roleId}
                  </p>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Shared Conversation Area */}
        <section
          aria-label="Shared conversation"
          data-testid="remote-conversation-pane"
          className={cn(
            'relative z-10 flex-1 min-w-0 h-full flex flex-col overflow-hidden',
            selectedMinion && !narrowShowList ? 'flex' : 'hidden min-[820px]:flex',
          )}
        >
          {isRevoked ? (
            <div
              data-testid="remote-revoked-lock"
              className="flex-1 p-6 flex items-center justify-center"
            >
              <div className="max-w-md w-full rounded-2xl border border-danger-border bg-surface p-6 text-center space-y-3">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-danger-border bg-danger-subtle text-danger-ink">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="text-sm font-semibold text-fg-primary">
                  Access revoked by {remoteSnapshot.homeName}
                </h2>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {activeHome?.statusReason ||
                    'This computer can no longer open the Home workspace. Generate a new pairing invite on Home if you want to reconnect.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button variant="action" size="sm" onClick={onOpenComputers}>
                    Open Computers
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void handleSwitchLocal()}>
                    Return to Local
                  </Button>
                </div>
              </div>
            </div>
          ) : !selectedMinion ? (
            <div className="flex-1 flex items-center justify-center p-6 text-xs text-fg-secondary">
              Select a bot from {remoteSnapshot.homeName} to inspect its conversation.
            </div>
          ) : (
            <>
              {/* Bot & Thread Header */}
              <div className="shrink-0 border-b border-border-subtle bg-surface/95 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setNarrowShowList(true)}
                    className="min-[820px]:hidden"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Bots</span>
                  </Button>
                  <Avatar
                    characterId={selectedMinion.characterId as MinionCharacterId}
                    paletteId={selectedMinion.paletteId as MinionPaletteId}
                    size="sm"
                    staticFace
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-fg-primary truncate">
                        {selectedMinion.name}
                      </h2>
                      <RoleBadge
                        label={rolesById.get(selectedMinion.roleId)?.name ?? selectedMinion.roleId}
                        tone={rolesById.get(selectedMinion.roleId)?.tone}
                      />
                    </div>
                  </div>
                </div>

                {threads.length > 1 ? (
                  <select
                    aria-label="Shared conversation thread"
                    value={selectedThreadId ?? ''}
                    onChange={(e) => void selectRemoteThread(selectedMinion.id, e.target.value)}
                    className="h-7 max-w-[200px] rounded-full border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                  >
                    {threads.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>

              {/* Offline Draft Preservation Notice */}
              {isOffline ? (
                <div
                  role="status"
                  data-testid="remote-offline-notice"
                  className="shrink-0 border-b border-border-strong bg-surface-2 px-4 py-2 text-xs text-fg-primary flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    Shared workspace unavailable while <strong>{remoteSnapshot.homeName}</strong> is
                    offline. Your unsent draft below is preserved locally.
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={reconnecting}
                    onClick={() => void handleReconnect()}
                  >
                    Reconnect
                  </Button>
                </div>
              ) : null}

              {/* Message Feed */}
              <div
                data-testid="remote-message-list"
                className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-4 py-4 space-y-3"
              >
                {loadingMessages && messages.length === 0 ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-fg-secondary">
                    <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                    <span>Loading shared conversation…</span>
                  </div>
                ) : messages.length === 0 ? (
                  <p className="py-12 text-center text-xs text-fg-secondary">
                    No messages in this shared thread yet.
                  </p>
                ) : (
                  messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    return (
                      <div
                        key={msg.id}
                        data-remote-message={msg.id}
                        className={cn(
                          'flex flex-col max-w-[82%] space-y-1',
                          isUser ? 'ml-auto items-end' : 'mr-auto items-start',
                        )}
                      >
                        <div
                          className={cn(
                            'rounded-2xl border px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words',
                            isUser
                              ? 'border-fg-primary bg-fg-primary text-canvas'
                              : 'border-border-subtle bg-surface text-fg-primary',
                          )}
                        >
                          {msg.content}
                        </div>
                        <span className="px-1 font-mono text-[10px] text-fg-secondary">
                          {isUser ? 'You' : selectedMinion.name} · {formatMessageTime(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Shared Composer (Drafts preserved across disconnect & reconnect!) */}
              <div className="shrink-0 border-t border-border-subtle bg-surface/95 p-3">
                <div className="rounded-xl border border-border-strong bg-canvas p-2 flex items-end gap-2">
                  <textarea
                    rows={2}
                    data-testid="remote-composer-input"
                    aria-label={`Message ${selectedMinion.name} on ${remoteSnapshot.homeName}`}
                    value={draft}
                    onChange={(e) => setRemoteDraft(selectedMinion.id, e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder={
                      isOffline
                        ? 'Home offline — keep typing, your draft stays saved locally…'
                        : remoteSnapshot.scope === 'workspace_read'
                          ? 'This paired computer has read-only access.'
                          : `Add a note to ${selectedMinion.name} on ${remoteSnapshot.homeName}…`
                    }
                    className="flex-1 min-w-0 resize-none bg-transparent px-1.5 py-1 text-xs text-fg-primary placeholder:text-fg-muted focus:outline-none"
                  />
                  <Button
                    variant="action"
                    size="sm"
                    data-testid="remote-send-btn"
                    disabled={!canWrite || !draft.trim() || sending}
                    onClick={() => void handleSend()}
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isOffline ? 'Offline' : sending ? 'Sending…' : 'Send'}</span>
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
