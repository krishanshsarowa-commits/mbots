import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  AtSign,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Hash,
  History,
  Loader2,
  Pencil,
  ShieldAlert,
  Sparkles,
  Square,
  Users,
  Wand2,
  Wrench,
} from 'lucide-react';
import {
  formatApiError,
  type ActionApproval,
  type Channel,
  type ChannelMessage,
  type Minion,
  type Role,
  type ToolEvent,
} from '../lib/api';
import { plainText } from '../lib/ownerText';
import type { BotExpression } from '../minions';
import { useAppsStore } from '../stores/appsStore';
import { DismissBotAlert } from './DismissBotAlert';
import { useBotActivityStore } from '../stores/botActivityStore';
import { useChannelsStore } from '../stores/channelsStore';
import { useMinionsStore } from '../stores/minionsStore';
import { PROVIDER_LABELS, useProvidersStore } from '../stores/providersStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, AvatarGroup, Button, IndustrialBackdrop, RoleBadge, cn } from '../ui';
import { ActionApprovalCard } from './ActionApprovalCard';

const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);

const EMPTY_CHANNEL_MESSAGES: ChannelMessage[] = [];
const EMPTY_CHANNEL_APPROVALS: ActionApproval[] = [];

function ChannelAvatarBadge({ members }: { members: Minion[] }) {
  if (members.length === 0) {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-subtle text-fg-muted">
        <Hash className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  return <AvatarGroup members={members} />;
}

interface ChannelActivityProps {
  thinking: string | null;
  toolEvents: ToolEvent[];
  isThinking: boolean;
}

const ChannelActivityDisclosure = memo(function ChannelActivityDisclosure({
  thinking,
  toolEvents,
  isThinking,
}: ChannelActivityProps) {
  const [open, setOpen] = useState(false);
  const hasThinking = Boolean(thinking && thinking.trim());
  const hasTools = toolEvents.length > 0;
  if (!hasThinking && !hasTools) return null;

  return (
    <div className="mb-1 w-fit max-w-full rounded-lg text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-md px-1 py-1 text-left text-fg-secondary hover:bg-subtle hover:text-fg-primary"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
        )}
        {isThinking ? (
          <Loader2 className="h-3 w-3 motion-safe:animate-spin text-fg-primary" />
        ) : (
          <Sparkles className="h-3 w-3 text-fg-muted" />
        )}
        <span className="font-medium">
          {hasTools ? `Activity (${toolEvents.length})` : isThinking ? 'Thinking…' : 'Thought process'}
        </span>
      </button>
      {open ? (
        <div className="max-h-48 overflow-y-auto mbots-scroll rounded-md bg-subtle px-3 py-2 space-y-1.5">
          {hasTools ? (
            <ul className="space-y-1">
              {toolEvents.map((ev) => (
                <li key={ev.id} className="flex items-center gap-1.5 text-2xs text-fg-secondary">
                  {ev.status === 'running' ? (
                    <Loader2 className="h-3 w-3 motion-safe:animate-spin text-fg-primary" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3 text-fg-primary" />
                  )}
                  <Wrench className="h-3 w-3 text-fg-muted" />
                  <span className="font-medium text-fg-primary">{plainText(ev.name)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {hasThinking ? (
            <p className="whitespace-pre-wrap text-xs text-fg-muted">{plainText(thinking ?? '')}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

interface ChannelMessageRowProps {
  message: ChannelMessage;
  roleToneMap: Map<string, Role>;
  hasPendingApproval: boolean;
  onOpenProviders: () => void;
  onOpenLibraryItem?: (itemId: string) => void;
}

const ChannelMessageRow = memo(function ChannelMessageRow({
  message,
  roleToneMap,
  hasPendingApproval,
  onOpenProviders,
  onOpenLibraryItem,
}: ChannelMessageRowProps) {
  const isStreaming = message.status === 'streaming';
  const livePhase = useBotActivityStore((state) =>
    isStreaming ? state.messagePhaseById[message.id] : undefined,
  );

  if (message.senderType === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-[17px] rounded-br-[4px] bg-accent px-4 py-2.5 text-sm leading-relaxed text-accent-fg shadow-xs whitespace-pre-wrap break-words">
          {plainText(message.content)}
        </div>
      </div>
    );
  }

  const providerLabel = message.providerId ? PROVIDER_LABELS[message.providerId] : null;
  const matchedRole = message.senderRoleName
    ? roleToneMap.get(message.senderRoleName.toLowerCase())
    : undefined;
  const messageExpression: BotExpression = isStreaming
    ? hasPendingApproval
      ? 'waiting'
      : livePhase === 'thinking'
        ? 'thinking'
        : 'working'
    : message.status === 'error'
      ? 'error'
      : 'idle';

  return (
    <div className="flex items-start gap-3">
      <Avatar
        characterId={message.senderCharacterId ?? 'cobalt'}
        paletteId={message.senderPaletteId ?? 'amber'}
        expression={messageExpression}
        staticFace={!isStreaming || hasPendingApproval}
        size="sm"
        name={message.senderName}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1 max-w-[88%]">
        <div className="mb-1 flex items-center gap-2 flex-wrap">
          <span className="text-sm font-semibold text-fg-primary">{message.senderName}</span>
          {message.senderRoleName ? (
            <RoleBadge
              label={message.senderRoleName}
              tone={matchedRole?.tone ?? 'neutral'}
            />
          ) : null}
          {message.handoffFromName ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-subtle px-2 py-0.5 text-xs font-semibold text-fg-primary">
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Handed off from {message.handoffFromName}</span>
            </span>
          ) : null}
          {message.selectionMode === 'auto' ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
              <Wand2 className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Auto</span>
            </span>
          ) : null}
          {providerLabel ? (
            <span className="text-2xs text-fg-muted">
              {providerLabel}
              {message.modelId ? ` · ${message.modelId}` : ''}
            </span>
          ) : null}
          {message.fallbackState === 'used_backup' ? (
            <span className="rounded-full border border-border-strong bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-fg-primary">
              Used backup
            </span>
          ) : message.fallbackState === 'used_auto_fallback' ? (
            <span className="rounded-full border border-border-strong bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-fg-primary">
              Auto fallback
            </span>
          ) : message.fallbackState === 'blocked_after_action' ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-1.5 py-0.5 text-[10px] font-semibold text-danger-ink">
              <ShieldAlert className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Stopped — no automatic retry</span>
            </span>
          ) : null}
          {message.status === 'stopped' ? (
            <span className="rounded bg-subtle px-1.5 py-0.5 text-2xs font-medium text-fg-muted">
              Stopped
            </span>
          ) : null}
        </div>

        {message.selectionReason ? (
          <p className="mb-1.5 text-2xs text-fg-secondary leading-snug">
            {plainText(message.selectionReason)}
          </p>
        ) : null}

        {message.fallbackReason &&
        (message.fallbackState === 'used_backup' ||
          message.fallbackState === 'used_auto_fallback') ? (
          <p
            role="status"
            className="mb-1.5 rounded-md border border-border-subtle bg-surface-2 px-2.5 py-1 text-2xs text-fg-secondary"
          >
            {plainText(message.fallbackReason)}
          </p>
        ) : null}

        <ChannelActivityDisclosure
          thinking={message.thinking}
          toolEvents={message.toolEvents}
          isThinking={messageExpression === 'thinking'}
        />

        {message.content ? (
          <div className={cn('rounded-lg border border-border-subtle bg-surface px-4 py-3 shadow-xs',
            message.handoffFromName && 'border-l-[3px] border-l-fg-primary')}>
            <Suspense
              fallback={
                <p className="text-sm leading-relaxed text-fg-primary whitespace-pre-wrap">
                  {plainText(message.content)}
                </p>
              }
            >
              <MarkdownContent content={message.content} />
            </Suspense>
            {isStreaming ? (
              <span
                className="mt-1 inline-block h-2 w-2 rounded-full bg-fg-primary motion-safe:animate-pulse"
                aria-label="Generating reply"
              />
            ) : message.knowledgeCitations && message.knowledgeCitations.length > 0 ? (
              <div
                data-testid="knowledge-citations"
                className="mt-2 pt-2 border-t border-border-subtle/70 flex flex-wrap items-center gap-1.5"
              >
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-fg-muted">
                  Sources used:
                </span>
                {message.knowledgeCitations.map((cite) => {
                  const verLabel = cite.restoredFromVersion
                    ? `v${cite.versionNumber} (from v${cite.restoredFromVersion})`
                    : `v${cite.versionNumber}`;
                  return (
                    <button
                      key={`${cite.itemId}:v${cite.versionNumber}`}
                      type="button"
                      onClick={() => onOpenLibraryItem?.(cite.itemId)}
                      title={`Open ${cite.title} (${cite.filename}) · ${verLabel} in Library`}
                      className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover transition-colors duration-fast"
                    >
                      <FileText className="h-3 w-3 shrink-0 text-fg-muted" aria-hidden="true" />
                      <span className="truncate max-w-[180px]">{cite.title}</span>
                      <span className="font-mono text-[10px] text-fg-secondary shrink-0">
                        {verLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : isStreaming ? (
          <div className="inline-flex items-center gap-2 rounded-lg border border-border-subtle bg-surface px-4 py-2.5 text-xs text-fg-muted shadow-xs">
            <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-fg-primary" />
            <span>{message.senderName} is replying…</span>
          </div>
        ) : null}

        {message.status === 'error' ? (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-danger-border bg-danger-subtle p-3 text-xs text-fg-primary flex items-center justify-between gap-2 flex-wrap"
          >
            <div className="space-y-1 min-w-0">
              {message.fallbackState === 'blocked_after_action' ? (
                <div className="flex items-center gap-1.5 font-semibold text-danger-ink">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Stopped — no automatic retry</span>
                </div>
              ) : null}
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-ink" />
                <span>
                  {plainText(
                    message.fallbackState === 'blocked_after_action'
                      ? (message.fallbackReason ??
                          message.errorText ??
                          'Stopped after an action started. Review before retrying manually.')
                      : (message.errorText ?? 'Unable to complete this reply.'),
                  )}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" onClick={onOpenProviders}>
                AI Providers
              </Button>
              <DismissBotAlert minionId={message.senderMinionId} alertId={message.id} />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
});

interface MentionCandidate {
  id: string;
  insertText: string;
  label: string;
  subtitle: string;
  minion?: Minion;
  role?: Role;
}

export interface ChannelWorkspaceProps {
  channel: Channel;
  onEditChannel: (channel: Channel) => void;
  onOpenProviders: (accountId?: string | null) => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onManageApprovalPermissions?: (approval: ActionApproval) => void;
}

export function ChannelWorkspace({
  channel,
  onEditChannel,
  onOpenProviders,
  onOpenLibraryItem,
  onManageApprovalPermissions,
}: ChannelWorkspaceProps) {
  const allMinions = useMinionsStore((state) => state.minions);
  const roles = useRolesStore((state) => state.roles);
  const providers = useProvidersStore((state) => state.providers);
  const accounts = useProvidersStore((state) => state.accounts);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const hasReadyProvider = useMemo(
    () =>
      accounts.length > 0
        ? accounts.some((a) => a.enabled && a.ready)
        : providers.some((p) => p.ready),
    [accounts, providers],
  );
  const showToast = useToastStore((state) => state.showToast);

  const messages = useChannelsStore(
    (state) => state.messagesByChannelId[channel.id] ?? EMPTY_CHANNEL_MESSAGES,
  );
  const pageReady = useChannelsStore((state) => Boolean(state.messagesByChannelId[channel.id]));
  const hasMore = useChannelsStore((state) => Boolean(state.hasMoreByChannelId[channel.id]));
  const loadingOlder = useChannelsStore((state) => Boolean(state.loadingOlder[channel.id]));
  const isActive = useChannelsStore((state) => Boolean(state.activeChannelIds[channel.id]));
  const draft = useChannelsStore((state) => state.drafts[channel.id] ?? '');
  const setDraft = useChannelsStore((state) => state.setDraft);
  const loadChannelMessages = useChannelsStore((state) => state.loadChannelMessages);
  const loadOlderChannelMessages = useChannelsStore((state) => state.loadOlderChannelMessages);
  const sendChannelMessage = useChannelsStore((state) => state.sendChannelMessage);
  const stopChannelGeneration = useChannelsStore((state) => state.stopChannelGeneration);
  const channelApprovals = useAppsStore(
    (state) => state.approvalsByChannelId[channel.id] ?? EMPTY_CHANNEL_APPROVALS,
  );
  const loadChannelApprovals = useAppsStore((state) => state.loadChannelApprovals);
  const approvalsByMessageId = useMemo(() => {
    const map = new Map<string, ActionApproval[]>();
    for (const card of channelApprovals) {
      if (!card.messageId) continue;
      const list = map.get(card.messageId) ?? [];
      list.push(card);
      map.set(card.messageId, list);
    }
    return map;
  }, [channelApprovals]);
  const unlinkedChannelApprovals = useMemo(() => {
    const ids = new Set(messages.map((m) => m.id));
    return channelApprovals.filter((card) => !card.messageId || !ids.has(card.messageId));
  }, [channelApprovals, messages]);

  const [sending, setSending] = useState(false);
  const [showLatest, setShowLatest] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<{ start: number; end: number; text: string } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);

  const listId = useId();
  const activeOption = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);
  const historyAnchor = useRef<{ top: number; height: number } | null>(null);

  const roleMap = useMemo(() => {
    const map = new Map<string, Role>();
    for (const r of roles) map.set(r.id, r);
    return map;
  }, [roles]);

  const roleByNameLower = useMemo(() => {
    const map = new Map<string, Role>();
    for (const r of roles) map.set(r.name.toLowerCase(), r);
    return map;
  }, [roles]);

  const members = useMemo(
    () =>
      channel.memberIds
        .map((id) => allMinions.find((m) => m.id === id))
        .filter((m): m is Minion => Boolean(m)),
    [allMinions, channel.memberIds],
  );

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    if (!mentionQuery) return [];
    const q = mentionQuery.text.toLowerCase();
    const list: MentionCandidate[] = [];
    if ('team'.startsWith(q) || q === '') {
      list.push({
        id: '__team__',
        insertText: 'team',
        label: '@team',
        subtitle: 'Ask everyone in this channel to reply',
      });
    }
    for (const m of members) {
      const role = roleMap.get(m.roleId);
      if (
        !q ||
        m.name.toLowerCase().includes(q) ||
        (role?.name.toLowerCase().includes(q) ?? false)
      ) {
        list.push({
          id: m.id,
          insertText: m.name,
          label: `@${m.name}`,
          subtitle: role?.name ?? 'Teammate',
          minion: m,
          role,
        });
      }
    }
    return list;
  }, [mentionQuery, members, roleMap]);

  const mentionOpen = Boolean(mentionQuery && mentionCandidates.length);
  useLayoutEffect(() => {
    if (mentionOpen) activeOption.current?.scrollIntoView?.({ block: 'nearest' });
  }, [mentionIndex, mentionOpen, mentionCandidates]);

  useEffect(() => {
    void loadChannelMessages(channel.id).catch((err) => showToast(formatApiError(err)));
    void loadChannelApprovals(channel.id).catch(() => {});
  }, [channel.id, loadChannelApprovals, loadChannelMessages, showToast]);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  const jumpToLatest = useCallback(() => {
    stickToBottomRef.current = true;
    setShowLatest(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    jumpToLatest();
  }, [channel.id, jumpToLatest]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const anchor = historyAnchor.current;
    if (anchor && !loadingOlder) {
      el.scrollTop = anchor.top + el.scrollHeight - anchor.height;
      historyAnchor.current = null;
    } else if (stickToBottomRef.current && messages.length > 0) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loadingOlder, channelApprovals]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !messages.length || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current && !historyAnchor.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [messages.length]);

  const loadEarlier = async () => {
    const el = scrollRef.current;
    if (el) historyAnchor.current = { top: el.scrollTop, height: el.scrollHeight };
    try {
      await loadOlderChannelMessages(channel.id);
    } catch (error) {
      historyAnchor.current = null;
      showToast(formatApiError(error));
    }
  };

  const updateMentionFromCursor = (value: string, cursorPos: number) => {
    const before = value.slice(0, cursorPos);
    const match = before.match(/(?:^|[\s(,])@([^\s@]{0,40})$/u);
    setMentionIndex(0);
    if (match) {
      const text = match[1] ?? '';
      const atIdx = before.lastIndexOf('@');
      setMentionQuery({ start: atIdx, end: cursorPos, text });
    } else {
      setMentionQuery(null);
    }
  };

  const insertMention = (candidate: MentionCandidate) => {
    const el = composerRef.current;
    if (!mentionQuery) {
      const next = `${draft}${draft && !draft.endsWith(' ') ? ' ' : ''}@${candidate.insertText} `;
      setDraft(channel.id, next);
      requestAnimationFrame(() => el?.focus());
      return;
    }
    const prefix = draft.slice(0, mentionQuery.start);
    const suffix = draft.slice(mentionQuery.end);
    const inserted = '@' + candidate.insertText + (/^\s/.test(suffix) ? '' : ' ');
    const next = `${prefix}${inserted}${suffix}`;
    const nextPos = prefix.length + inserted.length;
    setDraft(channel.id, next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const handleSend = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || sending || isActive) return;
      if (!pageReady || !providersLoaded) return;
      if (!hasReadyProvider) {
        onOpenProviders(null);
        return;
      }
      setSending(true);
      setMentionQuery(null);
      stickToBottomRef.current = true;
      try {
        await sendChannelMessage(channel.id, trimmed);
        if (useChannelsStore.getState().drafts[channel.id] === text) {
          setDraft(channel.id, '');
        }
      } catch (err) {
        showToast(formatApiError(err));
      } finally {
        setSending(false);
      }
    },
    [channel.id, hasReadyProvider, isActive, onOpenProviders, pageReady, providersLoaded, sendChannelMessage, sending, setDraft, showToast],
  );

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (mentionOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setMentionIndex((idx) => (idx + 1) % mentionCandidates.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setMentionIndex((idx) => (idx - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (!event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
        event.preventDefault();
        const picked = mentionCandidates[mentionIndex] ?? mentionCandidates[0];
        if (picked) insertMention(picked);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
    if (
      event.key === 'Enter' && !event.shiftKey
    ) {
      event.preventDefault();
      void handleSend(draft);
    }
  };

  const starterPrompts = useMemo(() => {
    const first = members[0];
    const second = members[1];
    const prompts: string[] = [];
    if (first && second) {
      prompts.push(
        `@${first.name} map out our top 3 launch priorities this week and loop in @${second.name} for next steps`,
      );
    }
    prompts.push('@team give me a crisp 2-bullet update from each of your roles');
    if (first) {
      prompts.push(`@${first.name} what is the biggest bottleneck we should clear today?`);
    }
    return prompts;
  }, [members]);

  return (
    <main
      aria-label={`Channel #${channel.name}`}
      className="relative flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-canvas"
    >
      {/* Top channel header */}
      <header className="min-h-[48px] min-[900px]:min-h-[52px] shrink-0 px-3 min-[900px]:px-5 py-2 flex items-center justify-between gap-3 border-b border-border-subtle bg-surface">
        <div className="flex items-center gap-3 min-w-0">
          <ChannelAvatarBadge members={members} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Hash className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
              <h1 className="text-sm font-semibold tracking-tight text-fg-primary truncate">
                {channel.name}
              </h1>
              <span className="rounded-full bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-secondary shrink-0">
                {members.length} {members.length === 1 ? 'member' : 'members'}
              </span>
            </div>
            <p className="text-xs text-fg-muted truncate">
              {channel.description ||
                members.map((m) => m.name).join(', ') ||
                'No teammates in channel'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onEditChannel(channel)}
            aria-label={`Edit channel ${channel.name}`}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Edit</span>
          </Button>
        </div>
      </header>

      {/* Messages area */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        <IndustrialBackdrop />
        <div
          ref={scrollRef}
          onScroll={() => {
            const el = scrollRef.current;
            if (!el) return;
            stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            setShowLatest(!stickToBottomRef.current);
          }}
          className="relative z-10 flex-1 min-h-0 overflow-y-auto mbots-scroll approval-viewport px-2.5 min-[900px]:px-5 py-4"
        >
          <div className="max-w-3xl mx-auto">
          {hasMore ? (
            <div className="mb-4 flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadEarlier()}
                disabled={loadingOlder}
              >
                <History className="h-3.5 w-3.5" />
                <span>{loadingOlder ? 'Loading…' : 'Load earlier messages'}</span>
              </Button>
            </div>
          ) : null}

          {!pageReady ? (
            <div role="status" className="py-12 text-center text-sm text-fg-secondary">
              Opening channel…
            </div>
          ) : messages.length === 0 && unlinkedChannelApprovals.length === 0 ? (
            <div className="py-6 flex flex-col items-center text-center">
              <div className="mb-4 flex items-center justify-center">
                <ChannelAvatarBadge members={members} />
              </div>
              <h2 className="text-lg font-semibold tracking-tight text-fg-primary">
                Welcome to #{channel.name}
              </h2>
              <p className="mt-1 max-w-md text-sm text-fg-secondary">
                {channel.description ||
                  'Type @ to call on a specific teammate or @team to ask everyone. Teammates can also @mention each other to hand off work.'}
              </p>

              <div className="mt-6 grid w-full max-w-lg grid-cols-1 gap-2">
                <p className="mb-0.5 text-left text-xs font-medium text-fg-secondary">
                  Start a team conversation
                </p>
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSend(prompt)}
                    disabled={!providersLoaded || sending || isActive || members.length === 0}
                    className="group flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface px-4 py-3 text-left text-sm text-fg-primary shadow-xs hover:border-accent hover:bg-accent-subtle transition-colors duration-fast"
                  >
                    <span>{prompt}</span>
                    <ArrowUpRight
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 text-fg-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent"
                    />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((msg) => {
                const msgApprovals = approvalsByMessageId.get(msg.id) ?? EMPTY_CHANNEL_APPROVALS;
                return (
                  <div key={msg.id} className="space-y-2">
                    <ChannelMessageRow
                      message={msg}
                      roleToneMap={roleByNameLower}
                      hasPendingApproval={msgApprovals.some((a) => a.status === 'pending')}
                      onOpenProviders={() => onOpenProviders(null)}
                      onOpenLibraryItem={onOpenLibraryItem}
                    />
                    {msgApprovals.length > 0 ? (
                      <div className="lg:pl-11 space-y-2">
                        {msgApprovals.map((card) => (
                          <ActionApprovalCard
                            key={card.id}
                            approval={card}
                            onManagePermissions={onManageApprovalPermissions}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {unlinkedChannelApprovals.length > 0 ? (
                <div className="space-y-2">
                  {unlinkedChannelApprovals.map((card) => (
                    <ActionApprovalCard
                      key={card.id}
                      approval={card}
                      onManagePermissions={onManageApprovalPermissions}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          )}
          </div>
        </div>
      </div>

      {showLatest && messages.length > 0 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-24 z-10 flex justify-center">
          <button
            type="button"
            onClick={jumpToLatest}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-fg-primary shadow-md hover:bg-hover"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            <span>Jump to latest</span>
          </button>
        </div>
      ) : null}

      {/* Composer with @mention popover */}
      <div className="shrink-0 border-t border-border-subtle bg-surface px-2.5 min-[900px]:px-5 py-2.5 min-[900px]:py-3">
        <div className="relative max-w-3xl mx-auto">
          {mentionOpen ? (
            <div
              id={listId}
              role="listbox"
              aria-label="Mention a teammate"
              className="absolute bottom-full left-0 mb-3 z-30 w-80 max-w-full max-h-[min(21rem,48vh)] overflow-y-auto overscroll-contain mbots-scroll scroll-pt-9 rounded-xl border border-border-strong bg-surface px-1.5 pb-1.5 shadow-lg"
            >
              <div className="sticky top-0 z-10 truncate bg-surface px-2.5 py-2 text-2xs font-semibold uppercase tracking-wider text-fg-secondary">
                Mention in #{channel.name}
              </div>
              {mentionCandidates.map((cand, idx) => {
                const active = idx === mentionIndex;
                return (
                  <button
                    key={cand.id}
                    type="button"
                    role="option"
                    id={listId + '-' + idx}
                    ref={active ? activeOption : undefined}
                    tabIndex={-1}
                    aria-selected={active}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertMention(cand)}
                    className={cn(
                      'w-full flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors duration-fast',
                      active ? 'bg-active text-fg-primary ring-1 ring-inset border-border-strong' : 'hover:bg-hover text-fg-secondary',
                    )}
                  >
                    {cand.minion ? (
                      <Avatar
                        characterId={cand.minion.characterId}
                        paletteId={cand.minion.paletteId}
                        expression="idle"
                        staticFace
                        size="sm"
                        name={cand.minion.name}
                      />
                    ) : (
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent">
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-fg-primary truncate">
                        {cand.label}
                      </div>
                      <div className="text-2xs text-fg-secondary truncate">{cand.subtitle}</div>
                    </div>
                    {active ? <span aria-hidden="true" className="rounded border border-border-strong bg-surface px-1.5 py-0.5 text-2xs text-fg-secondary">Enter</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex items-end gap-2 rounded-2xl border border-border-subtle bg-canvas px-3 py-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15 transition-all duration-fast">
            <button
              type="button"
              aria-label="Mention a teammate"
              title="Mention a teammate (@)"
              disabled={members.length === 0 || isActive}
              onClick={() => {
                const el = composerRef.current;
                const start = el?.selectionStart ?? draft.length;
                const prefix = draft.slice(0, start);
                const inserted = prefix && !/\s$/.test(prefix) ? ' @' : '@';
                const next = prefix + inserted + draft.slice(el?.selectionEnd ?? start);
                const end = start + inserted.length;
                setMentionIndex(0);
                setDraft(channel.id, next);
                setMentionQuery({ start: end - 1, end, text: '' });
                requestAnimationFrame(() => {
                  if (el) {
                    el.focus();
                    el.setSelectionRange(end, end);
                  }
                });
              }}
              className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-hover hover:text-fg-primary disabled:opacity-40"
            >
              <AtSign className="h-4 w-4" aria-hidden="true" />
            </button>

            <textarea
              ref={composerRef}
              aria-autocomplete="list"
              aria-controls={mentionOpen ? listId : undefined}
              aria-activedescendant={mentionOpen ? listId + '-' + mentionIndex : undefined}
              onBlur={() => setMentionQuery(null)}
              onSelect={(e) => {
                const el = e.currentTarget;
                if (mentionQuery && (el.selectionStart !== mentionQuery.end || el.selectionEnd !== el.selectionStart)) {
                  setMentionQuery(null);
                }
              }}
              rows={1}
              value={draft}
              onChange={(e) => {
                const val = e.target.value;
                setDraft(channel.id, val);
                updateMentionFromCursor(val, e.target.selectionStart ?? val.length);
              }}
              onKeyDown={handleComposerKeyDown}
              placeholder={
                members.length === 0
                  ? 'Add teammates to start chatting in this channel…'
                  : `Message #${channel.name}… Type @ to mention`
              }
              aria-label={`Message #${channel.name}`}
              disabled={members.length === 0}
              className="min-h-[36px] min-w-0 max-h-[160px] flex-1 resize-none bg-transparent py-1.5 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted focus:outline-none disabled:opacity-50"
            />

            {isActive ? (
              <Button
                variant="danger"
                size="sm"
                onClick={() => void stopChannelGeneration(channel.id).catch((e) => showToast(formatApiError(e)))}
                aria-label="Stop channel replies"
                className="mb-0.5 shrink-0"
              >
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>Stop</span>
              </Button>
            ) : (
              <Button
                variant="action"
                size="sm"
                onClick={() => void handleSend(draft)}
                disabled={!draft.trim() || sending || !pageReady || !providersLoaded || members.length === 0}
                aria-label="Send channel message"
                className="mb-0.5 shrink-0"
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send</span>
              </Button>
            )}
          </div>

          <div className="mt-1.5 flex items-center justify-between px-1 text-2xs text-fg-muted">
            <span>{mentionOpen ? '↑ ↓ to choose · Enter or Tab to insert · Esc to close' : '@ for a teammate · @team for everyone'}</span>
            <span className="hidden min-[900px]:inline">{mentionOpen ? 'Keep typing to filter' : 'Enter to send · Shift+Enter for a new line'}</span>
          </div>
        </div>
      </div>
    </main>
  );
}
