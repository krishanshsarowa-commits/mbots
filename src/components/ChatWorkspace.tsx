import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  History,
  Loader2,
  MessageSquare,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import {
  formatApiError,
  type ChatMessage,
  type Minion,
  type PermissionLevel,
  type Role,
  type ToolEvent,
} from '../lib/api';
import {
  getPermissionMeta,
  getStarterPromptsForRole,
  PERMISSION_OPTIONS,
} from '../lib/starterPrompts';
import { useChatStore } from '../stores/chatStore';
import { useMinionsStore } from '../stores/minionsStore';
import {
  PROVIDER_LABELS,
  resolveEffectiveProvider,
  useProvidersStore,
} from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, IconButton, RoleBadge, cn } from '../ui';
import { ThreadsDrawer } from './ThreadsDrawer';

const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);

const EMPTY_MESSAGES: ChatMessage[] = [];

export interface ChatWorkspaceProps {
  minion: Minion;
  role: Role | undefined;
  onOpenProfile: () => void;
  onOpenProviders: () => void;
}

interface ActivityDisclosureProps {
  thinking: string | null;
  toolEvents: ToolEvent[];
  isStreaming: boolean;
}

const ActivityDisclosure = memo(function ActivityDisclosure({
  thinking,
  toolEvents,
  isStreaming,
}: ActivityDisclosureProps) {
  const [open, setOpen] = useState(false);
  const hasThinking = Boolean(thinking && thinking.trim());
  const hasTools = toolEvents.length > 0;
  if (!hasThinking && !hasTools) return null;

  const runningCount = toolEvents.filter((t) => t.status === 'running').length;
  const label = hasTools
    ? runningCount > 0
      ? `Working (${toolEvents.length} ${toolEvents.length === 1 ? 'step' : 'steps'})…`
      : `Thought process & ${toolEvents.length} ${toolEvents.length === 1 ? 'action' : 'actions'}`
    : isStreaming
      ? 'Thinking…'
      : 'Thought process';

  return (
    <div className="mb-2 rounded-lg border border-border-subtle/80 bg-subtle/50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-left text-fg-secondary hover:text-fg-primary transition-colors duration-fast"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        )}
        {isStreaming && (runningCount > 0 || !hasTools) ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
        ) : (
          <Sparkles className="h-3 w-3 shrink-0 text-fg-muted" />
        )}
        <span className="font-medium truncate">{label}</span>
      </button>

      {open ? (
        <div className="border-t border-border-subtle/70 px-3 py-2 space-y-2">
          {hasTools ? (
            <ul className="space-y-1">
              {toolEvents.map((ev) => (
                <li key={ev.id} className="flex items-center gap-2 text-2xs text-fg-secondary">
                  {ev.status === 'running' ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
                  ) : ev.status === 'error' ? (
                    <AlertCircle className="h-3 w-3 shrink-0 text-rose-500" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <Wrench className="h-3 w-3 shrink-0 text-fg-muted" />
                  <span className="font-medium text-fg-primary">{ev.name}</span>
                  {ev.summary && ev.summary !== ev.name ? (
                    <span className="truncate text-fg-muted">{ev.summary}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {hasThinking ? (
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-fg-muted">
              {thinking}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

interface MessageRowProps {
  message: ChatMessage;
  minion: Minion;
  onRetry?: () => void;
  onOpenProviders: () => void;
}

const MessageRow = memo(function MessageRow({
  message,
  minion,
  onRetry,
  onOpenProviders,
}: MessageRowProps) {
  const isUser = message.role === 'user';
  const isStreaming = message.status === 'streaming';
  const providerLabel = message.providerId ? PROVIDER_LABELS[message.providerId] : null;

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-accent px-4 py-2.5 text-sm leading-relaxed text-white shadow-xs whitespace-pre-wrap break-words">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      <Avatar
        characterId={minion.characterId}
        paletteId={minion.paletteId}
        size="sm"
        name={minion.name}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1 max-w-[88%]">
        <div className="mb-1 flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-fg-primary">{minion.name}</span>
          {providerLabel ? (
            <span className="text-2xs text-fg-muted">
              {providerLabel}
              {message.modelId ? ` · ${message.modelId}` : ''}
            </span>
          ) : null}
          {message.status === 'stopped' ? (
            <span className="rounded bg-subtle px-1.5 py-0.5 text-2xs font-medium text-fg-muted">
              Stopped
            </span>
          ) : null}
        </div>

        <ActivityDisclosure
          thinking={message.thinking}
          toolEvents={message.toolEvents}
          isStreaming={isStreaming}
        />

        {message.content ? (
          <div className="rounded-2xl rounded-tl-sm border border-border-subtle bg-surface px-4 py-3 shadow-xs">
            <Suspense
              fallback={
                <p className="text-sm leading-relaxed text-fg-primary whitespace-pre-wrap">
                  {message.content}
                </p>
              }
            >
              <MarkdownContent content={message.content} />
            </Suspense>
            {isStreaming ? (
              <span
                className="mt-1 inline-block h-2 w-2 rounded-full bg-accent animate-pulse"
                aria-label="Generating reply"
              />
            ) : null}
          </div>
        ) : isStreaming ? (
          <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-sm border border-border-subtle bg-surface px-4 py-2.5 text-xs text-fg-muted shadow-xs">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            <span>{minion.name} is thinking…</span>
          </div>
        ) : null}

        {message.status === 'error' ? (
          <div
            role="alert"
            className="mt-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-fg-primary space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
              <p className="leading-relaxed">
                {message.errorText ?? 'Unable to complete this reply.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {onRetry ? (
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry</span>
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={onOpenProviders}>
                AI Providers
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
});

export function ChatWorkspace({
  minion,
  role,
  onOpenProfile,
  onOpenProviders,
}: ChatWorkspaceProps) {
  const threads = useChatStore((state) => state.threadsByMinionId[minion.id]);
  const activeThreadId = useChatStore(
    (state) => state.activeThreadIdByMinionId[minion.id],
  );
  const messages = useChatStore((state) =>
    activeThreadId ? (state.messagesByThreadId[activeThreadId] ?? EMPTY_MESSAGES) : EMPTY_MESSAGES,
  );
  const hasMore = useChatStore((state) =>
    activeThreadId ? Boolean(state.hasMoreByThreadId[activeThreadId]) : false,
  );
  const loadingOlder = useChatStore(
    (state) => activeThreadId !== undefined && state.loadingOlderThreadId === activeThreadId,
  );
  const isThreadStreaming = useChatStore((state) =>
    activeThreadId ? Boolean(state.streamingByThreadId[activeThreadId]) : false,
  );
  const loadThreads = useChatStore((state) => state.loadThreads);
  const loadOlderMessages = useChatStore((state) => state.loadOlderMessages);
  const selectThread = useChatStore((state) => state.selectThread);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const stopGeneration = useChatStore((state) => state.stopGeneration);

  const setPermission = useMinionsStore((state) => state.setPermission);
  const providers = useProvidersStore((state) => state.providers);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const defaultProviderId = useProvidersStore((state) => state.defaultProviderId);
  const defaultModels = useProvidersStore((state) => state.defaultModels);
  const bannerDismissed = useProvidersStore((state) => state.bannerDismissed);
  const dismissBanner = useProvidersStore((state) => state.dismissBanner);
  const showToast = useToastStore((state) => state.showToast);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [permMenuOpen, setPermMenuOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const permMenuRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const activeThread = useMemo(
    () => (threads ?? []).find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId],
  );
  const mainThread = useMemo(
    () => (threads ?? []).find((t) => t.isMain) ?? null,
    [threads],
  );

  const effectiveProvider = useMemo(
    () =>
      resolveEffectiveProvider(minion, providers, defaultProviderId, defaultModels),
    [minion, providers, defaultProviderId, defaultModels],
  );

  const readyProviderCount = useMemo(
    () => providers.filter((p) => p.ready).length,
    [providers],
  );

  const permMeta = getPermissionMeta(minion.permissionLevel);
  const starterPrompts = useMemo(
    () => getStarterPromptsForRole(role?.id),
    [role?.id],
  );

  useEffect(() => {
    setPermMenuOpen(false);
    void loadThreads(minion.id).catch((err) => {
      showToast(formatApiError(err));
    });
  }, [minion.id, loadThreads, showToast]);

  // Close permission dropdown on outside click or Escape
  useEffect(() => {
    if (!permMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (permMenuRef.current && !permMenuRef.current.contains(ev.target as Node)) {
        setPermMenuOpen(false);
      }
    };
    const onKeyDown = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape') setPermMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [permMenuOpen]);

  // Auto-grow composer height cleanly up to 160px
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  // Stick to bottom when new messages or streaming chunks arrive if user hasn't scrolled up
  const lastMsgContentLen = messages[messages.length - 1]?.content.length ?? 0;
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !stickToBottomRef.current) return;
    container.scrollTop = container.scrollHeight;
  }, [messages.length, lastMsgContentLen, activeThreadId]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 80;
  };

  const handleSendText = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || sending || isThreadStreaming) return;

      let targetThreadId = activeThreadId;
      if (!targetThreadId) {
        const loaded = await loadThreads(minion.id);
        targetThreadId = loaded.find((t) => t.isMain)?.id ?? loaded[0]?.id;
      }
      if (!targetThreadId) return;

      setSending(true);
      stickToBottomRef.current = true;
      try {
        await sendMessage(minion.id, targetThreadId, trimmed);
        setDraft('');
      } catch (err) {
        showToast(formatApiError(err));
      } finally {
        setSending(false);
      }
    },
    [activeThreadId, isThreadStreaming, loadThreads, minion.id, sendMessage, sending, showToast],
  );

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handleSendText(draft);
    }
  };

  const handleStop = async () => {
    if (!activeThreadId) return;
    try {
      await stopGeneration(activeThreadId);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleChangePermission = async (level: PermissionLevel) => {
    setPermMenuOpen(false);
    if (level === minion.permissionLevel) return;
    try {
      await setPermission(minion.id, level);
      showToast(`${minion.name} set to ${getPermissionMeta(level).label}`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const showSetupBanner =
    providersLoaded && readyProviderCount === 0 && !bannerDismissed;

  const sideThreadCount = Math.max(0, (threads?.length ?? 1) - 1);

  return (
    <div className="flex-1 min-w-0 h-full flex overflow-hidden bg-canvas">
      <main
        aria-label={`Chat with ${minion.name}`}
        className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      >
        {/* Top chat header */}
        <header className="h-14 shrink-0 px-4 flex items-center justify-between gap-2 border-b border-border-subtle bg-surface/75">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar
              characterId={minion.characterId}
              paletteId={minion.paletteId}
              size="sm"
              name={minion.name}
              status={isThreadStreaming ? 'busy' : undefined}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-fg-primary truncate">
                  {minion.name}
                </h1>
                {role ? <RoleBadge label={role.name} tone={role.tone} /> : null}
              </div>
              {activeThread && !activeThread.isMain ? (
                <div className="flex items-center gap-1.5 text-2xs text-fg-muted">
                  <span className="truncate">Thread: {activeThread.title}</span>
                  {mainThread ? (
                    <button
                      type="button"
                      onClick={() => void selectThread(minion.id, mainThread.id)}
                      className="shrink-0 text-accent hover:underline"
                    >
                      Back to Main
                    </button>
                  ) : null}
                </div>
              ) : role ? (
                <p className="text-2xs text-fg-muted truncate">{role.purpose}</p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Permission switcher */}
            <div ref={permMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={permMenuOpen}
                aria-label={`Permission level: ${permMeta.label}`}
                onClick={() => setPermMenuOpen((prev) => !prev)}
                className={cn(
                  'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors duration-fast',
                  minion.permissionLevel === 'full'
                    ? 'border-border-subtle bg-surface text-fg-secondary hover:bg-hover hover:text-fg-primary'
                    : minion.permissionLevel === 'auto_edits'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
                )}
              >
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden md:inline">{permMeta.shortLabel}</span>
                <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
              </button>

              {permMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Permission level"
                  className="absolute right-0 top-10 z-40 w-64 rounded-xl border border-border-subtle bg-surface p-1.5 shadow-lg"
                >
                  <div className="px-2.5 py-1.5 text-2xs font-semibold uppercase tracking-wider text-fg-muted">
                    Autonomy for {minion.name}
                  </div>
                  {PERMISSION_OPTIONS.map((opt) => {
                    const active = minion.permissionLevel === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => void handleChangePermission(opt.value)}
                        className={cn(
                          'w-full rounded-lg px-2.5 py-2 text-left transition-colors duration-fast',
                          active ? 'bg-active' : 'hover:bg-hover',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-fg-primary">
                            {opt.label}
                          </span>
                          {active ? (
                            <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-2xs leading-snug text-fg-muted">
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {/* Effective CLI provider pill (hidden when Threads drawer narrows the header) */}
            {!threadsOpen ? (
              <button
                type="button"
                onClick={onOpenProviders}
                title="Configure AI Providers"
                className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-border-subtle bg-surface text-xs text-fg-secondary hover:bg-hover hover:text-fg-primary transition-colors duration-fast"
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    effectiveProvider.ready ? 'bg-emerald-500' : 'bg-amber-500',
                  )}
                />
                <Cpu className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                <span className="max-w-[110px] truncate">{effectiveProvider.providerName}</span>
              </button>
            ) : null}

            {/* Threads toggle */}
            <Button
              variant={threadsOpen ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setThreadsOpen((prev) => !prev)}
              aria-pressed={threadsOpen}
              aria-label="Toggle threads"
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span className={cn('hidden sm:inline', threadsOpen && 'hidden lg:inline')}>
                Threads
              </span>
              {sideThreadCount > 0 ? (
                <span className="rounded-full bg-subtle px-1.5 py-0.2 text-2xs font-semibold text-fg-secondary">
                  {sideThreadCount + 1}
                </span>
              ) : null}
            </Button>

            {/* Minion profile / settings */}
            <Button
              variant="secondary"
              size="sm"
              onClick={onOpenProfile}
              aria-label={`Open ${minion.name} profile`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className={cn(threadsOpen && 'hidden xl:inline')}>Profile</span>
            </Button>
          </div>
        </header>

        {/* First-run no-CLI banner */}
        {showSetupBanner ? (
          <div className="shrink-0 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0 text-xs text-fg-primary">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate">
                Connect OpenCode, Claude Code, Codex, or Antigravity to start chatting with{' '}
                <strong>{minion.name}</strong>.
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button variant="primary" size="sm" onClick={onOpenProviders}>
                Set up AI Providers
              </Button>
              <IconButton
                aria-label="Dismiss setup banner"
                size="sm"
                onClick={dismissBanner}
              >
                <X className="h-3.5 w-3.5" />
              </IconButton>
            </div>
          </div>
        ) : null}

        {/* Messages scroll region */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto mbots-scroll px-4 sm:px-6 py-5"
        >
          <div className="max-w-3xl mx-auto">
            {hasMore && activeThreadId ? (
              <div className="mb-4 flex justify-center">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void loadOlderMessages(activeThreadId)}
                  disabled={loadingOlder}
                >
                  <History className="h-3.5 w-3.5" />
                  <span>{loadingOlder ? 'Loading…' : 'Load earlier messages'}</span>
                </Button>
              </div>
            ) : null}

            {messages.length === 0 ? (
              <div className="py-10 flex flex-col items-center text-center">
                <Avatar
                  characterId={minion.characterId}
                  paletteId={minion.paletteId}
                  size="xl"
                  name={minion.name}
                  className="mb-4 shadow-sm"
                />
                <h2 className="text-lg font-semibold tracking-tight text-fg-primary">
                  Start talking with {minion.name}
                </h2>
                <p className="mt-1 max-w-md text-sm text-fg-secondary">
                  {role?.purpose ?? 'Ask a question or hand over a task to get started.'}
                </p>

                <div className="mt-6 grid w-full max-w-xl grid-cols-1 gap-2">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSendText(prompt)}
                      disabled={sending || isThreadStreaming}
                      className="rounded-xl border border-border-subtle bg-surface px-4 py-3 text-left text-xs font-medium text-fg-primary shadow-xs hover:border-accent/40 hover:bg-hover transition-colors duration-fast"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((msg, idx) => {
                  let retryHandler: (() => void) | undefined;
                  if (msg.status === 'error' && msg.role === 'assistant') {
                    const prevUser = [...messages.slice(0, idx)]
                      .reverse()
                      .find((m) => m.role === 'user');
                    if (prevUser) {
                      retryHandler = () => void handleSendText(prevUser.content);
                    }
                  }
                  return (
                    <MessageRow
                      key={msg.id}
                      message={msg}
                      minion={minion}
                      onRetry={retryHandler}
                      onOpenProviders={onOpenProviders}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Composer */}
        <footer className="shrink-0 border-t border-border-subtle bg-surface/65 px-4 sm:px-6 py-3">
          <div className="max-w-3xl mx-auto">
            <div className="flex items-end gap-2 rounded-2xl border border-border-subtle bg-surface p-2 shadow-xs focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
              <textarea
                ref={composerRef}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={`Message ${minion.name}…`}
                aria-label={`Message ${minion.name}`}
                disabled={sending}
                className="flex-1 max-h-40 resize-none bg-transparent px-2 py-1.5 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted focus:outline-none"
              />
              {isThreadStreaming ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => void handleStop()}
                  aria-label="Stop generating"
                  className="shrink-0 rounded-xl"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop</span>
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleSendText(draft)}
                  disabled={!draft.trim() || sending}
                  aria-label="Send message"
                  className="shrink-0 rounded-xl"
                >
                  <ArrowUp className="h-4 w-4" />
                  <span>Send</span>
                </Button>
              )}
            </div>
            <div className="mt-1.5 flex items-center justify-between px-1 text-2xs text-fg-muted">
              <span>Press Enter to send, Shift+Enter for a new line</span>
              <span>
                {effectiveProvider.providerName}
                {effectiveProvider.modelId ? ` · ${effectiveProvider.modelId}` : ''} ·{' '}
                {permMeta.shortLabel}
              </span>
            </div>
          </div>
        </footer>
      </main>

      <ThreadsDrawer
        minionId={minion.id}
        minionName={minion.name}
        open={threadsOpen}
        onClose={() => setThreadsOpen(false)}
      />
    </div>
  );
}
