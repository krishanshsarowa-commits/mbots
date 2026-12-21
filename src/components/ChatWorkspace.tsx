import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUp,
  ArrowUpRight,
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderPlus,
  GitFork,
  History,
  Laptop,
  Loader2,
  MessageSquare,
  Plug,
  RotateCcw,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Users,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import {
  formatApiError,
  type ActionApproval,
  type BotChoice,
  type ChatMessage,
  type DelegationRecord,
  type Minion,
  type PermissionLevel,
  type Role,
  type ToolEvent,
} from '../lib/api';
import type { RemoteComputerAccount } from '../lib/computersApi';
import { formatEffortLabel } from '../lib/modelChoices';
import {
  getPermissionMeta,
  getStarterPromptsForRole,
  PERMISSION_OPTIONS,
} from '../lib/starterPrompts';
import { plainText, wordPreview } from '../lib/ownerText';
import type { BotExpression } from '../minions';
import { useAppsStore } from '../stores/appsStore';
import { useBotActivityStore, useBotExpression } from '../stores/botActivityStore';
import { DismissBotAlert } from './DismissBotAlert';
import { ModelPickerTrigger } from './ModelPickerTrigger';
import { useChatStore } from '../stores/chatStore';
import { useComputersStore } from '../stores/computersStore';
import { useMinionsStore } from '../stores/minionsStore';
import {
  PROVIDER_LABELS,
  resolveEffectiveAccount,
  useProvidersStore,
} from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, BotStatusBadge, Button, DotText, IconButton, IndustrialBackdrop, RoleBadge, cn } from '../ui';

const BrowserShortcut = lazy(() => import('./BrowserShortcut'));

const ThreadsDrawer = lazy(() =>
  import('./ThreadsDrawer').then((m) => ({ default: m.ThreadsDrawer })),
);

const ActionApprovalCard = lazy(() =>
  import('./ActionApprovalCard').then((m) => ({ default: m.ActionApprovalCard })),
);

const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);

const RemoteJobCard = lazy(() =>
  import('./RemoteJobCard').then((m) => ({ default: m.RemoteJobCard })),
);

const EMPTY_MESSAGES: ChatMessage[] = [];
const EMPTY_DELEGATIONS: DelegationRecord[] = [];
const EMPTY_APPROVALS: ActionApproval[] = [];
const EMPTY_REMOTE_ACCOUNTS: RemoteComputerAccount[] = [];

export interface ChatWorkspaceProps {
  minion: Minion;
  role: Role | undefined;
  onOpenProfile: () => void;
  onOpenMinionApps?: () => void;
  onOpenMinionBrowser?: () => void;
  onOpenProviders: (accountId?: string | null) => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onOpenOrgChart?: () => void;
  onManageApprovalPermissions?: (approval: ActionApproval) => void;
}

interface ActivityDisclosureProps {
  thinking: string | null;
  toolEvents: ToolEvent[];
  isThinking: boolean;
}

