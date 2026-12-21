import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CheckCheck,
  CheckCircle2,
  FileText,
  FolderPlus,
  MessageSquare,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
  Wand2,
} from 'lucide-react';
import { formatApiError, type ActionApproval, type AutomationRun } from '../lib/api';
import type { CrmFollowup } from '../lib/crmApi';
import type { BotExpression } from '../minions';
import { approvalProgress, findApprovalInState, useAppsStore } from '../stores/appsStore';
import { useAutomationsStore } from '../stores/automationsStore';
import { useMinionsStore } from '../stores/minionsStore';
import { PROVIDER_LABELS, useProvidersStore } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, DotText, cn } from '../ui';

const ActionApprovalCard = lazy(() =>
  import('./ActionApprovalCard').then((m) => ({ default: m.ActionApprovalCard })),
);
const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);
const UsageWarningLink = lazy(() =>
  import('./UsageWarningLink').then((m) => ({ default: m.UsageWarningLink })),
);

export type ReviewInChatResult = { ok: true } | { ok: false; message: string };

export interface MorningBriefingViewProps {
  onOpenAutomations: () => void;
  onOpenCalendar?: () => void;
  onOpenCrmFollowup?: (followupId: string) => void;
  onOpenUsage?: () => void;
  restoreUsageFocus?: boolean;
  onUsageFocusRestored?: () => void;
  onOpenMinionChat: (minionId: string, threadId?: string) => void | Promise<ReviewInChatResult>;
  onOpenLibraryItem?: (itemId: string) => void;
  onReviewApprovalInChat?: (approval: ActionApproval, signal: AbortSignal) => Promise<ReviewInChatResult>;
  onManageApprovalPermissions?: (approval: ActionApproval) => void;
}

function formatRunTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatTodayHeading(): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(new Date());
  } catch {
    return 'Today';
  }
}

function padCount(n: number): string {
  return String(Math.max(0, n)).padStart(2, '0');
}

