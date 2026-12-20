import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  Globe,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  formatApiError,
  type Automation,
  type StarterAutomationTemplate,
} from '../lib/api';
import { useAutomationsStore } from '../stores/automationsStore';
import { useBotExpression } from '../stores/botActivityStore';
import { useBrowserStore } from '../stores/browserStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useProvidersStore } from '../stores/providersStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, BotStatusBadge, Button, DotText, IndustrialBackdrop, RoleBadge, cn } from '../ui';
import { formatScheduleSummary } from '../lib/scheduleFormat';
import { StarterFlowCard } from './StarterFlowCard';

const AutomationEditorModal = lazy(() =>
  import('./AutomationEditorModal').then((m) => ({ default: m.AutomationEditorModal })),
);

export interface AutomationsViewProps {
  onOpenBriefing: () => void;
  onOpenCalendar?: () => void;
  onOpenMinionChat: (minionId: string) => void;
  onOpenHire: () => void;
}

function formatNextRun(ts: number | null): string {
  if (!ts) return 'Paused';
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return 'Scheduled';
  }
}

function ScheduleBotBadge({
  minion,
  activeRunStatus,
}: {
  minion: { id: string; name: string; characterId: import('../minions').MinionCharacterId; paletteId: import('../minions').MinionPaletteId };
  activeRunStatus?: 'running' | 'needs_approval' | string;
}) {
  const liveExpression = useBotExpression(minion.id);
  const expression =
    activeRunStatus === 'needs_approval'
      ? 'waiting'
      : activeRunStatus === 'running'
        ? 'working'
        : liveExpression;
  return (
    <Avatar
      characterId={minion.characterId}
      paletteId={minion.paletteId}
      expression={expression}
      size="sm"
      name={minion.name}
      className="mt-0.5 shrink-0"
    />
  );
}

function ScheduleBotStatus({
  minionId,
  activeRunStatus,
}: {
  minionId: string;
  activeRunStatus?: 'running' | 'needs_approval' | string;
}) {
  const liveExpression = useBotExpression(minionId);
  const expression =
    activeRunStatus === 'needs_approval'
      ? 'waiting'
      : activeRunStatus === 'running'
        ? 'working'
        : liveExpression;
  return <BotStatusBadge expression={expression} />;
}