const ActivityDisclosure = memo(function ActivityDisclosure({
  thinking,
  toolEvents,
  isThinking,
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
    : isThinking
      ? 'Thinking…'
      : 'Thought process';

  return (
    <div className="mb-1 w-fit max-w-full rounded-lg text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="w-full flex items-center gap-1.5 rounded-md px-1 py-1.5 text-left text-fg-secondary hover:bg-subtle hover:text-fg-primary transition-colors duration-fast"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        )}
        {isThinking && (runningCount > 0 || !hasTools) ? (
          <Loader2 className="h-3 w-3 shrink-0 motion-safe:animate-spin text-fg-primary" />
        ) : (
          <Sparkles className="h-3 w-3 shrink-0 text-fg-muted" />
        )}
        <span className="font-medium truncate">{label}</span>
      </button>

      {open ? (
        <div className="max-h-56 overflow-y-auto mbots-scroll break-words rounded-md bg-subtle px-3 py-2 space-y-2">
          {hasTools ? (
            <ul className="space-y-1">
              {toolEvents.map((ev) => (
                <li key={ev.id} className="flex items-center gap-2 text-2xs text-fg-secondary">
                  {ev.status === 'running' ? (
                    <Loader2 className="h-3 w-3 shrink-0 motion-safe:animate-spin text-fg-primary" />
                  ) : ev.status === 'error' ? (
                    <AlertCircle className="h-3 w-3 shrink-0 text-danger" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-fg-primary" />
                  )}
                  <Wrench className="h-3 w-3 shrink-0 text-fg-muted" />
                  <span className="truncate font-medium text-fg-primary">{plainText(ev.name)}</span>
                  {ev.summary && ev.summary !== ev.name ? (
                    <span className="truncate text-fg-muted">{plainText(ev.summary)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {hasThinking ? (
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-fg-muted">
              {plainText(thinking ?? '')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

interface DelegationGroupProps {
  delegations: DelegationRecord[];
  pendingApprovalMinionIds: Set<string>;
}

const DelegationGroupCard = memo(function DelegationGroupCard({
  delegations,
  pendingApprovalMinionIds,
}: DelegationGroupProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  if (delegations.length === 0) return null;

  const runningCount = delegations.filter(
    (d) => d.status === 'queued' || d.status === 'running',
  ).length;
  const doneCount = delegations.filter((d) => d.status === 'completed').length;

  return (
    <div
      aria-label="Delegated team tasks"
      role="group"
      className="mb-2 rounded-lg border border-border-strong bg-surface-2 p-2.5 space-y-2"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div role="status" className="flex items-center gap-1.5 font-semibold text-fg-primary">
          {runningCount > 0 ? (
            <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-fg-primary shrink-0" aria-hidden="true" />
          ) : (
            <Users className="h-3.5 w-3.5 text-fg-primary shrink-0" aria-hidden="true" />
          )}
          <span>
            Team at work · {doneCount}/{delegations.length} completed
          </span>
        </div>
        <div aria-hidden="true" className="flex shrink-0 gap-1">
          {delegations.slice(0, 8).map((d) => (
            <span key={d.id} className={cn('h-1.5 w-3 rounded-full transition-colors sm:w-4',
              d.status === 'completed' ? 'bg-fg-primary' :
              d.status === 'running' ? 'bg-fg-secondary motion-safe:animate-pulse' :
              d.status === 'error' ? 'bg-danger' : 'bg-border-strong')} />
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        {delegations.map((del) => {
          const isOpen = Boolean(expandedIds[del.id]);
          const task = plainText(del.task);
          const preview = wordPreview(task, 66);
          const hasBody = Boolean(del.result.trim() || del.errorText || preview !== task);
          const isWaitingApproval =
            (del.status === 'running' || del.status === 'queued') &&
            Boolean(del.toMinionId && pendingApprovalMinionIds.has(del.toMinionId));
          const delExpression: BotExpression = isWaitingApproval
            ? 'waiting'
            : del.status === 'running' || del.status === 'queued'
              ? 'working'
              : del.status === 'error'
                ? 'error'
                : 'idle';
          const statusLabel = isWaitingApproval
            ? 'Waiting for approval'
            : del.status === 'running'
              ? 'Working…'
              : del.status === 'queued'
                ? 'Queued'
                : del.status === 'completed'
                  ? 'Done'
                  : del.status === 'stopped'
                    ? 'Stopped'
                    : 'Error';
          return (
            <div
              key={del.id}
              className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-xs shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Avatar
                    characterId={del.toCharacterId}
                    paletteId={del.toPaletteId}
                    expression={delExpression}
                    staticFace={delExpression !== 'working'}
                    size="sm"
                    name={del.toMinionName}
                    className="shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-fg-primary">{del.toMinionName}</span>
                      <span className="rounded bg-subtle px-1.5 py-0.5 text-2xs font-medium text-fg-secondary">
                        {del.toRoleName}
                      </span>
                    </div>
                    <p className="mt-0.5 break-words text-xs text-fg-secondary">{preview}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium',
                      isWaitingApproval || del.status === 'error'
                        ? 'border-danger-border bg-danger-subtle text-danger-ink'
                        : del.status === 'completed'
                          ? 'border-border-strong bg-subtle text-fg-primary'
                          : del.status === 'running'
                            ? 'border-accent bg-accent text-accent-fg'
                            : 'border-border-subtle bg-subtle text-fg-muted',
                    )}
                  >
                    {del.status === 'running' && !isWaitingApproval ? (
                      <Loader2 className="h-2.5 w-2.5 motion-safe:animate-spin" aria-hidden="true" />
                    ) : del.status === 'completed' ? (
                      <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                    ) : null}
                    <span>{statusLabel}</span>
                  </span>

                  {hasBody ? (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedIds((prev) => ({ ...prev, [del.id]: !prev[del.id] }))
                      }
                      aria-expanded={isOpen}
                      aria-controls={'task-' + del.id}
                      aria-label={(isOpen ? 'Hide details for ' : 'Details for ') + del.toMinionName}
                      className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-medium text-fg-secondary hover:bg-hover hover:text-fg-primary focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {isOpen ? (
                        <ChevronDown className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span className="hidden min-[900px]:inline">{isOpen ? 'Hide' : 'Details'}</span>
                    </button>
                  ) : null}
                </div>
              </div>

              {del.status === 'error' ? (
                <DismissBotAlert minionId={del.toMinionId} alertId={`delegation:${del.id}`} />
              ) : null}
              {hasBody ? (
                <div
                  id={'task-' + del.id}
                  aria-hidden={!isOpen}
                  className={cn('grid motion-safe:transition-[grid-template-rows] duration-normal',
                    isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}
                >
                  <div className="min-h-0 overflow-hidden">
                    <div className="mt-2 space-y-1.5 border-t border-border-subtle pt-2 text-xs leading-relaxed text-fg-secondary whitespace-pre-wrap break-words">
                      {task !== preview ? <p>{task}</p> : null}
                      {isOpen ? <p>{plainText(del.errorText || del.result)}</p> : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
});

interface MessageRowProps {
  message: ChatMessage;
  minion: Minion;
  delegations: DelegationRecord[];
  hasPendingApproval: boolean;
  pendingApprovalMinionIds: Set<string>;
  onRetry?: () => void;
  onOpenProviders: () => void;
  onOpenLibraryItem?: (itemId: string) => void;
}

const MessageRow = memo(function MessageRow({
  message,
  minion,
  delegations,
  hasPendingApproval,
  pendingApprovalMinionIds,
  onRetry,
  onOpenProviders,
  onOpenLibraryItem,
}: MessageRowProps) {
  const isUser = message.role === 'user';
  const isStreaming = message.status === 'streaming';
  const livePhase = useBotActivityStore((state) =>
    isStreaming ? state.messagePhaseById[message.id] : undefined,
  );
  const providerLabel = message.providerId ? PROVIDER_LABELS[message.providerId] : null;

  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [savedToLibrary, setSavedToLibrary] = useState(false);

  const handleSaveToLibrary = async () => {
    if (savingToLibrary || !message.content.trim()) return;
    setSavingToLibrary(true);
    try {
      const firstLine = message.content
        .split('\n')
        .map((line) => line.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim())
        .find((line) => line.length > 0);
      const title = (firstLine ?? `${minion.name} output`).slice(0, 80);
      const { saveDeliverableToLibrary } = await import('../lib/libraryApi');
      await saveDeliverableToLibrary({
        minionId: minion.id,
        title,
        content: message.content,
        threadId: message.threadId,
        messageId: message.id,
      });
      setSavedToLibrary(true);
      useToastStore.getState().showToast(`Saved “${title}” to Library.`);
    } catch (err) {
      useToastStore.getState().showToast(formatApiError(err));
    } finally {
      setSavingToLibrary(false);
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-[17px] rounded-br-[4px] bg-accent px-4 py-2.5 text-sm leading-relaxed text-accent-fg shadow-xs whitespace-pre-wrap break-words">
          {plainText(message.content)}
        </div>
      </div>
    );
  }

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
        characterId={minion.characterId}
        paletteId={minion.paletteId}
        expression={messageExpression}
        staticFace={!isStreaming || hasPendingApproval}
        size="sm"
        name={minion.name}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1 max-w-[88%]">
        <div className="mb-1 flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-fg-primary">{minion.name}</span>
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

        <ActivityDisclosure
          thinking={message.thinking}
          toolEvents={message.toolEvents}
          isThinking={messageExpression === 'thinking'}
        />

        <DelegationGroupCard
          delegations={delegations}
          pendingApprovalMinionIds={pendingApprovalMinionIds}
        />

        {message.content ? (
          <div className="rounded-2xl rounded-tl-sm border border-border-subtle bg-surface px-4 py-3 shadow-xs">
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
            ) : message.status === 'completed' ? (
              <div className="mt-2 pt-2 border-t border-border-subtle/70 flex flex-wrap items-center justify-between gap-2">
                {message.knowledgeCitations && message.knowledgeCitations.length > 0 ? (
                  <div
                    data-testid="knowledge-citations"
                    className="flex flex-wrap items-center gap-1.5 min-w-0"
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
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  disabled={savingToLibrary}
                  onClick={() => void handleSaveToLibrary()}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-fg-muted hover:bg-hover hover:text-fg-primary transition-colors duration-fast disabled:opacity-50"
                >
                  {savedToLibrary ? (
                    <>
                      <Check className="h-3 w-3 text-fg-primary" aria-hidden="true" />
                      <span>Saved to Library</span>
                    </>
                  ) : (
                    <>
                      <FolderPlus className="h-3 w-3" aria-hidden="true" />
                      <span>{savingToLibrary ? 'Saving…' : 'Save to Library'}</span>
                    </>
                  )}
                </button>
              </div>
            ) : null}
          </div>
        ) : isStreaming ? (
          <div className="inline-flex items-center gap-2 rounded-lg border border-border-subtle bg-surface px-4 py-2.5 text-xs text-fg-muted shadow-xs">
            <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-fg-primary" />
            <span>{minion.name} is thinking…</span>
          </div>
        ) : null}

        {message.status === 'error' ? (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-danger-border bg-danger-subtle p-3 text-xs text-fg-primary space-y-2"
          >
            {message.fallbackState === 'blocked_after_action' ? (
              <div className="flex items-center gap-1.5 font-semibold text-danger-ink">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Stopped — no automatic retry</span>
              </div>
            ) : null}
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-ink" />
              <p className="leading-relaxed break-words">
                {plainText(
                  message.fallbackState === 'blocked_after_action'
                    ? (message.fallbackReason ??
                        message.errorText ??
                        'Stopped after an action started. Review before retrying manually.')
                    : (message.errorText ?? 'Unable to complete this reply.'),
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onRetry ? (
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry</span>
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={onOpenProviders}>
                AI Providers
              </Button>
              <DismissBotAlert minionId={minion.id} alertId={message.id} />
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
  onOpenMinionApps,
  onOpenMinionBrowser,
  onOpenProviders,
  onOpenLibraryItem,
  onOpenOrgChart,
  onManageApprovalPermissions,
}: ChatWorkspaceProps) {
  const allMinions = useMinionsStore((state) => state.minions);
  const botExpression = useBotExpression(minion.id);
  const connectedApps = useAppsStore((state) => state.apps);
  const minionAppPerms = useAppsStore((state) => state.permissionsByMinionId[minion.id]);
  const loadThreadApprovals = useAppsStore((state) => state.loadThreadApprovals);
  const enabledAppCount = useMemo(
    () =>
      connectedApps.filter(
        (a) => a.status === 'connected' && Boolean(minionAppPerms?.[a.id]),
      ).length,
    [connectedApps, minionAppPerms],
  );
  const directReportCount = useMemo(
    () => allMinions.filter((m) => m.managerId === minion.id).length,
    [allMinions, minion.id],
  );
  const threads = useChatStore((state) => state.threadsByMinionId[minion.id]);
  const activeThreadId = useChatStore(
    (state) => state.activeThreadIdByMinionId[minion.id],
  );
  const threadApprovals = useAppsStore((state) =>
    activeThreadId
      ? (state.approvalsByThreadId[activeThreadId] ?? EMPTY_APPROVALS)
      : EMPTY_APPROVALS,
  );
  const approvalsByMessageId = useMemo(() => {
    const map = new Map<string, ActionApproval[]>();
    for (const card of threadApprovals) {
      if (!card.messageId) continue;
      const list = map.get(card.messageId) ?? [];
      list.push(card);
      map.set(card.messageId, list);
    }
    return map;
  }, [threadApprovals]);
  const pendingApprovalMinionIds = useMemo(() => {
    const set = new Set<string>();
    for (const card of threadApprovals) {
      if (card.status === 'pending' && card.minionId) set.add(card.minionId);
    }
    return set;
  }, [threadApprovals]);
  const messages = useChatStore((state) =>
    activeThreadId ? (state.messagesByThreadId[activeThreadId] ?? EMPTY_MESSAGES) : EMPTY_MESSAGES,
  );
  const unlinkedApprovals = useMemo(() => {
    const ids = new Set(messages.map((m) => m.id));
    return threadApprovals.filter((card) => !card.messageId || !ids.has(card.messageId));
  }, [messages, threadApprovals]);
  const threadDelegations = useChatStore((state) =>
    activeThreadId
      ? (state.delegationsByThreadId[activeThreadId] ?? EMPTY_DELEGATIONS)
      : EMPTY_DELEGATIONS,
  );
  const delegationsByMessageId = useMemo(() => {
    const map = new Map<string, DelegationRecord[]>();
    for (const del of threadDelegations) {
      const list = map.get(del.parentMessageId) ?? [];
      list.push(del);
      map.set(del.parentMessageId, list);
    }
    return map;
  }, [threadDelegations]);
  const hasMore = useChatStore((state) =>
    activeThreadId ? Boolean(state.hasMoreByThreadId[activeThreadId]) : false,
  );
  const loadingOlder = useChatStore(
    (state) => activeThreadId !== undefined && Boolean(state.loadingOlder[activeThreadId]),
  );
  const isThreadStreaming = useChatStore((state) =>
    activeThreadId ? Boolean(state.streamingByThreadId[activeThreadId]) : false,
  );
  const isBotStreaming = useChatStore((state) => {
    const list = state.threadsByMinionId[minion.id] ?? [];
    if (list.some((t) => Boolean(state.streamingByThreadId[t.id]))) return true;
    const active = state.activeThreadIdByMinionId[minion.id];
    if (active && state.streamingByThreadId[active]) return true;
    if (activeThreadId && state.streamingByThreadId[activeThreadId]) return true;
    return Object.values(state.streamingByThreadId).some((s) => s.minionId === minion.id);
  });
  const loadThreads = useChatStore((state) => state.loadThreads);
  const loadOlderMessages = useChatStore((state) => state.loadOlderMessages);
  const selectThread = useChatStore((state) => state.selectThread);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const stopGeneration = useChatStore((state) => state.stopGeneration);

  // Strictly lazy B.17 remote execution state (never triggers network/bundle load for local bots)
  const assignedComputerId =
    minion.assignedComputerId && minion.assignedComputerId !== 'local'
      ? minion.assignedComputerId
      : null;
  const computersOverview = useComputersStore((state) =>
    assignedComputerId ? state.overview : null,
  );
  const remoteAccounts = useComputersStore((state) =>
    assignedComputerId ? state.remoteAccounts : EMPTY_REMOTE_ACCOUNTS,
  );
  const allRemoteJobs = useComputersStore((state) => state.remoteJobs);
  const threadRemoteJobs = useMemo(() => {
    if (!activeThreadId) return [];
    return allRemoteJobs
      .filter((j) => j.threadId === activeThreadId && j.minionId === minion.id)
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
  }, [activeThreadId, allRemoteJobs, minion.id]);
  const assignedComputer = useMemo(
    () =>
      assignedComputerId
        ? (computersOverview?.pairedComputers ?? []).find(
            (p) => p.deviceId === assignedComputerId,
          ) ?? null
        : null,
    [assignedComputerId, computersOverview?.pairedComputers],
  );
  const resolvedRemoteAccount = useMemo(() => {
    if (!assignedComputerId) return null;
    const onComp = remoteAccounts.filter((a) => a.computerId === assignedComputerId);
    if (minion.remoteAccountId) {
      return onComp.find((a) => a.accountId === minion.remoteAccountId) ?? null;
    }
    return onComp.find((a) => a.state === 'ready') ?? onComp[0] ?? null;
  }, [assignedComputerId, minion.remoteAccountId, remoteAccounts]);
  const assignedComputerName =
    assignedComputer?.displayName ??
    threadRemoteJobs[threadRemoteJobs.length - 1]?.assignedComputerName ??
    (assignedComputerId ? 'Paired computer' : null);
  const activeRemoteJob = useMemo(
    () =>
      threadRemoteJobs.find(
        (j) =>
          j.status === 'queued' ||
          j.status === 'running' ||
          j.status === 'awaiting_approval',
      ) ?? null,
    [threadRemoteJobs],
  );

  const setPermission = useMinionsStore((state) => state.setPermission);
  const providers = useProvidersStore((state) => state.providers);
  const accounts = useProvidersStore((state) => state.accounts);
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const defaultProviderId = useProvidersStore((state) => state.defaultProviderId);
  const defaultAccountId = useProvidersStore((state) => state.defaultAccountId);
  const defaultModels = useProvidersStore((state) => state.defaultModels);
  const bannerDismissed = useProvidersStore((state) => state.bannerDismissed);
  const dismissBanner = useProvidersStore((state) => state.dismissBanner);
  const showToast = useToastStore((state) => state.showToast);

  const draft = useChatStore((state) => activeThreadId ? state.drafts[activeThreadId] ?? '' : '');
  const setDraft = useChatStore((state) => state.setDraft);
  const pageReady = useChatStore((state) => Boolean(activeThreadId && state.messagesByThreadId[activeThreadId]));
  const [loadError, setLoadError] = useState(false);
  const [showLatest, setShowLatest] = useState(false);
  const [sending, setSending] = useState(false);
  const [changingAccount, setChangingAccount] = useState(false);
  const [isolationBlockError, setIsolationBlockError] = useState<string | null>(null);
  const minionIdRef = useRef(minion.id);
  minionIdRef.current = minion.id;
  const assignedAccount = minion.providerAccountId ?? (minion.providerId ? `sys-${minion.providerId}` : '');
  const applyModelChoice = async (choice: BotChoice) => {
    const liveChat = useChatStore.getState();
    const liveThreads = liveChat.threadsByMinionId[minion.id] ?? [];
    const liveActive = liveChat.activeThreadIdByMinionId[minion.id];
    const liveBotStreaming =
      liveThreads.some((t) => Boolean(liveChat.streamingByThreadId[t.id])) ||
      Boolean(liveActive && liveChat.streamingByThreadId[liveActive]) ||
      Boolean(activeThreadId && liveChat.streamingByThreadId[activeThreadId]) ||
      Object.values(liveChat.streamingByThreadId).some((s) => s.minionId === minion.id);
    if (changingAccount || sending || isBotStreaming || liveBotStreaming) {
      throw new Error(
        'Wait for this bot’s active reply to finish before changing its AI account or model.',
      );
    }
    const targetMinionId = minion.id;
    const targetMinionName = minion.name;
    setChangingAccount(true);
    try {
      if (choice.selectionMode === 'auto') {
        await useMinionsStore
          .getState()
          .setProviderAccount(targetMinionId, null, null, null, 'auto');
      } else {
        await useMinionsStore
          .getState()
          .setProviderAccount(
            targetMinionId,
            choice.accountId,
            choice.modelId,
            choice.reasoningEffort,
          );
      }
      if (choice.selectionMode === 'auto') {
        showToast(`${targetMinionName} now uses Auto model selection`);
      } else {
        const acctName = choice.accountId
          ? accounts.find((a) => a.id === choice.accountId)?.name ?? 'the selected account'
          : 'the app default';
        const effortSuffix = choice.reasoningEffort
          ? ` · ${formatEffortLabel(choice.reasoningEffort)}`
          : '';
        showToast(`${targetMinionName} now uses ${acctName}${effortSuffix}`);
      }
    } finally {
      if (minionIdRef.current === targetMinionId) {
        setChangingAccount(false);
      }
    }
  };
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [permMenuOpen, setPermMenuOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const permMenuRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const threadButtonRef = useRef<HTMLButtonElement>(null);
  const historyAnchor = useRef<{ id: string; top: number; height: number } | null>(null);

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
      resolveEffectiveAccount(
        minion,
        accounts,
        defaultAccountId,
        providers,
        defaultProviderId,
        defaultModels,
      ),
    [accounts, defaultAccountId, defaultModels, defaultProviderId, minion, providers],
  );

  const permMeta = getPermissionMeta(minion.permissionLevel);
  const starterPrompts = useMemo(
    () => getStarterPromptsForRole(role?.id),
    [role?.id],
  );

  const openConversation = useCallback(() => {
    setLoadError(false);
    void loadThreads(minion.id).catch((err) => {
      setLoadError(true);
      showToast(formatApiError(err));
    });
  }, [minion.id, loadThreads, showToast]);

  useEffect(openConversation, [openConversation]);

  useEffect(() => {
    setIsolationBlockError(null);
  }, [minion.id, effectiveProvider.accountId, minion.modelSelectionMode]);

  useEffect(() => {
    if (!activeThreadId) return;
    void loadThreadApprovals(activeThreadId).catch(() => {});
  }, [activeThreadId, loadThreadApprovals]);

  // Lazily load remote computer metadata & jobs ONLY when this bot is assigned remotely.
  useEffect(() => {
    if (!assignedComputerId) return;
    const store = useComputersStore.getState();
    if (!store.overview) {
      void store.loadOverview().catch(() => {});
    }
    void store.loadRemoteAccounts(assignedComputerId).catch(() => {});
    if (activeThreadId) {
      void store.loadRemoteJobs(minion.id, activeThreadId).catch(() => {});
    }
  }, [activeThreadId, assignedComputerId, minion.id]);

  // Listen for live remote job state updates in browser preview mode only when remotely assigned.
  useEffect(() => {
    if (!assignedComputerId || !activeThreadId) return;
    const handleRemoteChanged = () => {
      void useComputersStore
        .getState()
        .loadRemoteJobs(minion.id, activeThreadId)
        .then((jobs) => {
          if (jobs.some((j) => j.status === 'completed' && j.assistantMessageId)) {
            void useChatStore.getState().refreshScheduledMessages(activeThreadId).catch(() => {});
          }
        })
        .catch(() => {});
    };
    window.addEventListener('mbots-remote-jobs-changed', handleRemoteChanged);
    return () => {
      window.removeEventListener('mbots-remote-jobs-changed', handleRemoteChanged);
    };
  }, [activeThreadId, assignedComputerId, minion.id]);

  const closeThreads = () => {
    setThreadsOpen(false);
    threadButtonRef.current?.focus();
  };

  // Close permission dropdown on outside click or Escape
  useEffect(() => {
    if (!permMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (permMenuRef.current && !permMenuRef.current.contains(ev.target as Node)) {
        setPermMenuOpen(false);
      }
    };
    const onKeyDown = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setPermMenuOpen(false);
        permMenuRef.current?.querySelector('button')?.focus();
      }
    };
    permMenuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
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

  const jumpToLatest = useCallback(() => {
    stickToBottomRef.current = true;
    setShowLatest(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    historyAnchor.current = null;
    jumpToLatest();
  }, [activeThreadId, jumpToLatest]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const anchor = historyAnchor.current;
    if (anchor && !loadingOlder && anchor.id === activeThreadId) {
      el.scrollTop = anchor.top + el.scrollHeight - anchor.height;
      historyAnchor.current = null;
    } else if (stickToBottomRef.current && messages.length > 0) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeThreadId, loadingOlder, messages, threadDelegations, threadApprovals]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !messages.length || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current && !historyAnchor.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [messages.length]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setShowLatest(!stickToBottomRef.current);
  };

  const loadEarlier = async (id: string) => {
    const el = scrollRef.current;
    if (el) historyAnchor.current = { id, top: el.scrollTop, height: el.scrollHeight };
    try {
      await loadOlderMessages(id);
    } catch (err) {
      historyAnchor.current = null;
      showToast(formatApiError(err));
    }
  };

  const handleSendText = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || sending || changingAccount || isThreadStreaming) return;

      const targetThreadId = activeThreadId;
      if (!targetThreadId || !pageReady) return;

      if (assignedComputerId) {
        setSending(true);
        setIsolationBlockError(null);
        stickToBottomRef.current = true;
        try {
          await useComputersStore.getState().dispatchRemoteJob({
            minionId: minion.id,
            threadId: targetThreadId,
            promptText: trimmed,
            requestedAccountId: minion.remoteAccountId ?? null,
          });
          if (useChatStore.getState().drafts[targetThreadId] === text) {
            setDraft(targetThreadId, '');
          }
          await useChatStore.getState().refreshScheduledMessages(targetThreadId);
        } catch (err) {
          const msg = formatApiError(err);
          if (/protected\s+(library\s+)?knowledge/i.test(msg)) {
            setIsolationBlockError(msg);
          } else {
            showToast(msg);
          }
        } finally {
          setSending(false);
        }
        return;
      }

      if (!providersLoaded) return;
      if (!effectiveProvider.ready) {
        onOpenProviders(effectiveProvider.accountId);
        return;
      }
      setSending(true);
      setIsolationBlockError(null);
      stickToBottomRef.current = true;
      try {
        await sendMessage(minion.id, targetThreadId, trimmed);
        if (useChatStore.getState().drafts[targetThreadId] === text) setDraft(targetThreadId, '');
      } catch (err) {
        const msg = formatApiError(err);
        if (/protected\s+(library\s+)?knowledge/i.test(msg)) {
          setIsolationBlockError(msg);
        } else {
          showToast(msg);
        }
      } finally {
        setSending(false);
      }
    },
    [activeThreadId, assignedComputerId, changingAccount, effectiveProvider.accountId, effectiveProvider.ready, isThreadStreaming, minion.id, minion.remoteAccountId, onOpenProviders, pageReady, providersLoaded, sendMessage, sending, setDraft, showToast],
  );

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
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
    permMenuRef.current?.querySelector('button')?.focus();
    if (level === minion.permissionLevel) return;
    try {
      await setPermission(minion.id, level);
      showToast(`${minion.name} set to ${getPermissionMeta(level).label}`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const showSetupBanner =
    !assignedComputerId && providersLoaded && !effectiveProvider.ready && !bannerDismissed;

  const sideThreadCount = Math.max(0, (threads?.length ?? 1) - 1);

  return (
    <div className="relative flex-1 min-w-0 h-full flex overflow-hidden bg-canvas">
      <main
        aria-label={`Chat with ${minion.name}`}
        className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      >
        {/* Top chat header */}
        <header className="min-h-[48px] min-[900px]:min-h-[52px] shrink-0 px-3 min-[900px]:px-5 py-2 flex items-center justify-between gap-2 border-b border-border-subtle bg-surface">
          <div className="flex flex-1 items-center gap-2.5 min-w-0">
            <Avatar
              characterId={minion.characterId}
              paletteId={minion.paletteId}
              expression={botExpression}
              size="md"
              name={minion.name}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <h1 title={minion.name} className="max-w-full text-sm font-semibold tracking-tight text-fg-primary truncate">
                  {minion.name}
                </h1>
                {role ? <RoleBadge label={role.name} tone={role.tone} /> : null}
                {assignedComputerName ? (
                  <button
                    type="button"
                    data-testid="chat-remote-computer-badge"
                    onClick={onOpenProfile}
                    title={`Runs on ${assignedComputerName}. Click to change computer or remote account.`}
                    className="inline-flex items-center gap-1 rounded-full border border-fg-primary/80 bg-surface-2 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-fg-primary hover:bg-hover transition-colors duration-fast"
                  >
                    <Laptop className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate max-w-[160px]">{assignedComputerName}</span>
                    {resolvedRemoteAccount ? (
                      <span className="hidden min-[900px]:inline font-normal text-fg-secondary">
                        · {resolvedRemoteAccount.name}
                      </span>
                    ) : null}
                  </button>
                ) : null}
                {directReportCount > 0 && onOpenOrgChart ? (
                  <button
                    type="button"
                    onClick={onOpenOrgChart}
                    title="View team reporting lines"
                    className="hidden min-[860px]:inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-primary hover:border-border-strong transition-colors duration-fast"
                  >
                    <GitFork className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>Manages {directReportCount}</span>
                  </button>
                ) : null}
                {enabledAppCount > 0 && onOpenMinionApps ? (
                  <button
                    type="button"
                    onClick={onOpenMinionApps}
                    title="Manage connected apps for this minion"
                    className="hidden min-[900px]:inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-primary hover:border-border-strong transition-colors duration-fast"
                  >
                    <Plug className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>
                      {enabledAppCount} {enabledAppCount === 1 ? 'app' : 'apps'}
                    </span>
                  </button>
                ) : null}
                {onOpenMinionBrowser ? (
                  <Suspense fallback={null}>
                    <BrowserShortcut minion={minion} onOpenMinionBrowser={onOpenMinionBrowser} />
                  </Suspense>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                <BotStatusBadge
                  expression={
                    activeRemoteJob
                      ? activeRemoteJob.status === 'awaiting_approval'
                        ? 'waiting'
                        : 'working'
                      : botExpression
                  }
                  label={
                    activeRemoteJob
                      ? activeRemoteJob.status === 'awaiting_approval'
                        ? 'Waiting for approval'
                        : 'Running remotely'
                      : !assignedComputerId &&
                          providersLoaded &&
                          !effectiveProvider.ready &&
                          botExpression === 'idle'
                        ? 'Setup needed'
                        : undefined
                  }
                  className="shrink-0"
                />
                {activeThread && !activeThread.isMain ? (
                  <div className="flex items-center gap-1.5 min-w-0 max-w-full text-2xs text-fg-muted">
                    <span className="truncate" title={plainText(activeThread.title)}>
                      · Thread: {plainText(activeThread.title)}
                    </span>
                    {mainThread ? (
                      <button
                        type="button"
                        onClick={() => void selectThread(minion.id, mainThread.id).catch((err) => { setLoadError(true); showToast(formatApiError(err)); })}
                        className="shrink-0 font-medium text-fg-primary underline underline-offset-2 hover:opacity-80"
                      >
                        Back to Main
                      </button>
                    ) : null}
                  </div>
                ) : role ? (
                  <span className="text-2xs text-fg-muted truncate">· Main chat</span>
                ) : null}
              </div>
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
                  'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full border text-xs font-medium transition-colors duration-fast',
                  minion.permissionLevel === 'full'
                    ? 'border-border-strong bg-surface text-fg-primary hover:bg-hover'
                    : 'border-border-strong bg-subtle text-fg-primary hover:bg-hover',
                )}
              >
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden min-[980px]:inline">{permMeta.shortLabel}</span>
                <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
              </button>

              {permMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Permission level"
                  onKeyDown={(event) => {
                    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
                    const index = items.indexOf(document.activeElement as HTMLButtonElement);
                    const step = event.key === 'ArrowUp' ? -1 : 1;
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + step + items.length) % items.length;
                    items[next]?.focus();
                  }}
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

            {!threadsOpen ? (
              <ModelPickerTrigger
                value={{
                  selectionMode: minion.modelSelectionMode ?? 'fixed',
                  accountId: assignedAccount || null,
                  modelId: minion.modelId,
                  reasoningEffort: minion.reasoningEffort ?? null,
                }}
                mode="primary"
                minionId={minion.id}
                roleId={minion.roleId}
                compact
                disabled={!providersLoaded || changingAccount || sending || isBotStreaming}
                ariaLabel={`AI account for ${minion.name}`}
                onApply={applyModelChoice}
                onManage={(accountId) => onOpenProviders(accountId ?? effectiveProvider.accountId)}
                onProfile={onOpenProfile}
              />
            ) : null}

            {/* Threads toggle */}
            <Button
              variant={threadsOpen ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setThreadsOpen((prev) => !prev)}
              ref={threadButtonRef}
              aria-expanded={threadsOpen}
              aria-label="Toggle threads"
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span className={cn('hidden', threadsOpen ? 'xl:inline' : 'min-[900px]:inline')}>
                Threads
              </span>
              {sideThreadCount > 0 ? (
                <span className="rounded-full bg-subtle px-1.5 py-0.5 text-2xs font-semibold text-fg-secondary">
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
              <span className={cn('hidden', threadsOpen ? 'xl:inline' : 'min-[900px]:inline')}>Profile</span>
            </Button>
          </div>
        </header>

        {/* First-run / disabled / needs-attention banner */}
        {showSetupBanner ? (
          <div className="shrink-0 border-b border-danger-border bg-danger-subtle px-3 min-[900px]:px-5 py-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0 text-xs text-fg-primary">
              <AlertCircle className="h-4 w-4 shrink-0 text-danger-ink" />
              <span>
                {effectiveProvider.disabled
                  ? `${effectiveProvider.accountName} is disabled. Re-enable it or switch accounts to chat with ${minion.name}.`
                  : effectiveProvider.state === 'needs_attention'
                    ? `${effectiveProvider.accountName} needs attention. Repair it in AI Providers to chat with ${minion.name}.`
                    : effectiveProvider.providerId
                      ? `Connect ${effectiveProvider.accountName} to chat with ${minion.name}.`
                      : 'Connect an AI tool to start chatting.'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                variant="primary"
                size="sm"
                onClick={() => onOpenProviders(effectiveProvider.accountId)}
              >
                {effectiveProvider.disabled || effectiveProvider.state === 'needs_attention'
                  ? 'Fix in AI Providers'
                  : 'Set up AI Providers'}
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
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          <IndustrialBackdrop />
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="relative z-10 flex-1 min-h-0 overflow-y-auto mbots-scroll approval-viewport [overflow-anchor:none] px-2.5 min-[900px]:px-5 py-4"
          >
            <div className="max-w-3xl mx-auto">
            {hasMore && activeThreadId ? (
              <div className="mb-4 flex justify-center">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void loadEarlier(activeThreadId)}
                  disabled={loadingOlder}
                >
                  <History className="h-3.5 w-3.5" />
                  <span>{loadingOlder ? 'Loading…' : 'Load earlier messages'}</span>
                </Button>
              </div>
            ) : null}

            {!pageReady ? (
              <div role="status" className="py-12 text-center text-sm text-fg-secondary">
                {loadError ? (
                  <Button variant="secondary" onClick={openConversation}>Try loading chat again</Button>
                ) : 'Opening conversation…'}
              </div>
            ) : messages.length === 0 &&
              unlinkedApprovals.length === 0 &&
              threadRemoteJobs.length === 0 ? (
              <div className="py-6 flex flex-col items-center text-center">
                <div className="mb-4 flex h-24 w-24 items-center justify-center rounded-full border border-border-subtle bg-surface shadow-sm">
                  <Avatar
                    characterId={minion.characterId}
                    paletteId={minion.paletteId}
                    expression={botExpression}
                    size="xl"
                    name={minion.name}
                  />
                </div>
                <h2 className="max-w-full break-words text-lg font-semibold tracking-tight text-fg-primary">
                  {activeThread && !activeThread.isMain ? (
                    plainText(activeThread.title)
                  ) : (
                    <DotText
                      text={`Start talking with ${minion.name}`}
                      label={`Start talking with ${minion.name}`}
                      height={19}
                    />
                  )}
                </h2>
                <p className="mt-1 max-w-md text-sm text-fg-secondary">
                  {activeThread && !activeThread.isMain
                    ? 'Start a separate conversation with ' + minion.name + ' about this topic.'
                    : role?.purpose ?? 'Ask a question or hand over a task to get started.'}
                </p>

                <div className="mt-6 grid w-full max-w-lg grid-cols-1 gap-2">
                  <p className="mb-0.5 text-left text-xs font-medium text-fg-secondary">Send a question to get started</p>
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSendText(prompt)}
                      disabled={!providersLoaded || sending || changingAccount || isThreadStreaming}
                      className="group flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface/95 px-4 py-3 text-left text-sm text-fg-primary shadow-xs hover:border-border-strong hover:bg-surface-2 transition-colors duration-fast"
                    >
                      {prompt}
                      <ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0 text-fg-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-fg-primary" />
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
                  const msgApprovals = approvalsByMessageId.get(msg.id) ?? EMPTY_APPROVALS;
                  return (
                    <div key={msg.id} className="space-y-2">
                      <MessageRow
                        message={msg}
                        minion={minion}
                        delegations={delegationsByMessageId.get(msg.id) ?? EMPTY_DELEGATIONS}
                        hasPendingApproval={msgApprovals.some((a) => a.status === 'pending')}
                        pendingApprovalMinionIds={pendingApprovalMinionIds}
                        onRetry={retryHandler}
                        onOpenProviders={() => onOpenProviders(effectiveProvider.accountId)}
                        onOpenLibraryItem={onOpenLibraryItem}
                      />
                      {msgApprovals.length > 0 ? (
                        <div className="lg:pl-11 space-y-2">
                          {msgApprovals.map((card) => (
                            <Suspense key={card.id} fallback={<span role="status">Loading approval…</span>}>
                              <ActionApprovalCard
                                approval={card}
                                onManagePermissions={onManageApprovalPermissions}
                              />
                            </Suspense>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {unlinkedApprovals.length > 0 ? (
                  <div className="space-y-2">
                    {unlinkedApprovals.map((card) => (
                      <Suspense key={card.id} fallback={<span role="status">Loading approval…</span>}>
                        <ActionApprovalCard
                          approval={card}
                          onManagePermissions={onManageApprovalPermissions}
                        />
                      </Suspense>
                    ))}
                  </div>
                ) : null}
                {threadRemoteJobs.length > 0 ? (
                  <div className="space-y-2.5" data-testid="chat-remote-jobs-list">
                    {threadRemoteJobs.map((job) => (
                      <Suspense
                        key={job.id}
                        fallback={
                          <div
                            role="status"
                            className="rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs text-fg-secondary"
                          >
                            Loading remote run status…
                          </div>
                        }
                      >
                        <RemoteJobCard
                          job={job}
                          onJobUpdated={(updated) => {
                            if (
                              activeThreadId &&
                              (updated.status === 'completed' || updated.assistantMessageId)
                            ) {
                              void useChatStore
                                .getState()
                                .refreshScheduledMessages(activeThreadId)
                                .catch(() => {});
                            }
                          }}
                        />
                      </Suspense>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
            </div>
          </div>
        </div>

        {showLatest && messages.length > 0 ? (
          <div className="relative flex justify-center">
            <Button size="sm" variant="secondary" onClick={jumpToLatest} className="absolute bottom-2 shadow-sm">
              <ArrowDown className="h-3.5 w-3.5" /> Latest messages
            </Button>
          </div>
        ) : null}
        <span className="sr-only" role="status">{isThreadStreaming ? 'Generating a reply' : ''}</span>
        {/* Composer */}
        <footer className="shrink-0 border-t border-border-subtle bg-surface px-2.5 min-[900px]:px-5 py-2.5 min-[900px]:py-3">
          <div className="max-w-3xl mx-auto">
            {isolationBlockError ? (
              <div
                role="alert"
                data-testid="chat-isolation-blocked-banner"
                className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-fg-primary"
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger-ink" aria-hidden="true" />
                  <p className="leading-snug break-words">{isolationBlockError}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenProviders(effectiveProvider.accountId)}
                  >
                    Switch AI account
                  </Button>
                  <IconButton
                    aria-label="Dismiss protected knowledge notice"
                    size="sm"
                    onClick={() => setIsolationBlockError(null)}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
            ) : null}
            <div className="flex items-end gap-2 rounded-xl border border-border-strong bg-canvas px-3 py-1.5 focus-within:border-border-focus transition-colors duration-fast">
              <textarea
                ref={composerRef}
                rows={1}
                value={draft}
                onChange={(e) => activeThreadId && setDraft(activeThreadId, e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={`Message ${minion.name}…`}
                aria-label={`Message ${minion.name}`}
                readOnly={sending || !pageReady}
                className="min-w-0 flex-1 max-h-40 resize-none bg-transparent px-1 py-1.5 text-sm leading-relaxed text-fg-primary placeholder:text-fg-muted focus:outline-none"
              />
              {isThreadStreaming ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => void handleStop()}
                  aria-label="Stop generating"
                  className="shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop</span>
                </Button>
              ) : activeRemoteJob ? (
                <Button
                  variant="danger"
                  size="sm"
                  data-testid="composer-stop-remote-btn"
                  onClick={() =>
                    void useComputersStore
                      .getState()
                      .stopRemoteJob(activeRemoteJob.id)
                      .catch((err) => showToast(formatApiError(err)))
                  }
                  aria-label={`Stop remote run on ${activeRemoteJob.assignedComputerName}`}
                  className="shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop</span>
                </Button>
              ) : (
                <Button
                  variant="action"
                  size="sm"
                  onClick={() => void handleSendText(draft)}
                  disabled={
                    !draft.trim() ||
                    sending ||
                    changingAccount ||
                    !pageReady ||
                    (!assignedComputerId && !providersLoaded)
                  }
                  aria-label="Send message"
                  className="shrink-0"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  <span>Send</span>
                </Button>
              )}
            </div>
            <div className="mt-1.5 flex items-center justify-between px-1 font-mono text-2xs tabular-nums text-fg-muted">
              <span className="shrink-0">Enter to send · Shift+Enter for a new line</span>
              <span className="ml-3 truncate" data-testid="chat-composer-target">
                {assignedComputerName ? (
                  <>
                    {assignedComputerName}
                    {resolvedRemoteAccount ? ` · ${resolvedRemoteAccount.name}` : ' · Remote AI'}
                    {resolvedRemoteAccount?.defaultModel
                      ? ` · ${resolvedRemoteAccount.defaultModel}`
                      : ''}{' '}
                    · {permMeta.shortLabel}
                  </>
                ) : (
                  <>
                    {providersLoaded ? effectiveProvider.accountName : 'Checking AI tools…'}
                    {effectiveProvider.modelId ? ` · ${effectiveProvider.modelId}` : ''}
                    {minion.reasoningEffort ? ` · ${formatEffortLabel(minion.reasoningEffort)}` : ''} ·{' '}
                    {permMeta.shortLabel}
                  </>
                )}
              </span>
            </div>
          </div>
        </footer>
      </main>

      {threadsOpen && (
        <Suspense fallback={null}>
          <ThreadsDrawer
            minionId={minion.id}
            minionName={minion.name}
            open={threadsOpen}
            onClose={closeThreads}
          />
        </Suspense>
      )}
    </div>
  );
}