export function MorningBriefingView({
  onOpenAutomations,
  onOpenCalendar,
  onOpenCrmFollowup,
  onOpenUsage,
  restoreUsageFocus = false,
  onUsageFocusRestored,
  onOpenMinionChat,
  onOpenLibraryItem,
  onReviewApprovalInChat,
  onManageApprovalPermissions,
}: MorningBriefingViewProps) {
  const minions = useMinionsStore((s) => s.minions);
  const defaultAccountId = useProvidersStore((s) => s.defaultAccountId);
  const defaultProviderId = useProvidersStore((s) => s.defaultProviderId);
  const appsLoaded = useAppsStore((s) => s.loaded);
  const livePendingApprovals = useAppsStore((s) => s.pendingApprovals);
  const approvalsByThreadId = useAppsStore((s) => s.approvalsByThreadId);
  const approvalsByChannelId = useAppsStore((s) => s.approvalsByChannelId);
  const briefingApprovals = useAppsStore((s) => s.briefingApprovals);
  const briefing = useAutomationsStore((s) => s.briefing);
  const loaded = useAutomationsStore((s) => s.loaded);
  const loadAutomationsData = useAutomationsStore((s) => s.loadAutomationsData);
  const refreshBriefing = useAutomationsStore((s) => s.refreshBriefing);
  const markBriefingRead = useAutomationsStore((s) => s.markBriefingRead);
  const stopRun = useAutomationsStore((s) => s.stopRun);
  const generateDigest = useAutomationsStore((s) => s.generateDigest);
  const triggerRunNow = useAutomationsStore((s) => s.triggerRunNow);
  const showToast = useToastStore((s) => s.showToast);

  const [generating, setGenerating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [rerunningId, setRerunningId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // A slow lookup must never take over the owner's next destination.
  const reviewRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => reviewRequest.current?.abort(), []);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [unavailableById, setUnavailableById] = useState<Record<string, string>>({});

  // Retain approvals seen during this Briefing visit so decided outcomes and
  // their "Review in chat" links stay visible after leaving pendingApprovals.
  const [visitApprovalOrder, setVisitApprovalOrder] = useState<string[]>([]);
  const [visitSnapshots, setVisitSnapshots] = useState<Record<string, ActionApproval>>({});
  const [pendingFollowups, setPendingFollowups] = useState<CrmFollowup[]>([]);

  useEffect(() => {
    if (!loaded) {
      void loadAutomationsData().catch((err) => showToast(formatApiError(err)));
    } else {
      void refreshBriefing().catch(() => {});
    }
    let alive = true;
    void import('../lib/crmApi')
      .then((m) => m.listCrmFollowups({ status: 'pending_approval', limit: 15 }))
      .then((res) => {
        if (alive) setPendingFollowups(res.items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [loaded, loadAutomationsData, refreshBriefing, showToast]);

  const currentPendingApprovals = useMemo(() => {
    const source = appsLoaded ? livePendingApprovals : (briefing?.pendingApprovals ?? []);
    return source.filter((card) => card.status === 'pending');
  }, [appsLoaded, briefing?.pendingApprovals, livePendingApprovals]);

  useEffect(() => {
    if (currentPendingApprovals.length === 0) return;
    setVisitApprovalOrder((prev) => {
      const existing = new Set(prev);
      const additions = currentPendingApprovals
        .map((c) => c.id)
        .filter((id) => !existing.has(id));
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
    setVisitSnapshots((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const card of currentPendingApprovals) {
        const prior = prev[card.id];
        if (!prior || approvalProgress(card) > approvalProgress(prior)) {
          next[card.id] = card;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [currentPendingApprovals]);

  // Resolve each visit-tracked card to its freshest state across appsStore so
  // confirmed outcomes (completed, declined, cancelled, error) render immediately.
  const displayedApprovals = useMemo(() => {
    const orderedIds = [...visitApprovalOrder];
    const seen = new Set(orderedIds);
    for (const card of currentPendingApprovals) {
      if (!seen.has(card.id)) {
        seen.add(card.id);
        orderedIds.push(card.id);
      }
    }

    const appsSlice = {
      approvalsByThreadId,
      approvalsByChannelId,
      briefingApprovals,
      pendingApprovals: livePendingApprovals,
    };

    const resolved: ActionApproval[] = [];
    for (const id of orderedIds) {
      const snapshot = visitSnapshots[id] ?? currentPendingApprovals.find((c) => c.id === id);
      const live = findApprovalInState(appsSlice, id, snapshot);
      if (live && snapshot) {
        resolved.push(approvalProgress(live) >= approvalProgress(snapshot) ? live : snapshot);
      } else if (live) {
        resolved.push(live);
      } else if (snapshot) {
        resolved.push(snapshot);
      }
    }
    return resolved;
  }, [
    approvalsByChannelId,
    approvalsByThreadId,
    briefingApprovals,
    currentPendingApprovals,
    livePendingApprovals,
    visitApprovalOrder,
    visitSnapshots,
  ]);

  const pendingCount = useMemo(
    () => displayedApprovals.filter((card) => card.status === 'pending').length,
    [displayedApprovals],
  );

  const digestRun = briefing?.runs.find((r) => r.triggerKind === 'briefing');
  const digestBusy = generating || digestRun?.status === 'running';
  const teamRuns: AutomationRun[] = (briefing?.runs ?? []).filter(
    (r) => r.triggerKind !== 'briefing',
  );
  const latestDigest = briefing?.latestDigest ?? null;

  const handleReviewApproval = async (card: ActionApproval) => {
    if (reviewingId === card.id) return;
    reviewRequest.current?.abort();
    const request = new AbortController();
    reviewRequest.current = request;
    setReviewingId(card.id);
    setUnavailableById((prev) => {
      if (!(card.id in prev)) return prev;
      const next = { ...prev };
      delete next[card.id];
      return next;
    });
    try {
      if (onReviewApprovalInChat) {
        const result = await onReviewApprovalInChat(card, request.signal);
        if (!request.signal.aborted && !result.ok) {
          setUnavailableById((prev) => ({ ...prev, [card.id]: result.message }));
        }
      } else if (card.minionId && card.threadId) {
        const res = await onOpenMinionChat(card.minionId, card.threadId);
        if (res && !res.ok) {
          setUnavailableById((prev) => ({ ...prev, [card.id]: res.message }));
          showToast(res.message);
        }
      } else {
        const msg = 'Original conversation is no longer available.';
        setUnavailableById((prev) => ({ ...prev, [card.id]: msg }));
        showToast(msg);
      }
    } catch (err) {
      const msg = formatApiError(err);
      setUnavailableById((prev) => ({ ...prev, [card.id]: msg }));
      showToast(msg);
    } finally {
      if (reviewRequest.current === request) {
        reviewRequest.current = null;
        setReviewingId(null);
      }
    }
  };

  const handleOpenRunChat = async (run: AutomationRun) => {
    if (!run.minionId || !run.threadId) return;
    const res = await onOpenMinionChat(run.minionId, run.threadId);
    if (res && !res.ok) {
      showToast(res.message);
    }
  };

  const handleGenerateDigest = async () => {
    setGenerating(true);
    try {
      const run = await generateDigest(defaultAccountId ?? defaultProviderId);
      if (run.status === 'completed') showToast('Executive digest updated.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await markBriefingRead(unreadRuns.map((r) => r.id));
      showToast('Morning Briefing marked as read.');
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshBriefing();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleRunAgain = async (run: AutomationRun) => {
    if (!run.automationId) return;
    setRerunningId(run.id);
    try {
      await triggerRunNow(run.automationId, defaultAccountId ?? defaultProviderId);
      showToast(`Running "${run.automationName}" again.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRerunningId(null);
    }
  };

  const unreadRuns = (briefing?.runs ?? []).filter(
    (r) => r.acknowledgedAt === null && r.completedAt !== null,
  );

  const completedCount = briefing?.completedCount ?? 0;
  const backupUsedCount = briefing?.backupUsedCount ?? 0;
  const failedCount = briefing?.failedCount ?? 0;

  return (
    <main
      aria-label="Morning Business Briefing"
      className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-canvas"
    >
      <header className="shrink-0 border-b border-border-subtle bg-surface px-3 min-[900px]:px-5 py-2.5 min-[900px]:py-3">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1
                ref={headingRef}
                tabIndex={-1}
                data-briefing-heading="true"
                className="inline-flex items-center text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-strong rounded"
              >
                <DotText
                  text="BRIEFING"
                  label={briefing?.greeting ?? 'Morning Briefing'}
                  height={16}
                />
              </h1>
              <span className="text-xs font-medium text-fg-muted">{formatTodayHeading()}</span>
            </div>
            <p className="mt-0.5 text-xs text-fg-secondary truncate">
              {briefing?.greeting ?? 'Good morning'} · Team results, pending approvals and priorities.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {unreadRuns.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mark all read</span>
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              aria-label="Refresh"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', refreshing && 'motion-safe:animate-spin')}
                aria-hidden="true"
              />
              <span className="hidden lg:inline">Refresh</span>
            </Button>
            {onOpenCalendar ? (
              <Button
                variant="secondary"
                size="sm"
                aria-label="Calendar"
                onClick={onOpenCalendar}
              >
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden lg:inline">Calendar</span>
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              aria-label="Automations"
              onClick={onOpenAutomations}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Schedules</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={digestBusy || minions.length === 0}
              onClick={() => void handleGenerateDigest()}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{digestBusy ? 'Preparing digest…' : 'Generate executive digest'}</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll approval-viewport px-3 min-[900px]:px-5 py-3.5 min-[900px]:py-4 [overflow-wrap:anywhere]">
        <div className="max-w-4xl mx-auto space-y-4">
          {/* Summary Metrics — Nothing OS KPI cards with dot-matrix counts */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div
              className={cn(
                'rounded-lg border bg-surface px-3 py-2.5 flex items-center justify-between gap-2 shadow-xs',
                pendingCount > 0 ? 'border-danger-border' : 'border-border-subtle',
              )}
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-fg-primary truncate">Needs approval</p>
                <p className="text-2xs text-fg-muted truncate">
                  {pendingCount > 0 ? 'Action waiting' : 'All clear'}
                </p>
              </div>
              <DotText
                text={padCount(pendingCount)}
                label={String(pendingCount)}
                height={18}
                className={pendingCount > 0 ? 'text-danger' : 'text-fg-primary'}
              />
            </div>

            <div className="rounded-lg border border-border-subtle bg-surface px-3 py-2.5 flex items-center justify-between gap-2 shadow-xs">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-fg-primary truncate">Completed</p>
                <p className="text-2xs text-fg-muted truncate">Scheduled runs</p>
              </div>
              <DotText
                text={padCount(completedCount)}
                label={String(completedCount)}
                height={18}
                className="text-fg-primary"
              />
            </div>

            <div className="rounded-lg border border-border-subtle bg-surface px-3 py-2.5 flex items-center justify-between gap-2 shadow-xs">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-fg-primary truncate">Used backup</p>
                <p className="text-2xs text-fg-muted truncate">Fallback model</p>
              </div>
              <DotText
                text={padCount(backupUsedCount)}
                label={String(backupUsedCount)}
                height={18}
                className="text-fg-secondary"
              />
            </div>

            <div
              className={cn(
                'rounded-lg border bg-surface px-3 py-2.5 flex items-center justify-between gap-2 shadow-xs',
                failedCount > 0 ? 'border-danger-border' : 'border-border-subtle',
              )}
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-fg-primary truncate">Needs attention</p>
                <p className="text-2xs text-fg-muted truncate">
                  {failedCount > 0 ? 'Check errors' : 'No issues'}
                </p>
              </div>
              <DotText
                text={padCount(failedCount)}
                label={String(failedCount)}
                height={18}
                className={failedCount > 0 ? 'text-danger' : 'text-fg-primary'}
              />
            </div>
          </div>

          {/* Pending & Recently Decided Approvals (retained for this Briefing visit) */}
          {displayedApprovals.length > 0 ? (
            <section aria-label="Pending overnight approvals" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
                  <ShieldAlert
                    className={cn(
                      'h-4 w-4 shrink-0',
                      pendingCount > 0 ? 'text-danger' : 'text-fg-muted',
                    )}
                    aria-hidden="true"
                  />
                  <span>
                    {pendingCount > 0
                      ? `Waiting for your approval (${pendingCount})`
                      : 'Decisions from this visit'}
                  </span>
                </div>
                {displayedApprovals.length > pendingCount && pendingCount > 0 ? (
                  <span className="font-mono text-2xs text-fg-muted">
                    {displayedApprovals.length - pendingCount} decided
                  </span>
                ) : null}
              </div>
              <div className="space-y-3">
                <Suspense fallback={null}>
                  {displayedApprovals.map((card) => (
                    <ActionApprovalCard
                      key={card.id}
                      approval={card}
                      onReviewInChat={(target) => void handleReviewApproval(target)}
                      onManagePermissions={onManageApprovalPermissions}
                      reviewBusy={reviewingId === card.id}
                      unavailableMessage={unavailableById[card.id] ?? null}
                    />
                  ))}
                </Suspense>
              </div>
            </section>
          ) : null}

          {pendingFollowups.length > 0 ? (
            <section aria-label="Customer follow-ups awaiting review" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
                  <CalendarClock className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
                  <span>Customer follow-ups waiting for review ({pendingFollowups.length})</span>
                </div>
              </div>
              <div className="space-y-2">
                {pendingFollowups.map((f) => (
                  <div
                    key={f.id}
                    className="rounded-lg border border-danger-border bg-surface px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-fg-primary truncate">{f.subject}</p>
                      <p className="text-[11px] text-fg-secondary truncate">
                        To {f.recipientName ? `${f.recipientName} <${f.recipientEmail}>` : f.recipientEmail}
                        {f.dealTitle ? ` · ${f.dealTitle}` : ''} · Draft v{f.draftRevision}
                      </p>
                    </div>
                    {onOpenCrmFollowup ? (
                      <Button
                        variant="action"
                        size="sm"
                        onClick={() => onOpenCrmFollowup(f.id)}
                      >
                        <span>Review in CRM</span>
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {onOpenUsage ? (
            <Suspense fallback={null}>
              <UsageWarningLink
                onOpenUsageBudgets={onOpenUsage}
                restoreFocus={restoreUsageFocus}
                onFocusSettled={(focusedLink) => {
                  if (!focusedLink) {
                    headingRef.current?.focus();
                  }
                  onUsageFocusRestored?.();
                }}
              />
            </Suspense>
          ) : null}

          {digestRun && digestRun.status !== 'completed' ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface p-3 text-xs text-fg-secondary"
            >
              <span>
                {digestBusy
                  ? 'Preparing your executive digest…'
                  : digestRun.errorText ?? 'Digest stopped.'}
              </span>
              {digestRun.status === 'running' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void stopRun(digestRun.id).catch((err) => showToast(formatApiError(err)))
                  }
                >
                  Stop digest
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* Executive Digest */}
          {latestDigest ? (
            <section className="rounded-lg border border-border-strong bg-surface p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar
                    characterId={latestDigest.minionCharacterId}
                    paletteId={latestDigest.minionPaletteId}
                    expression={digestRun?.status === 'running' ? 'working' : 'idle'}
                    staticFace={digestRun?.status !== 'running'}
                    size="sm"
                    name={latestDigest.minionName}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-fg-primary">
                        Executive Digest by {latestDigest.minionName}
                      </span>
                      <span className="rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-secondary">
                        {latestDigest.minionRoleName}
                      </span>
                      {latestDigest.selectionMode === 'auto' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                          <Wand2 className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>Auto</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="text-2xs text-fg-muted">
                      Updated {formatRunTime(latestDigest.completedAt ?? latestDigest.startedAt)}
                      {latestDigest.selectionReason ? ` · ${latestDigest.selectionReason}` : ''}
                    </p>
                  </div>
                </div>
              </div>
              <div className="rounded-md border border-border-subtle bg-surface-2 px-4 py-3 text-sm">
                <Suspense
                  fallback={<p className="whitespace-pre-wrap">{latestDigest.summaryMarkdown}</p>}
                >
                  <MarkdownContent content={latestDigest.summaryMarkdown} />
                </Suspense>
                {latestDigest.knowledgeCitations && latestDigest.knowledgeCitations.length > 0 ? (
                  <div
                    data-testid="knowledge-citations"
                    className="mt-2 pt-2 border-t border-border-subtle/70 flex flex-wrap items-center gap-1.5"
                  >
                    <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-fg-muted">
                      Sources used:
                    </span>
                    {latestDigest.knowledgeCitations.map((cite) => {
                      const verLabel = cite.restoredFromVersion
                        ? `v${cite.versionNumber} (from v${cite.restoredFromVersion})`
                        : `v${cite.versionNumber}`;
                      return (
                        <button
                          key={`${cite.itemId}:v${cite.versionNumber}`}
                          type="button"
                          onClick={() => onOpenLibraryItem?.(cite.itemId)}
                          className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover transition-colors duration-fast"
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
            </section>
          ) : null}

          {/* Overnight Team Updates */}
          <section className="space-y-3">
            <h2 className="font-mono text-2xs font-semibold uppercase tracking-[0.08em] text-fg-muted">
              Team updates ({teamRuns.length})
            </h2>

            {teamRuns.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-center space-y-3">
                <Sun className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
                <p className="text-sm font-semibold text-fg-primary">No team updates yet</p>
                <p className="text-xs text-fg-secondary max-w-md mx-auto">
                  Schedule a routine to see your team’s results and review requests here.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <Button variant="primary" size="sm" onClick={onOpenAutomations}>
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Set up a schedule</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {teamRuns.map((run) => (
                  <article
                    key={run.id}
                    className={cn(
                      'rounded-lg border bg-surface p-3.5 shadow-xs space-y-3',
                      run.status === 'needs_approval' || run.status === 'failed'
                        ? 'border-danger-border'
                        : 'border-border-subtle',
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          characterId={run.minionCharacterId}
                          paletteId={run.minionPaletteId}
                          expression={
                            (run.status === 'needs_approval'
                              ? 'waiting'
                              : run.status === 'running'
                                ? 'working'
                                : run.status === 'failed'
                                  ? 'error'
                                  : 'idle') as BotExpression
                          }
                          staticFace={run.status !== 'running'}
                          size="sm"
                          name={run.minionName}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-fg-primary">
                              {run.automationName}
                            </span>
                            <span className="text-xs text-fg-secondary">
                              {run.minionName} ({run.minionRoleName})
                            </span>
                            <span className="text-2xs text-fg-muted">
                              · {formatRunTime(run.completedAt ?? run.startedAt)}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={cn(
                                'rounded-full border px-2 py-0.5 text-2xs font-medium',
                                run.status === 'needs_approval' || run.status === 'failed'
                                  ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                  : run.status === 'running'
                                    ? 'border-border-strong bg-accent text-accent-fg'
                                    : 'border-border-subtle bg-subtle text-fg-secondary',
                              )}
                            >
                              {run.status === 'completed'
                                ? 'Completed'
                                : run.status === 'needs_approval'
                                  ? 'Waiting for approval'
                                  : run.status === 'running'
                                    ? 'Running…'
                                    : run.status === 'stopped'
                                      ? 'Stopped'
                                      : 'Needs attention'}
                            </span>

                            {run.finishCheckPassed ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 text-2xs font-medium text-fg-secondary">
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                {run.finishCheckSummary ?? 'Finish checks passed'}
                              </span>
                            ) : run.finishCheckPassed === false && run.finishCheckSummary ? (
                              <span className="rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-medium text-danger-ink">
                                {run.finishCheckSummary}
                              </span>
                            ) : null}

                            {run.selectionMode === 'auto' ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                                <Wand2 className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>Auto</span>
                              </span>
                            ) : null}

                            {run.fallbackState === 'blocked_after_action' ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-semibold text-danger-ink">
                                <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                                <span>No automatic retry</span>
                              </span>
                            ) : run.usedBackupModel ? (
                              <span
                                title={run.fallbackReason ?? run.backupReason ?? 'Automatically switched to fallback model'}
                                className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-primary"
                              >
                                {run.fallbackState === 'used_auto_fallback' ? 'Auto fallback' : 'Backup'}:{' '}
                                {run.providerId ? PROVIDER_LABELS[run.providerId] : 'fallback'}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {run.minionId && run.threadId ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleOpenRunChat(run)}
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Open in chat</span>
                          </Button>
                        ) : null}
                        {run.minionId && run.status === 'completed' && run.summaryMarkdown.trim() ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={async () => {
                              try {
                                const { saveDeliverableToLibrary } = await import('../lib/libraryApi');
                                await saveDeliverableToLibrary({
                                  minionId: run.minionId!,
                                  title: `${run.automationName} (${run.minionName})`.slice(0, 120),
                                  content: run.summaryMarkdown,
                                  threadId: run.threadId,
                                  messageId: run.messageId,
                                  automationId: run.automationId,
                                  automationName: run.automationName,
                                  automationRunId: run.id,
                                });
                                showToast(`Saved “${run.automationName}” to Library.`);
                              } catch (err) {
                                showToast(formatApiError(err));
                              }
                            }}
                          >
                            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Save to Library</span>
                          </Button>
                        ) : null}
                        {run.completedAt === null ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void stopRun(run.id).catch((err) => showToast(formatApiError(err)))
                            }
                          >
                            <Square className="h-3 w-3" aria-hidden="true" />
                            Stop
                          </Button>
                        ) : run.automationId ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={
                              rerunningId === run.id ||
                              teamRuns.some(
                                (r) => r.automationId === run.automationId && r.completedAt === null,
                              )
                            }
                            onClick={() => void handleRunAgain(run)}
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            <span>Run again</span>
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {run.selectionReason ? (
                      <p className="rounded-md border border-border-subtle bg-surface-2 px-3 py-1.5 text-2xs text-fg-secondary">
                        {run.selectionReason}
                      </p>
                    ) : null}

                    {run.fallbackState === 'blocked_after_action' ? (
                      <div
                        role="status"
                        className="rounded-md border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-fg-primary space-y-1"
                      >
                        <p className="font-semibold text-danger-ink">
                          Stopped — no automatic retry
                        </p>
                        <p className="text-fg-secondary">
                          {run.fallbackReason ??
                            run.errorText ??
                            'Review the action in your app before running this schedule again.'}
                        </p>
                      </div>
                    ) : run.fallbackReason || run.backupReason ? (
                      <p className="rounded-md border border-border-subtle bg-surface-2 px-3 py-1.5 text-2xs text-fg-secondary">
                        {run.fallbackReason ?? run.backupReason}
                      </p>
                    ) : null}

                    {run.summaryMarkdown ? (
                      <div className="rounded-md border border-border-subtle bg-surface-2 px-3.5 py-2.5 text-sm">
                        <Suspense
                          fallback={<p className="whitespace-pre-wrap">{run.summaryMarkdown}</p>}
                        >
                          <MarkdownContent content={run.summaryMarkdown} />
                        </Suspense>
                        {run.knowledgeCitations && run.knowledgeCitations.length > 0 ? (
                          <div
                            data-testid="knowledge-citations"
                            className="mt-2 pt-2 border-t border-border-subtle/70 flex flex-wrap items-center gap-1.5"
                          >
                            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-fg-muted">
                              Sources used:
                            </span>
                            {run.knowledgeCitations.map((cite) => {
                              const verLabel = cite.restoredFromVersion
                                ? `v${cite.versionNumber} (from v${cite.restoredFromVersion})`
                                : `v${cite.versionNumber}`;
                              return (
                                <button
                                  key={`${cite.itemId}:v${cite.versionNumber}`}
                                  type="button"
                                  onClick={() => onOpenLibraryItem?.(cite.itemId)}
                                  className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover transition-colors duration-fast"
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
                    ) : null}
                    {run.errorText && run.fallbackState !== 'blocked_after_action' ? (
                      <p className="text-xs font-medium text-danger-ink">{run.errorText}</p>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