export function AutomationsView({
  onOpenBriefing,
  onOpenCalendar,
  onOpenMinionChat,
  onOpenHire,
}: AutomationsViewProps) {
  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const defaultAccountId = useProvidersStore((s) => s.defaultAccountId);
  const defaultProviderId = useProvidersStore((s) => s.defaultProviderId);
  const backupAccountId = useProvidersStore((s) => s.backupAccountId);
  const backupProviderId = useProvidersStore((s) => s.backupProviderId);
  const workflowsByMinionId = useBrowserStore((s) => s.workflowsByMinionId);
  const templates = useAutomationsStore((s) => s.templates);
  const automations = useAutomationsStore((s) => s.automations);
  const runs = useAutomationsStore((s) => s.runs);
  const autostart = useAutomationsStore((s) => s.autostart);
  const loaded = useAutomationsStore((s) => s.loaded);
  const loadAutomationsData = useAutomationsStore((s) => s.loadAutomationsData);
  const toggleAutomation = useAutomationsStore((s) => s.toggleAutomation);
  const removeAutomation = useAutomationsStore((s) => s.removeAutomation);
  const triggerRunNow = useAutomationsStore((s) => s.triggerRunNow);
  const stopRun = useAutomationsStore((s) => s.stopRun);
  const toggleAutostart = useAutomationsStore((s) => s.toggleAutostart);
  const showToast = useToastStore((s) => s.showToast);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAuto, setEditingAuto] = useState<Automation | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<StarterAutomationTemplate | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused'>('all');

  useEffect(() => {
    if (!loaded) {
      void loadAutomationsData().catch((err) => showToast(formatApiError(err)));
    }
  }, [loaded, loadAutomationsData, showToast]);

  const minionMap = useMemo(() => new Map(minions.map((m) => [m.id, m])), [minions]);
  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  const handleToggleEnabled = async (auto: Automation) => {
    setBusyId(auto.id);
    try {
      await toggleAutomation(auto.id, !auto.enabled);
      showToast(auto.enabled ? `Paused "${auto.name}".` : `Resumed "${auto.name}".`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (auto: Automation) => {
    setBusyId(auto.id);
    try {
      await triggerRunNow(auto.id, defaultAccountId ?? defaultProviderId);
      showToast(`Started "${auto.name}" now.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (auto: Automation) => {
    try {
      await removeAutomation(auto.id);
      setConfirmDeleteId(null);
      showToast(`Deleted "${auto.name}".`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleToggleAutostart = async () => {
    setAutostartBusy(true);
    try {
      const next = await toggleAutostart(!autostart.enabled);
      showToast(
        next.enabled
          ? 'M Bots will launch at sign-in to keep schedules on time.'
          : 'Turned off launch at sign-in.',
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setAutostartBusy(false);
    }
  };

  const activeCount = automations.filter((a) => a.enabled).length;
  const pausedCount = automations.length - activeCount;
  const visibleAutomations = useMemo(() => {
    if (statusFilter === 'active') return automations.filter((a) => a.enabled);
    if (statusFilter === 'paused') return automations.filter((a) => !a.enabled);
    return automations;
  }, [automations, statusFilter]);

  return (
    <div className="relative flex-1 min-w-0 h-full overflow-hidden bg-canvas">
      <IndustrialBackdrop />
      <main
        aria-label="Scheduled Automations"
        className="relative z-10 flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      >
        <header className="shrink-0 border-b border-border-subtle bg-surface/95 px-3 min-[900px]:px-5 py-2.5 min-[900px]:py-3">
          <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="inline-flex items-center text-fg-primary">
                  <DotText text="SCHEDULES" label="Automations" height={17} />
                </h1>
                {activeCount > 0 ? (
                  <span className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 font-mono text-2xs font-semibold text-fg-primary">
                    {activeCount} active
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-fg-secondary">
                Keep M Bots open for scheduled work. Missed runs can catch up within 12 hours.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenCalendar ? (
                <Button variant="secondary" size="sm" onClick={onOpenCalendar}>
                  <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Calendar</span>
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" onClick={onOpenBriefing}>
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Morning Briefing</span>
              </Button>
              <Button
                variant="action"
                size="sm"
                disabled={minions.length === 0}
                onClick={() => {
                  setEditingAuto(null);
                  setSelectedTemplate(null);
                  setEditorOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New automation</span>
              </Button>
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto mbots-scroll px-4 lg:px-6 py-4 [overflow-wrap:anywhere]">
          <div className="max-w-5xl mx-auto space-y-5">
          {/* Background startup bar */}
          {autostart.supported ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface px-4 py-3 shadow-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-subtle text-fg-primary">
                  <Power className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-fg-primary">
                    Launch M Bots at sign-in
                  </p>
                  <p className="text-2xs text-fg-muted">{autostart.note}</p>
                </div>
              </div>
              <Button
                variant={autostart.enabled ? 'secondary' : 'ghost'}
                size="sm"
                className="shrink-0 whitespace-nowrap"
                aria-pressed={autostart.enabled}
                aria-label="Launch M Bots at sign-in"
                disabled={autostartBusy}
                onClick={() => void handleToggleAutostart()}
              >
                {autostart.enabled ? 'Turn off' : 'Turn on'}
              </Button>
            </div>
          ) : null}

          {minions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border-strong bg-surface p-8 text-center space-y-3">
              <CalendarClock className="mx-auto h-7 w-7 text-fg-muted" aria-hidden="true" />
              <p className="text-sm font-semibold text-fg-primary">Hire a teammate first</p>
              <p className="text-xs text-fg-secondary max-w-md mx-auto">
                Once you hire a CFO, Sales Exec, or Ops Manager, you can schedule daily or weekly routines here.
              </p>
              <Button variant="primary" size="sm" onClick={onOpenHire}>
                Hire a minion
              </Button>
            </div>
          ) : (
            <>
              {/* Active & Paused Automations with derived All/Active/Paused KPI counts & filter pills */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-mono text-sm font-semibold text-fg-primary">
                    Your schedules ({automations.length})
                  </h2>

                  <div
                    role="group"
                    aria-label="Filter schedules"
                    className="inline-flex items-center rounded-lg border border-border-subtle bg-surface p-0.5"
                  >
                    {(
                      [
                        { id: 'all', label: 'All', count: automations.length },
                        { id: 'active', label: 'Active', count: activeCount },
                        { id: 'paused', label: 'Paused', count: pausedCount },
                      ] as const
                    ).map((item) => {
                      const active = statusFilter === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setStatusFilter(item.id)}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-fast',
                            active
                              ? 'bg-accent text-accent-fg shadow-xs'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          <span>{item.label}</span>
                          <span
                            className={cn(
                              'rounded-full px-1.5 py-0.2 text-[10px]',
                              active ? 'bg-accent-fg/15 text-accent-fg' : 'bg-subtle text-fg-muted',
                            )}
                          >
                            {item.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {automations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border-strong bg-surface p-7 text-center space-y-2">
                    <p className="font-mono text-sm font-semibold text-fg-primary">
                      No scheduled automations yet
                    </p>
                    <p className="text-xs text-fg-secondary max-w-md mx-auto">
                      Pick a starter schedule below or click <strong>New automation</strong> to have your team prepare overnight updates for your Morning Briefing.
                    </p>
                  </div>
                ) : visibleAutomations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border-strong bg-surface p-6 text-center space-y-1.5">
                    <p className="text-sm font-medium text-fg-primary">
                      {statusFilter === 'active' ? 'No active schedules' : 'No paused schedules'}
                    </p>
                    <p className="text-xs text-fg-muted">
                      Switch back to All to view every schedule.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {visibleAutomations.map((auto) => {
                      const minion = minionMap.get(auto.minionId);
                      const role = minion ? roleMap.get(minion.roleId) : undefined;
                      const wf = auto.workflowId
                        ? (workflowsByMinionId[auto.minionId] ?? []).find(
                            (w) => w.id === auto.workflowId,
                          )
                        : null;
                      const activeRun = runs.find(
                        (r) => r.automationId === auto.id && r.completedAt === null,
                      );
                      const hasBackup = Boolean(
                        minion?.backupProviderAccountId ||
                          minion?.backupProviderId ||
                          backupAccountId ||
                          backupProviderId,
                      );
                      const isConfirmDelete = confirmDeleteId === auto.id;

                      return (
                        <div
                          key={auto.id}
                          className={cn(
                            'rounded-xl border bg-surface p-4 shadow-xs space-y-3',
                            auto.enabled ? 'border-border-subtle' : 'border-dashed border-border-strong',
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-start gap-3 min-w-0">
                              {minion ? (
                                <ScheduleBotBadge
                                  minion={minion}
                                  activeRunStatus={activeRun?.status}
                                />
                              ) : null}
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-semibold text-fg-primary">
                                    {auto.name}
                                  </span>
                                  {minion ? (
                                    <button
                                      type="button"
                                      onClick={() => onOpenMinionChat(minion.id)}
                                      className="text-xs font-medium text-fg-primary underline underline-offset-2 hover:opacity-80"
                                    >
                                      {minion.name}
                                    </button>
                                  ) : null}
                                  {role ? <RoleBadge label={role.name} tone={role.tone} /> : null}
                                  {minion ? (
                                    <ScheduleBotStatus
                                      minionId={minion.id}
                                      activeRunStatus={activeRun?.status}
                                    />
                                  ) : null}
                                </div>

                                <div className="flex items-center gap-2 flex-wrap text-2xs text-fg-muted">
                                  <span className="inline-flex items-center gap-1 font-medium text-fg-secondary">
                                    <Clock className="h-3 w-3" aria-hidden="true" />
                                    {formatScheduleSummary(
                                      auto.scheduleKind,
                                      auto.scheduleTime,
                                      auto.scheduleDays,
                                      auto.intervalHours,
                                    )}
                                  </span>
                                  <span>{auto.enabled ? `· Next ${formatNextRun(auto.nextRunAt)}` : '· Paused'}</span>
                                  {wf ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 font-medium text-fg-primary">
                                      <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                                      {wf.name}
                                    </span>
                                  ) : null}
                                  {auto.finishCheck.requiredTerms.length > 0 ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2 py-0.5 font-medium text-fg-primary">
                                      <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                                      {auto.finishCheck.requiredTerms.length} required{' '}
                                      {auto.finishCheck.requiredTerms.length === 1 ? 'topic' : 'topics'}
                                    </span>
                                  ) : null}
                                  {hasBackup ? (
                                    <span className="rounded-full border border-border-subtle bg-subtle px-2 py-0.5 font-medium text-fg-secondary">
                                      Backup set
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {activeRun?.status === 'needs_approval' ? (
                                <Button size="sm" variant="secondary" onClick={onOpenBriefing}>Review request</Button>
                              ) : null}
                              {activeRun ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => void stopRun(activeRun.id).catch((err) => showToast(formatApiError(err)))}
                                >
                                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                                  <span>Stop</span>
                                </Button>
                              ) : (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busyId === auto.id}
                                  onClick={() => void handleRunNow(auto)}
                                >
                                  <Play className="h-3 w-3" aria-hidden="true" />
                                  <span>Run now</span>
                                </Button>
                              )}

                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busyId === auto.id}
                                title={auto.enabled ? "Pause future runs" : "Resume future runs"}
                                onClick={() => void handleToggleEnabled(auto)}
                              >
                                {auto.enabled ? (
                                  <>
                                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Pause</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Resume</span>
                                  </>
                                )}
                              </Button>

                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Edit ${auto.name}`}
                                onClick={() => {
                                  setEditingAuto(auto);
                                  setSelectedTemplate(null);
                                  setEditorOpen(true);
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>

                              {activeRun ? null : isConfirmDelete ? (
                                <div className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-1 text-2xs">
                                  <button
                                    type="button"
                                    onClick={() => void handleDelete(auto)}
                                    className="rounded-full bg-danger px-2.5 py-0.5 font-semibold text-white hover:bg-danger-hover"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-1.5 text-fg-secondary hover:text-fg-primary"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Delete ${auto.name}`}
                                  onClick={() => setConfirmDeleteId(auto.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </Button>
                              )}
                            </div>
                          </div>

                          <p className="text-xs text-fg-secondary leading-relaxed">
                            {auto.prompt}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Recent Run History */}
              {runs.length > 0 ? (
                <details open className="space-y-2.5">
                  <summary className="cursor-pointer text-sm font-semibold text-fg-primary">
                    Recent runs
                  </summary>
                  <div className="rounded-xl border border-border-subtle bg-surface divide-y divide-border-subtle overflow-hidden">
                    {runs.slice(0, 8).map((run) => (
                      <div
                        key={run.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                          <span
                            className={cn(
                              'h-2 w-2 shrink-0 rounded-full',
                              run.status === 'completed'
                                ? 'bg-fg-primary'
                                : run.status === 'running'
                                  ? 'bg-fg-secondary motion-safe:animate-pulse'
                                  : 'bg-danger',
                            )}
                            aria-hidden="true"
                          />
                          <span className="font-medium text-fg-primary truncate">
                            {run.automationName}
                          </span>
                          <span className="text-fg-muted">· {run.minionName}</span>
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
                            <span className="rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-2xs font-medium text-fg-secondary">
                              {run.fallbackState === 'used_auto_fallback'
                                ? 'Auto fallback used'
                                : 'Backup model used'}
                            </span>
                          ) : null}
                          {run.status === 'needs_approval' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 text-2xs font-medium text-danger-ink">
                              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                              Needs approval
                            </span>
                          ) : null}
                        </div>

                        <span className="min-w-0 text-2xs text-fg-secondary">
                          {run.status === 'needs_approval' ? 'Review in Morning Briefing'
                            : run.status === 'stopped' ? 'Stopped'
                            : run.status === 'running' ? 'Running…'
                            : run.fallbackState === 'blocked_after_action'
                              ? (run.fallbackReason ?? run.errorText ?? 'Stopped — no automatic retry')
                            : run.finishCheckSummary ?? run.errorText ?? 'Completed'}
                        </span>
                        {run.selectionReason ? (
                          <p className="w-full text-2xs text-fg-muted pl-4">
                            {run.selectionReason}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}
              {/* Six Mini-Flow Starter Templates (3/2/1 responsive grid) */}
              {templates.length > 0 ? (
                <section aria-label="Starter schedules" className="space-y-2.5">
                  <div className="flex items-center gap-2 font-mono text-2xs font-semibold uppercase tracking-[0.08em] text-fg-muted">
                    <span
                      aria-hidden="true"
                      className="flex h-4 w-4 items-center justify-center rounded-full bg-[var(--action-red)] text-white"
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                    </span>
                    <span>Starter schedules</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                    {templates.map((tpl) => (
                      <StarterFlowCard
                        key={tpl.id}
                        template={tpl}
                        onSelect={(selected) => {
                          setEditingAuto(null);
                          setSelectedTemplate(selected);
                          setEditorOpen(true);
                        }}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

            </>
          )}
        </div>
      </div>

      {editorOpen ? (
        <Suspense fallback={null}>
          <AutomationEditorModal
            open={editorOpen}
            minions={minions}
            editing={editingAuto}
            template={selectedTemplate}
            onClose={() => {
              setEditorOpen(false);
              setEditingAuto(null);
              setSelectedTemplate(null);
            }}
          />
        </Suspense>
      ) : null}
    </main>
    </div>
  );
}
