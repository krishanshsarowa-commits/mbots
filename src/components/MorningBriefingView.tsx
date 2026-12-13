import { lazy, Suspense, useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  MessageSquare,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
} from 'lucide-react';
import { formatApiError, type AutomationRun } from '../lib/api';
import { useAppsStore } from '../stores/appsStore';
import { useAutomationsStore } from '../stores/automationsStore';
import { useMinionsStore } from '../stores/minionsStore';
import { PROVIDER_LABELS, useProvidersStore } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, cn } from '../ui';

const ActionApprovalCard = lazy(() =>
  import('./ActionApprovalCard').then((m) => ({ default: m.ActionApprovalCard })),
);
const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);

export interface MorningBriefingViewProps {
  onOpenAutomations: () => void;
  onOpenMinionChat: (minionId: string, threadId?: string) => void;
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
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    }).format(new Date());
  } catch {
    return 'Today';
  }
}

export function MorningBriefingView({
  onOpenAutomations,
  onOpenMinionChat,
}: MorningBriefingViewProps) {
  const minions = useMinionsStore((s) => s.minions);
  const defaultProviderId = useProvidersStore((s) => s.defaultProviderId);
  const appsLoaded = useAppsStore((s) => s.loaded);
  const livePendingApprovals = useAppsStore((s) => s.pendingApprovals);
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

  useEffect(() => {
    if (!loaded) {
      void loadAutomationsData().catch((err) => showToast(formatApiError(err)));
    } else {
      void refreshBriefing().catch(() => {});
    }
  }, [loaded, loadAutomationsData, refreshBriefing, showToast]);

  const pendingApprovals = (appsLoaded ? livePendingApprovals : briefing?.pendingApprovals ?? [])
    .filter((card) => card.status === 'pending');
  const digestRun = briefing?.runs.find((r) => r.triggerKind === 'briefing');
  const digestBusy = generating || digestRun?.status === 'running';
  const teamRuns: AutomationRun[] = (briefing?.runs ?? []).filter(
    (r) => r.triggerKind !== 'briefing',
  );
  const latestDigest = briefing?.latestDigest ?? null;

  const handleGenerateDigest = async () => {
    setGenerating(true);
    try {
      const run = await generateDigest(defaultProviderId);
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
      await triggerRunNow(run.automationId, defaultProviderId);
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

  return (
    <main aria-label="Morning Business Briefing" className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-canvas">
      <header className="shrink-0 border-b border-border-subtle bg-surface px-4 lg:px-6 py-3">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sun className="h-5 w-5 text-amber-500" aria-hidden="true" />
              <h1 className="text-lg font-semibold tracking-tight text-fg-primary">
                {briefing?.greeting ?? 'Good morning'}
              </h1>
              <span className="text-xs text-fg-muted">{formatTodayHeading()}</span>
            </div>
            <p className="mt-0.5 text-xs text-fg-secondary">
              Your team’s latest work, open decisions and priorities for today.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
                className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')}
                aria-hidden="true"
              />
              <span className="hidden lg:inline">Refresh</span>
            </Button>
            <Button variant="secondary" size="sm" aria-label="Automations" onClick={onOpenAutomations}>
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Automations</span>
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

      <div className="flex-1 overflow-y-auto mbots-scroll px-4 lg:px-6 py-4 [overflow-wrap:anywhere]">
        <div className="max-w-4xl mx-auto space-y-4">
          {/* Summary Metrics */}
          <div className="grid grid-cols-4 gap-2 lg:gap-2.5">
            <div className="rounded-xl border border-border-subtle bg-surface p-2 lg:p-3.5 shadow-xs">
              <p className="text-2xs font-medium text-fg-secondary">Completed</p>
              <p className="mt-1 text-xl font-semibold text-fg-primary">
                {briefing?.completedCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-border-subtle bg-surface p-2 lg:p-3.5 shadow-xs">
              <p className="text-2xs font-medium text-fg-secondary">Needs approval</p>
              <p
                className={cn(
                  'mt-1 text-xl font-semibold',
                  pendingApprovals.length > 0
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-fg-primary',
                )}
              >
                {pendingApprovals.length}
              </p>
            </div>
            <div className="rounded-xl border border-border-subtle bg-surface p-2 lg:p-3.5 shadow-xs">
              <p className="text-2xs font-medium text-fg-secondary">Used backup</p>
              <p className="mt-1 text-xl font-semibold text-violet-600 dark:text-violet-400">
                {briefing?.backupUsedCount ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-border-subtle bg-surface p-2 lg:p-3.5 shadow-xs">
              <p className="text-2xs font-medium text-fg-secondary">Needs attention</p>
              <p
                className={cn(
                  'mt-1 text-xl font-semibold',
                  (briefing?.failedCount ?? 0) > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-fg-primary',
                )}
              >
                {briefing?.failedCount ?? 0}
              </p>
            </div>
          </div>

          {/* Needs Approval Right Now */}
          {pendingApprovals.length > 0 ? (
            <section aria-label="Pending overnight approvals" className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
                <ShieldAlert className="h-4 w-4 text-amber-500" aria-hidden="true" />
                <span>Waiting for your approval ({pendingApprovals.length})</span>
              </div>
              <div className="space-y-3">
                <Suspense fallback={null}>
                  {pendingApprovals.map((card) => (
                    <ActionApprovalCard key={card.id} approval={card} />
                  ))}
                </Suspense>
              </div>
            </section>
          ) : null}

          {digestRun && digestRun.status !== 'completed' ? (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface p-3 text-xs text-fg-secondary">
              {digestBusy ? 'Preparing your executive digest…' : digestRun.errorText ?? 'Digest stopped.'}
              {digestRun.status === 'running' ? (
                <Button size="sm" variant="secondary" onClick={() => void stopRun(digestRun.id).catch((err) => showToast(formatApiError(err)))}>
                  Stop digest
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* Executive Digest */}
          {latestDigest ? (
            <section className="rounded-2xl border border-accent/30 bg-accent-subtle/40 p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <Avatar
                    characterId={latestDigest.minionCharacterId}
                    paletteId={latestDigest.minionPaletteId}
                    size="sm"
                    name={latestDigest.minionName}
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-fg-primary">
                        Executive Digest by {latestDigest.minionName}
                      </span>
                      <span className="rounded-full bg-accent/15 px-2 py-0.5 text-2xs font-medium text-accent dark:text-indigo-300">
                        {latestDigest.minionRoleName}
                      </span>
                    </div>
                    <p className="text-2xs text-fg-muted">
                      Updated {formatRunTime(latestDigest.completedAt ?? latestDigest.startedAt)}
                    </p>
                  </div>
                </div>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface px-4 py-3 text-sm">
                <Suspense fallback={<p className="whitespace-pre-wrap">{latestDigest.summaryMarkdown}</p>}>
                  <MarkdownContent content={latestDigest.summaryMarkdown} />
                </Suspense>
              </div>
            </section>
          ) : null}

          {/* Overnight Team Updates */}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-fg-primary">
              Team updates ({teamRuns.length})
            </h2>

            {teamRuns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center space-y-3">
                <Sun className="mx-auto h-7 w-7 text-amber-500/80" aria-hidden="true" />
                <p className="text-sm font-semibold text-fg-primary">
                  No team updates yet
                </p>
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
                    className="rounded-xl border border-border-subtle bg-surface p-4 shadow-xs space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          characterId={run.minionCharacterId}
                          paletteId={run.minionPaletteId}
                          size="sm"
                          name={run.minionName}
                          status={run.status === 'running' ? 'busy' : undefined}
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
                                'rounded-full px-2 py-0.5 text-2xs font-medium',
                                run.status === 'completed'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : run.status === 'needs_approval'
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : run.status === 'running'
                                      ? 'bg-accent-subtle text-accent dark:text-indigo-300'
                                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                              )}
                            >
                              {run.status === 'completed'
                                ? 'Completed'
                                : run.status === 'needs_approval'
                                  ? 'Waiting on approval'
                                  : run.status === 'running'
                                    ? 'Running…'
                                    : run.status === 'stopped' ? 'Stopped' : 'Needs attention'}
                            </span>

                            {run.finishCheckPassed ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-2xs font-medium text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                {run.finishCheckSummary ?? 'Finish checks passed'}
                              </span>
                            ) : run.finishCheckPassed === false && run.finishCheckSummary ? (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-2xs font-medium text-amber-700 dark:text-amber-300">
                                {run.finishCheckSummary}
                              </span>
                            ) : null}

                            {run.usedBackupModel ? (
                              <span
                                title={run.backupReason ?? 'Automatically switched to backup model'}
                                className="rounded-full bg-violet-500/15 px-2 py-0.5 text-2xs font-medium text-violet-700 dark:text-violet-300"
                              >
                                Backup: {run.providerId ? PROVIDER_LABELS[run.providerId] : 'fallback'}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {run.minionId && run.threadId ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onOpenMinionChat(run.minionId!, run.threadId!)}
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Open in chat</span>
                          </Button>
                        ) : null}
                        {run.completedAt === null ? (
                          <Button variant="secondary" size="sm"
                            onClick={() => void stopRun(run.id).catch((err) => showToast(formatApiError(err)))}>
                            <Square className="h-3 w-3" aria-hidden="true" />
                            Stop
                          </Button>
                        ) : run.automationId ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={rerunningId === run.id || teamRuns.some((r) => r.automationId === run.automationId && r.completedAt === null)}
                            onClick={() => void handleRunAgain(run)}
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            <span>Run again</span>
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {run.backupReason ? (
                      <p className="rounded-lg border border-violet-500/20 bg-violet-500/8 px-3 py-1.5 text-2xs text-violet-700 dark:text-violet-300">
                        {run.backupReason}
                      </p>
                    ) : null}

                    {run.summaryMarkdown ? (
                      <div className="rounded-lg border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm">
                        <Suspense fallback={<p className="whitespace-pre-wrap">{run.summaryMarkdown}</p>}>
                          <MarkdownContent content={run.summaryMarkdown} />
                        </Suspense>
                      </div>
                    ) : null}
                    {run.errorText ? (
                      <p className="text-xs text-rose-700 dark:text-rose-300">{run.errorText}</p>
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
