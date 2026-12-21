import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Globe,
  Loader2,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sun,
  X,
} from 'lucide-react';
import {
  formatApiError,
  type Automation,
  type CalendarOccurrence,
  type CalendarViewMode,
} from '../lib/api';
import {
  addLocalDays,
  getRangeForView,
  localDateKey,
  parseDateKey,
} from '../lib/calendarProjection';
import { useAutomationsStore } from '../stores/automationsStore';
import { useCalendarStore, type CalendarStatusFilter } from '../stores/calendarStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useProvidersStore } from '../stores/providersStore';
import { useToastStore } from '../stores/toastStore';
import {
  Avatar,
  Button,
  DotText,
  IconButton,
  IndustrialBackdrop,
  isTopOverlayLayer,
  registerOverlayLayer,
  cn,
} from '../ui';

const AutomationEditorModal = lazy(() =>
  import('./AutomationEditorModal').then((m) => ({ default: m.AutomationEditorModal })),
);

const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);

export interface CalendarViewProps {
  onClose?: () => void;
  onOpenAutomations: () => void;
  onOpenBriefing: () => void;
  onOpenMinionChat: (minionId: string, threadId?: string) => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onOpenCrmFollowup?: (followupId: string) => void;
  onOpenCrmDeal?: (dealId: string) => void;
  onOpenHire: () => void;
}

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function formatClockTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatFullDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatShortDate(dateKey: string, includeYear = false): string {
  const d = parseDateKey(dateKey);
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      ...(includeYear ? { year: 'numeric' } : {}),
    }).format(d);
  } catch {
    return dateKey;
  }
}

function formatHeadingForView(viewMode: CalendarViewMode, anchorDate: string, days: string[]): string {
  const anchor = parseDateKey(anchorDate);
  try {
    if (viewMode === 'day') {
      return new Intl.DateTimeFormat(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }).format(anchor);
    }
    if (viewMode === 'month') {
      return new Intl.DateTimeFormat(undefined, {
        month: 'long',
        year: 'numeric',
      }).format(anchor);
    }
    const first = parseDateKey(days[0] ?? anchorDate);
    const last = parseDateKey(days[days.length - 1] ?? anchorDate);
    const sameYear = first.getFullYear() === last.getFullYear();
    const sameMonth = sameYear && first.getMonth() === last.getMonth();
    if (sameMonth) {
      const m = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(first);
      return `${m} ${first.getDate()} – ${last.getDate()}, ${first.getFullYear()}`;
    }
    if (sameYear) {
      const a = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(first);
      const b = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(last);
      return `${a} – ${b}, ${last.getFullYear()}`;
    }
    const a = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(first);
    const b = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(last);
    return `${a} – ${b}`;
  } catch {
    return anchorDate;
  }
}

function formatCountdown(targetMs: number, nowMs: number): string {
  const diffMin = Math.round((targetMs - nowMs) / 60_000);
  if (diffMin <= 0) return 'Due now';
  if (diffMin < 60) return `In ${diffMin}m`;
  const hrs = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hrs < 24) return mins > 0 ? `In ${hrs}h ${mins}m` : `In ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? 'Tomorrow' : `In ${days}d`;
}

function statusMeta(occ: CalendarOccurrence): {
  label: string;
  tone: 'default' | 'accent' | 'danger' | 'muted';
} {
  if (occ.kind === 'followup') {
    if (occ.status === 'needs_approval') return { label: 'Needs review', tone: 'danger' };
    if (occ.status === 'completed') return { label: 'Delivered', tone: 'muted' };
    if (occ.status === 'stopped') return { label: 'Stopped', tone: 'muted' };
    if (occ.status === 'failed') return { label: 'Needs revision', tone: 'danger' };
    return { label: 'Follow-up', tone: 'accent' };
  }
  if (occ.status === 'needs_approval') return { label: 'Needs approval', tone: 'danger' };
  if (occ.status === 'missed') return { label: 'Missed', tone: 'danger' };
  if (occ.status === 'failed') return { label: 'Failed', tone: 'danger' };
  if (occ.status === 'running') {
    return {
      label: occ.triggerKind === 'catch_up' ? 'Catching up…' : 'Running…',
      tone: 'accent',
    };
  }
  if (occ.status === 'completed') {
    return {
      label: occ.triggerKind === 'catch_up' ? 'Caught up' : 'Completed',
      tone: 'muted',
    };
  }
  if (occ.status === 'stopped') return { label: 'Stopped', tone: 'muted' };
  if (occ.isNextRun) return { label: 'Next run', tone: 'accent' };
  return { label: 'Scheduled', tone: 'default' };
}

function matchesStatusFilter(occ: CalendarOccurrence, filter: CalendarStatusFilter): boolean {
  switch (filter) {
    case 'upcoming':
      return occ.status === 'scheduled';
    case 'active':
      return occ.status === 'running' || occ.status === 'needs_approval';
    case 'completed':
      return occ.status === 'completed';
    case 'attention':
      return (
        occ.status === 'missed' ||
        occ.status === 'failed' ||
        occ.status === 'needs_approval'
      );
    default:
      return true;
  }
}

export function CalendarView({
  onClose,
  onOpenAutomations,
  onOpenBriefing,
  onOpenMinionChat,
  onOpenLibraryItem,
  onOpenCrmFollowup,
  onOpenCrmDeal,
  onOpenHire,
}: CalendarViewProps): ReactElement {
  const minions = useMinionsStore((s) => s.minions);
  const defaultAccountId = useProvidersStore((s) => s.defaultAccountId);
  const defaultProviderId = useProvidersStore((s) => s.defaultProviderId);
  const automations = useAutomationsStore((s) => s.automations);
  const runs = useAutomationsStore((s) => s.runs);
  const automationsLoaded = useAutomationsStore((s) => s.loaded);
  const loadAutomationsData = useAutomationsStore((s) => s.loadAutomationsData);
  const toggleAutomation = useAutomationsStore((s) => s.toggleAutomation);
  const triggerRunNow = useAutomationsStore((s) => s.triggerRunNow);
  const showToast = useToastStore((s) => s.showToast);

  const viewMode = useCalendarStore((s) => s.viewMode);
  const anchorDate = useCalendarStore((s) => s.anchorDate);
  const snapshot = useCalendarStore((s) => s.snapshot);
  const loading = useCalendarStore((s) => s.loading);
  const error = useCalendarStore((s) => s.error);
  const botFilter = useCalendarStore((s) => s.botFilter);
  const statusFilter = useCalendarStore((s) => s.statusFilter);
  const selectedOccurrenceKey = useCalendarStore((s) => s.selectedOccurrenceKey);
  const upcomingOpen = useCalendarStore((s) => s.upcomingOpen);

  const hydrateViewMode = useCalendarStore((s) => s.hydrateViewMode);
  const setViewMode = useCalendarStore((s) => s.setViewMode);
  const setAnchorDate = useCalendarStore((s) => s.setAnchorDate);
  const stepRange = useCalendarStore((s) => s.stepRange);
  const goToday = useCalendarStore((s) => s.goToday);
  const setBotFilter = useCalendarStore((s) => s.setBotFilter);
  const setStatusFilter = useCalendarStore((s) => s.setStatusFilter);
  const selectOccurrence = useCalendarStore((s) => s.selectOccurrence);
  const setUpcomingOpen = useCalendarStore((s) => s.setUpcomingOpen);
  const loadRange = useCalendarStore((s) => s.loadRange);
  const reconcileClockAndReload = useCalendarStore((s) => s.reconcileClockAndReload);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingAuto, setEditingAuto] = useState<Automation | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const lastTzOffsetRef = useRef<number>(new Date().getTimezoneOffset());
  const stageScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void hydrateViewMode();
    if (!automationsLoaded) {
      void loadAutomationsData().catch(() => {});
    }
  }, [automationsLoaded, hydrateViewMode, loadAutomationsData]);

  // Keep Calendar strictly synchronized whenever schedules or runs change!
  useEffect(() => {
    void loadRange();
  }, [automations, runs, loadRange]);

  // Reconcile clock/timezone changes when the window regains focus or offset shifts.
  useEffect(() => {
    const checkClock = () => {
      const currentOffset = new Date().getTimezoneOffset();
      if (currentOffset !== lastTzOffsetRef.current) {
        lastTzOffsetRef.current = currentOffset;
        void reconcileClockAndReload().then((count) => {
          if (count > 0) {
            showToast(`Updated ${count} schedule${count === 1 ? '' : 's'} for your local time zone.`);
          }
          void loadAutomationsData().catch(() => {});
        });
      }
    };
    const onFocus = () => checkClock();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkClock();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadAutomationsData, reconcileClockAndReload, showToast]);

  // Escape closes inspector first, otherwise returns to previous workspace cleanly.
  useEffect(() => {
    const layerId = 'calendar-inspector';
    if (!selectedOccurrenceKey) return;
    const unregister = registerOverlayLayer(layerId);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopOverlayLayer(layerId) && !editorOpen) {
        e.stopPropagation();
        selectOccurrence(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unregister();
    };
  }, [editorOpen, selectOccurrence, selectedOccurrenceKey]);

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || selectedOccurrenceKey || editorOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editorOpen, onClose, selectedOccurrenceKey]);

  const { days, monthYear } = useMemo(
    () => getRangeForView(viewMode, anchorDate),
    [viewMode, anchorDate],
  );
  const todayStr = localDateKey(snapshot?.nowMs ?? Date.now());
  const rangeHeading = useMemo(
    () => formatHeadingForView(viewMode, anchorDate, days),
    [viewMode, anchorDate, days],
  );

  const automationMap = useMemo(
    () => new Map(automations.map((a) => [a.id, a])),
    [automations],
  );
  const pausedAutomations = useMemo(
    () => automations.filter((a) => !a.enabled),
    [automations],
  );

  const filteredOccurrences = useMemo(() => {
    const raw = snapshot?.occurrences ?? [];
    return raw.filter((occ) => {
      if (botFilter !== 'all' && occ.minionId !== botFilter) return false;
      return matchesStatusFilter(occ, statusFilter);
    });
  }, [snapshot?.occurrences, botFilter, statusFilter]);

  const filteredUpcoming = useMemo(() => {
    const raw = snapshot?.upcoming ?? [];
    return raw.filter((occ) => {
      if (botFilter !== 'all' && occ.minionId !== botFilter) return false;
      return true;
    });
  }, [snapshot?.upcoming, botFilter]);

  const attentionRuns = useMemo(() => {
    const raw = snapshot?.occurrences ?? [];
    return raw.filter(
      (occ) =>
        (botFilter === 'all' || occ.minionId === botFilter) &&
        (occ.status === 'missed' || occ.status === 'failed' || occ.status === 'needs_approval'),
    );
  }, [snapshot?.occurrences, botFilter]);

  const occurrencesByDay = useMemo(() => {
    const map = new Map<string, CalendarOccurrence[]>();
    for (const occ of filteredOccurrences) {
      const k = localDateKey(occ.scheduledForAt);
      const list = map.get(k);
      if (list) list.push(occ);
      else map.set(k, [occ]);
    }
    return map;
  }, [filteredOccurrences]);

  const selectedOccurrence = useMemo(() => {
    if (!selectedOccurrenceKey) return null;
    return (
      snapshot?.occurrences.find((o) => o.occurrenceKey === selectedOccurrenceKey) ??
      snapshot?.upcoming.find((o) => o.occurrenceKey === selectedOccurrenceKey) ??
      null
    );
  }, [selectedOccurrenceKey, snapshot]);

  const selectedAutomation = useMemo(() => {
    if (!selectedOccurrence?.automationId) return null;
    return automationMap.get(selectedOccurrence.automationId) ?? null;
  }, [automationMap, selectedOccurrence]);

  const openEditSchedule = useCallback(
    (automationId: string | null) => {
      if (!automationId) return;
      const found = automationMap.get(automationId) ?? null;
      if (!found) {
        showToast('This schedule is no longer active.');
        return;
      }
      setEditingAuto(found);
      setEditorOpen(true);
    },
    [automationMap, showToast],
  );

  const handleCreateSchedule = () => {
    if (minions.length === 0) {
      onOpenHire();
      return;
    }
    setEditingAuto(null);
    setEditorOpen(true);
  };

  const handleCloseEditor = () => {
    setEditorOpen(false);
    setEditingAuto(null);
    void loadAutomationsData()
      .then(() => loadRange())
      .catch(() => {});
  };

  const handleRefreshAndCheckClock = async () => {
    setRefreshing(true);
    try {
      const reconciled = await reconcileClockAndReload();
      await loadAutomationsData();
      showToast(
        reconciled > 0
          ? `Reconciled ${reconciled} schedule${reconciled === 1 ? '' : 's'} with your local clock.`
          : 'Calendar synced with active schedules.',
      );
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleRunNow = async (automationId: string, title: string) => {
    setActionBusyId(automationId);
    try {
      await triggerRunNow(automationId, defaultAccountId ?? defaultProviderId);
      showToast(`Started “${title}” now.`);
      await loadRange();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleTogglePause = async (auto: Automation) => {
    setActionBusyId(auto.id);
    try {
      await toggleAutomation(auto.id, !auto.enabled);
      showToast(auto.enabled ? `Paused “${auto.name}”.` : `Resumed “${auto.name}”.`);
      await loadRange();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleMonthCellKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>, dayKey: string) => {
    let nextKey: string | null = null;
    if (e.key === 'ArrowRight') nextKey = addLocalDays(dayKey, 1);
    else if (e.key === 'ArrowLeft') nextKey = addLocalDays(dayKey, -1);
    else if (e.key === 'ArrowDown') nextKey = addLocalDays(dayKey, 7);
    else if (e.key === 'ArrowUp') nextKey = addLocalDays(dayKey, -7);
    else if (e.key === 'Home') nextKey = days[0] ?? dayKey;
    else if (e.key === 'End') nextKey = days[days.length - 1] ?? dayKey;
    if (!nextKey) return;
    e.preventDefault();
    const targetBtn = document.querySelector<HTMLElement>(
      `[data-calendar-day="${nextKey}"]`,
    );
    if (targetBtn) {
      targetBtn.focus();
    } else {
      void setAnchorDate(nextKey);
    }
  };

  const activeNowMs = snapshot?.nowMs ?? Date.now();
  const currentHour = new Date(activeNowMs).getHours();

  const dayOccurrences = useMemo(
    () => (viewMode === 'day' ? occurrencesByDay.get(anchorDate) ?? [] : []),
    [viewMode, occurrencesByDay, anchorDate],
  );

  const dayHours = useMemo(() => {
    const byHour = new Map<number, CalendarOccurrence[]>();
    for (const occ of dayOccurrences) {
      const hr = new Date(occ.scheduledForAt).getHours();
      const arr = byHour.get(hr);
      if (arr) arr.push(occ);
      else byHour.set(hr, [occ]);
    }
    return byHour;
  }, [dayOccurrences]);

  // Auto-scroll Day timeline to active working hours (1 hour before first event, or 7 AM)
  useEffect(() => {
    if (viewMode !== 'day') return;
    const scroller = stageScrollRef.current;
    if (!scroller) return;
    let firstHr = 7;
    if (dayOccurrences.length > 0) {
      const minHr = Math.min(...dayOccurrences.map((o) => new Date(o.scheduledForAt).getHours()));
      firstHr = Math.max(0, Math.min(minHr - 1, 7));
    }
    requestAnimationFrame(() => {
      const row = scroller.querySelector<HTMLElement>(`[data-day-hour="${firstHr}"]`);
      if (row) {
        scroller.scrollTop = Math.max(0, row.offsetTop - 8);
      }
    });
  }, [anchorDate, dayOccurrences, viewMode]);

  const renderStatusPill = (occ: CalendarOccurrence, compact = false) => {
    const meta = statusMeta(occ);
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full border font-mono font-semibold uppercase tracking-wider shrink-0',
          compact ? 'px-1.5 py-px text-[9px]' : 'px-2 py-0.5 text-[10px]',
          meta.tone === 'danger'
            ? 'border-danger-border bg-danger-subtle text-danger-ink'
            : meta.tone === 'accent'
              ? 'border-fg-primary bg-fg-primary text-canvas'
              : meta.tone === 'muted'
                ? 'border-border-subtle bg-subtle text-fg-secondary'
                : 'border-border-strong bg-surface-2 text-fg-primary',
        )}
      >
        {occ.status === 'running' ? (
          <Loader2 className="h-2.5 w-2.5 motion-safe:animate-spin" aria-hidden="true" />
        ) : occ.status === 'completed' ? (
          <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
        ) : meta.tone === 'danger' ? (
          <AlertCircle className="h-2.5 w-2.5" aria-hidden="true" />
        ) : null}
        <span>{meta.label}</span>
      </span>
    );
  };

  return (
    <main
      aria-label="Calendar workspace"
      className="relative flex-1 min-w-0 h-full flex flex-col bg-canvas text-fg-primary overflow-hidden"
    >
      {/* Top Header */}
      <header className="shrink-0 border-b border-border-subtle bg-surface px-3 min-[900px]:px-5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="flex items-center gap-2 min-w-0">
              <DotText text="CALENDAR" label="Calendar" height={16} className="text-fg-primary" />
            </h1>
            <span
              data-testid="calendar-timezone-pill"
              title="All recurring schedules run in your local time zone."
              className="hidden sm:inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[10.5px] text-fg-secondary"
            >
              <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{snapshot?.timezoneLabel ?? 'Local time'}</span>
            </span>
            {snapshot && snapshot.clockReconciledCount > 0 ? (
              <span
                data-testid="calendar-clock-reconciled-pill"
                className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary"
              >
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Clock synced</span>
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Sync calendar and check clock"
              disabled={refreshing}
              onClick={() => void handleRefreshAndCheckClock()}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', refreshing && 'motion-safe:animate-spin')}
                aria-hidden="true"
              />
              <span className="hidden lg:inline">Sync</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={onOpenAutomations}>
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden min-[900px]:inline">Schedules</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={onOpenBriefing}>
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">Briefing</span>
            </Button>
            <Button variant="action" size="sm" onClick={handleCreateSchedule}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New schedule</span>
            </Button>
            <IconButton
              aria-label={upcomingOpen ? 'Hide upcoming runs panel' : 'Show upcoming runs panel'}
              aria-expanded={upcomingOpen}
              size="sm"
              onClick={() => setUpcomingOpen(!upcomingOpen)}
            >
              {upcomingOpen ? (
                <PanelRightClose className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
              )}
            </IconButton>
          </div>
        </div>

        {/* Navigation, Range Heading, View Switcher & Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Button variant="secondary" size="sm" onClick={() => void goToday()}>
              Today
            </Button>
            <div className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5">
              <button
                type="button"
                aria-label="Previous period"
                onClick={() => void stepRange(-1)}
                className="inline-flex h-6 w-7 items-center justify-center rounded-full text-fg-secondary hover:bg-hover hover:text-fg-primary"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next period"
                onClick={() => void stepRange(1)}
                className="inline-flex h-6 w-7 items-center justify-center rounded-full text-fg-secondary hover:bg-hover hover:text-fg-primary"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <h2
              data-testid="calendar-range-heading"
              className="ml-1 text-sm font-semibold tracking-tight text-fg-primary truncate"
            >
              {rangeHeading}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bot Filter */}
            <select
              aria-label="Filter calendar by teammate"
              value={botFilter}
              onChange={(e) => setBotFilter(e.target.value)}
              className="h-8 rounded-full border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="all">All bots</option>
              {minions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>

            {/* Status Filter */}
            <select
              aria-label="Filter calendar by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as CalendarStatusFilter)}
              className="h-8 rounded-full border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="all">All statuses</option>
              <option value="upcoming">Upcoming</option>
              <option value="active">Running / Approval</option>
              <option value="completed">Completed</option>
              <option value="attention">Missed / Needs attention</option>
            </select>

            {/* Day / Week / Month Switcher */}
            <div
              role="group"
              aria-label="Calendar view mode"
              className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
            >
              {(
                [
                  { id: 'day', label: 'Day' },
                  { id: 'week', label: 'Week' },
                  { id: 'month', label: 'Month' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={viewMode === opt.id}
                  onClick={() => void setViewMode(opt.id)}
                  className={cn(
                    'rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                    viewMode === opt.id
                      ? 'bg-accent text-accent-fg shadow-xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Main Calendar Stage + Upcoming Runs Rail */}
      <div className="relative flex-1 min-h-0 flex flex-col min-[980px]:flex-row overflow-hidden">
        <IndustrialBackdrop />

        {/* Left / Center Calendar View */}
        <div
          ref={stageScrollRef}
          className="relative z-10 flex-1 min-w-0 min-h-0 overflow-y-auto mbots-scroll px-2.5 min-[1200px]:px-5 py-3"
        >
          {error ? (
            <div
              role="alert"
              className="mb-3 rounded-xl border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-xs text-danger-ink flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <Button variant="secondary" size="sm" onClick={() => void loadRange()}>
                Retry
              </Button>
            </div>
          ) : null}

          {loading && !snapshot ? (
            <div
              role="status"
              className="py-16 flex items-center justify-center gap-2 text-xs text-fg-secondary"
            >
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              <span>Loading calendar…</span>
            </div>
          ) : automations.length === 0 && filteredOccurrences.length === 0 ? (
            <div className="my-8 max-w-md mx-auto rounded-2xl border border-dashed border-border-strong bg-surface/95 p-7 text-center space-y-3">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-2 text-fg-primary">
                <CalendarIcon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-sm font-semibold text-fg-primary">No scheduled work yet</h3>
              <p className="text-xs text-fg-secondary leading-relaxed">
                Create a recurring schedule to see upcoming runs across Day, Week, and Month views
                in your local time zone.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <Button variant="action" size="sm" onClick={handleCreateSchedule}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{minions.length === 0 ? 'Hire a bot first' : 'Create schedule'}</span>
                </Button>
                <Button variant="secondary" size="sm" onClick={onOpenAutomations}>
                  Browse starter flows
                </Button>
              </div>
            </div>
          ) : viewMode === 'day' ? (
            /* ---------------- DAY VIEW ---------------- */
            <section
              aria-label={`Day schedule for ${rangeHeading}`}
              data-testid="calendar-day-view"
              className="max-w-4xl mx-auto space-y-3"
            >
              {dayOccurrences.length === 0 ? (
                <div className="rounded-xl border border-border-subtle bg-surface/95 px-4 py-6 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-fg-primary">
                    No runs scheduled for {formatShortDate(anchorDate, true)}
                  </p>
                  <p className="text-xs text-fg-secondary">
                    Switch to Week or Month view, or add a recurring schedule for this team.
                  </p>
                </div>
              ) : null}

              <div className="rounded-xl border border-border-subtle bg-surface/95 divide-y divide-border-subtle overflow-hidden">
                {Array.from({ length: 24 }, (_, hr) => {
                  const items = dayHours.get(hr) ?? [];
                  const isCurrentHour = anchorDate === todayStr && hr === currentHour;
                  const hourLabel =
                    hr === 0
                      ? '12 AM'
                      : hr < 12
                        ? `${hr} AM`
                        : hr === 12
                          ? '12 PM'
                          : `${hr - 12} PM`;
                  return (
                    <div
                      key={hr}
                      data-day-hour={hr}
                      className={cn(
                        'flex items-stretch min-h-[42px]',
                        isCurrentHour && 'bg-surface-2/80',
                      )}
                    >
                      <div className="w-16 shrink-0 border-r border-border-subtle px-2.5 py-2 text-right font-mono text-[10.5px] text-fg-muted select-none">
                        <span className={cn(isCurrentHour && 'font-semibold text-danger')}>
                          {hourLabel}
                        </span>
                      </div>
                      <div className="relative flex-1 min-w-0 px-3 py-1.5 space-y-1.5">
                        {isCurrentHour ? (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-danger/80"
                          />
                        ) : null}
                        {items.map((occ) => {
                          const isSelected = selectedOccurrenceKey === occ.occurrenceKey;
                          return (
                            <div
                              key={occ.occurrenceKey}
                              data-calendar-occ={occ.occurrenceKey}
                              className={cn(
                                'rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 transition-colors duration-fast',
                                isSelected
                                  ? 'border-fg-primary bg-surface-2 shadow-xs'
                                  : occ.status === 'missed' ||
                                      occ.status === 'failed' ||
                                      occ.status === 'needs_approval'
                                    ? 'border-danger-border bg-danger-subtle/60 hover:bg-danger-subtle'
                                    : 'border-border-subtle bg-canvas hover:border-border-strong',
                              )}
                            >
                              <button
                                type="button"
                                onClick={() => selectOccurrence(occ.occurrenceKey)}
                                className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                              >
                                <Avatar
                                  characterId={occ.minionCharacterId}
                                  paletteId={occ.minionPaletteId}
                                  expression={
                                    occ.status === 'needs_approval'
                                      ? 'waiting'
                                      : occ.status === 'running'
                                        ? 'working'
                                        : occ.status === 'failed' || occ.status === 'missed'
                                          ? 'error'
                                          : 'idle'
                                  }
                                  staticFace={occ.status !== 'running'}
                                  size="sm"
                                  name={occ.minionName}
                                  className="shrink-0"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-xs font-semibold text-fg-primary">
                                      {formatClockTime(occ.scheduledForAt)}
                                    </span>
                                    <span className="text-xs font-semibold text-fg-primary truncate">
                                      {occ.title}
                                    </span>
                                    {renderStatusPill(occ, true)}
                                    {occ.clockAdjusted ? (
                                      <span className="rounded-full border border-border-strong bg-surface px-1.5 py-px font-mono text-[9.5px] text-fg-secondary">
                                        DST adjusted
                                      </span>
                                    ) : null}
                                  </div>
                                  <p className="text-[11px] text-fg-secondary truncate">
                                    {occ.minionName} ({occ.minionRoleName})
                                    {occ.scheduleSummary ? ` · ${occ.scheduleSummary}` : ''}
                                  </p>
                                </div>
                              </button>
                              {occ.automationId ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Edit ${occ.title}`}
                                  onClick={() => openEditSchedule(occ.automationId)}
                                >
                                  <Pencil className="h-3 w-3" aria-hidden="true" />
                                  <span>Edit</span>
                                </Button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : viewMode === 'week' ? (
            /* ---------------- WEEK VIEW ---------------- */
            <section
              aria-label={`Week schedule for ${rangeHeading}`}
              data-testid="calendar-week-view"
              className="grid grid-cols-1 sm:grid-cols-2 min-[1040px]:grid-cols-7 gap-2"
            >
              {days.map((dayKey, idx) => {
                const d = parseDateKey(dayKey);
                const isToday = dayKey === todayStr;
                const isMonthBoundary = d.getDate() === 1 || idx === 0;
                const monthShort = new Intl.DateTimeFormat(undefined, { month: 'short' }).format(d);
                const dayItems = occurrencesByDay.get(dayKey) ?? [];
                return (
                    <div
                      key={dayKey}
                      data-calendar-day={dayKey}
                      className={cn(
                        'min-w-0 rounded-xl border bg-surface/95 flex flex-col min-h-[164px] min-[1040px]:min-h-[420px] overflow-hidden',
                        isToday ? 'border-fg-primary shadow-xs' : 'border-border-subtle',
                      )}
                    >
                    <button
                      type="button"
                      onClick={() => {
                        void setAnchorDate(dayKey);
                        void setViewMode('day');
                      }}
                      className={cn(
                        'shrink-0 px-2.5 py-2 border-b border-border-subtle flex items-center justify-between gap-1 text-left transition-colors duration-fast hover:bg-hover',
                        isToday ? 'bg-surface-2' : 'bg-surface',
                      )}
                    >
                      <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
                        {WEEKDAY_HEADERS[idx]}
                      </span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-xs font-semibold',
                          isToday ? 'bg-danger text-white' : 'text-fg-primary',
                        )}
                      >
                        {isMonthBoundary ? <span>{monthShort}</span> : null}
                        <span>{d.getDate()}</span>
                      </span>
                    </button>

                    <div className="flex-1 p-1.5 space-y-1.5 overflow-y-auto">
                      {dayItems.length === 0 ? (
                        <p className="px-1.5 py-3 text-[11px] text-fg-muted text-center">—</p>
                      ) : (
                        dayItems.map((occ) => {
                          const isSelected = selectedOccurrenceKey === occ.occurrenceKey;
                          return (
                            <button
                              key={occ.occurrenceKey}
                              type="button"
                              data-calendar-occ={occ.occurrenceKey}
                              onClick={() => selectOccurrence(occ.occurrenceKey)}
                              className={cn(
                                'w-full rounded-lg border px-2 py-1.5 text-left space-y-1 transition-colors duration-fast',
                                isSelected
                                  ? 'border-fg-primary bg-surface-2 shadow-xs'
                                  : occ.status === 'missed' ||
                                      occ.status === 'failed' ||
                                      occ.status === 'needs_approval'
                                    ? 'border-danger-border bg-danger-subtle/60 hover:bg-danger-subtle'
                                    : occ.isNextRun
                                      ? 'border-border-strong bg-surface-2/80 hover:bg-hover'
                                      : 'border-border-subtle bg-canvas hover:border-border-strong',
                              )}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="font-mono text-[10px] font-semibold text-fg-primary whitespace-nowrap">
                                  {formatClockTime(occ.scheduledForAt)}
                                </span>
                                {renderStatusPill(occ, true)}
                              </div>
                              <p className="text-xs font-semibold text-fg-primary leading-snug line-clamp-2">
                                {occ.title}
                              </p>
                              <div className="flex items-center gap-1.5 text-[10.5px] text-fg-secondary min-w-0">
                                <Avatar
                                  characterId={occ.minionCharacterId}
                                  paletteId={occ.minionPaletteId}
                                  expression="idle"
                                  staticFace
                                  size="xs"
                                  name={occ.minionName}
                                  className="shrink-0"
                                />
                                <span className="truncate">{occ.minionName}</span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          ) : (
            /* ---------------- MONTH VIEW ---------------- */
            <section
              aria-label={`Month schedule for ${rangeHeading}`}
              data-testid="calendar-month-view"
              className="space-y-1.5"
            >
              <div className="grid grid-cols-7 gap-1.5 px-0.5">
                {WEEKDAY_HEADERS.map((wd) => (
                  <div
                    key={wd}
                    className="py-1 text-center font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-muted"
                  >
                    {wd}
                  </div>
                ))}
              </div>
              <div role="grid" aria-label={rangeHeading} className="grid grid-cols-7 gap-1.5">
                {days.map((dayKey) => {
                  const d = parseDateKey(dayKey);
                  const inActiveMonth =
                    d.getFullYear() === monthYear.year && d.getMonth() + 1 === monthYear.month;
                  const isToday = dayKey === todayStr;
                  const dayItems = occurrencesByDay.get(dayKey) ?? [];
                  const visibleItems = dayItems.slice(0, 3);
                  const hiddenCount = dayItems.length - visibleItems.length;
                  const monthTag =
                    d.getDate() === 1
                      ? new Intl.DateTimeFormat(undefined, { month: 'short' }).format(d)
                      : null;
                  return (
                    <div
                      key={dayKey}
                      role="gridcell"
                      tabIndex={dayKey === anchorDate ? 0 : -1}
                      data-calendar-day={dayKey}
                      data-outside-month={inActiveMonth ? 'false' : 'true'}
                      onKeyDown={(e) => handleMonthCellKeyDown(e, dayKey)}
                      className={cn(
                        'min-w-0 rounded-lg border p-1.5 min-h-[82px] min-[900px]:min-h-[98px] flex flex-col gap-1 transition-colors duration-fast focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus',
                        isToday
                          ? 'border-fg-primary bg-surface shadow-xs'
                          : inActiveMonth
                            ? 'border-border-subtle bg-surface/95'
                            : 'border-border-subtle/60 bg-surface-2/60',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            void setAnchorDate(dayKey);
                            void setViewMode('day');
                          }}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold hover:bg-hover',
                            isToday
                              ? 'bg-danger text-white hover:bg-danger'
                              : inActiveMonth
                                ? 'text-fg-primary'
                                : 'text-fg-muted',
                          )}
                        >
                          {monthTag ? <span>{monthTag}</span> : null}
                          <span>{d.getDate()}</span>
                        </button>
                        {dayItems.length > 0 ? (
                          <span className="font-mono text-[9.5px] text-fg-muted">
                            {dayItems.length}
                          </span>
                        ) : null}
                      </div>

                      <div className="space-y-1 flex-1 min-w-0">
                        {visibleItems.map((occ) => (
                          <button
                            key={occ.occurrenceKey}
                            type="button"
                            data-calendar-occ={occ.occurrenceKey}
                            onClick={() => selectOccurrence(occ.occurrenceKey)}
                            className={cn(
                              'w-full rounded px-1.5 py-0.5 text-left text-[10.5px] leading-tight truncate border transition-colors duration-fast',
                              occ.status === 'missed' ||
                                occ.status === 'failed' ||
                                occ.status === 'needs_approval'
                                ? 'border-danger-border bg-danger-subtle text-danger-ink font-semibold'
                                : occ.isNextRun
                                  ? 'border-fg-primary bg-fg-primary text-canvas font-semibold'
                                  : 'border-border-subtle bg-surface-2 text-fg-primary hover:border-border-strong',
                            )}
                            title={`${formatClockTime(occ.scheduledForAt)} · ${occ.title} (${occ.minionName})`}
                          >
                            <span className="font-mono">{formatClockTime(occ.scheduledForAt)}</span>{' '}
                            <span>{occ.title}</span>
                          </button>
                        ))}
                        {hiddenCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              void setAnchorDate(dayKey);
                              void setViewMode('day');
                            }}
                            className="w-full px-1 text-left font-mono text-[10px] font-medium text-fg-secondary hover:text-fg-primary"
                          >
                            +{hiddenCount} more
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Right Upcoming Runs Rail (or Occurrence Inspector) */}
        {selectedOccurrence ? (
          <aside
            aria-label={`Schedule details for ${selectedOccurrence.title}`}
            data-testid="calendar-occurrence-inspector"
            data-occurrence-key={selectedOccurrence.occurrenceKey}
            className="relative z-20 w-full min-[980px]:w-[310px] min-[1240px]:w-[340px] shrink-0 border-t min-[980px]:border-t-0 min-[980px]:border-l border-border-subtle bg-surface flex flex-col max-h-[55vh] min-[980px]:max-h-none overflow-hidden"
          >
            <div className="shrink-0 flex items-start justify-between gap-2 px-4 py-3 border-b border-border-subtle">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {renderStatusPill(selectedOccurrence)}
                  {selectedOccurrence.clockAdjusted ? (
                    <span className="rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
                      DST adjusted
                    </span>
                  ) : null}
                </div>
                <h3 className="text-sm font-semibold text-fg-primary leading-snug">
                  {selectedOccurrence.title}
                </h3>
                <p className="font-mono text-[11px] text-fg-secondary">
                  {formatFullDateTime(selectedOccurrence.scheduledForAt)}
                </p>
              </div>
              <IconButton
                aria-label="Close occurrence details"
                size="sm"
                onClick={() => selectOccurrence(null)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-3.5">
              <div className="flex items-center gap-2.5 rounded-xl border border-border-subtle bg-surface-2 px-3 py-2.5">
                <Avatar
                  characterId={selectedOccurrence.minionCharacterId}
                  paletteId={selectedOccurrence.minionPaletteId}
                  expression={
                    selectedOccurrence.status === 'needs_approval'
                      ? 'waiting'
                      : selectedOccurrence.status === 'running'
                        ? 'working'
                        : selectedOccurrence.status === 'failed' ||
                            selectedOccurrence.status === 'missed'
                          ? 'error'
                          : 'idle'
                  }
                  staticFace={selectedOccurrence.status !== 'running'}
                  size="sm"
                  name={selectedOccurrence.minionName}
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-fg-primary truncate">
                    {selectedOccurrence.minionName}
                  </p>
                  <p className="text-[11px] text-fg-secondary truncate">
                    {selectedOccurrence.minionRoleName}
                    {selectedOccurrence.scheduleSummary
                      ? ` · ${selectedOccurrence.scheduleSummary}`
                      : ''}
                  </p>
                </div>
              </div>

              {selectedOccurrence.clockNote ? (
                <div
                  role="status"
                  className="rounded-lg border border-border-strong bg-surface-2 px-3 py-2 text-xs text-fg-secondary"
                >
                  {selectedOccurrence.clockNote}
                </div>
              ) : null}

              {selectedOccurrence.errorText ? (
                <div
                  role="alert"
                  className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink space-y-1"
                >
                  <p className="font-semibold">
                    {selectedOccurrence.status === 'missed' ? 'Missed run' : 'Run issue'}
                  </p>
                  <p>{selectedOccurrence.errorText}</p>
                </div>
              ) : null}

              {selectedOccurrence.summaryMarkdown ? (
                <div className="rounded-lg border border-border-subtle bg-surface-2 px-3 py-2.5 text-xs">
                  <Suspense
                    fallback={
                      <p className="whitespace-pre-wrap">{selectedOccurrence.summaryMarkdown}</p>
                    }
                  >
                    <MarkdownContent content={selectedOccurrence.summaryMarkdown} />
                  </Suspense>
                </div>
              ) : null}

              {selectedOccurrence.knowledgeCitations &&
              selectedOccurrence.knowledgeCitations.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                    Sources used
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedOccurrence.knowledgeCitations.map((cite) => (
                      <button
                        key={`${cite.itemId}:v${cite.versionNumber}`}
                        type="button"
                        onClick={() => onOpenLibraryItem?.(cite.itemId)}
                        className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover"
                      >
                        <FileText className="h-3 w-3 text-fg-muted" aria-hidden="true" />
                        <span className="truncate max-w-[160px]">{cite.title}</span>
                        <span className="font-mono text-[10px] text-fg-secondary">
                          v{cite.versionNumber}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {selectedOccurrence.kind === 'followup' &&
                selectedOccurrence.followupId &&
                onOpenCrmFollowup ? (
                  <Button
                    variant="action"
                    size="sm"
                    onClick={() => onOpenCrmFollowup(selectedOccurrence.followupId!)}
                  >
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Review follow-up in CRM</span>
                  </Button>
                ) : null}
                {selectedOccurrence.kind === 'followup' &&
                selectedOccurrence.dealId &&
                onOpenCrmDeal ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenCrmDeal(selectedOccurrence.dealId!)}
                  >
                    <span>Open deal</span>
                  </Button>
                ) : null}
                {selectedOccurrence.automationId ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => openEditSchedule(selectedOccurrence.automationId)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit schedule</span>
                  </Button>
                ) : null}
                {selectedOccurrence.automationId ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={actionBusyId === selectedOccurrence.automationId}
                    onClick={() =>
                      void handleRunNow(
                        selectedOccurrence.automationId!,
                        selectedOccurrence.title,
                      )
                    }
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Run now</span>
                  </Button>
                ) : null}
                {selectedAutomation ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={actionBusyId === selectedAutomation.id}
                    onClick={() => void handleTogglePause(selectedAutomation)}
                  >
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{selectedAutomation.enabled ? 'Pause' : 'Resume'}</span>
                  </Button>
                ) : null}
                {selectedOccurrence.minionId && selectedOccurrence.threadId ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      onOpenMinionChat(
                        selectedOccurrence.minionId!,
                        selectedOccurrence.threadId ?? undefined,
                      )
                    }
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open in chat</span>
                  </Button>
                ) : null}
                {selectedOccurrence.runId ? (
                  <Button variant="ghost" size="sm" onClick={onOpenBriefing}>
                    <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Briefing</span>
                  </Button>
                ) : null}
              </div>

              <div className="pt-2 border-t border-border-subtle text-[11px] text-fg-muted space-y-1">
                {selectedOccurrence.kind === 'followup' ? (
                  <>
                    <p>Synced across Calendar and CRM Follow-ups (one canonical occurrence).</p>
                    {selectedOccurrence.recipientEmail ? (
                      <p>
                        Recipient:{' '}
                        <span className="font-mono text-fg-secondary">
                          {selectedOccurrence.recipientEmail}
                        </span>
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    <p>Synced across Calendar, Schedules, and Morning Briefing.</p>
                    <p>
                      Missed catch-up:{' '}
                      <span className="font-mono text-fg-secondary">
                        {selectedOccurrence.catchUpMissed ? 'Enabled (within 12h)' : 'Off'}
                      </span>
                    </p>
                  </>
                )}
              </div>
            </div>
          </aside>
        ) : upcomingOpen && (automations.length > 0 || filteredOccurrences.length > 0) ? (
          <aside
            aria-label="Upcoming runs"
            data-testid="calendar-upcoming-panel"
            className="relative z-10 w-full min-[980px]:w-[258px] min-[1240px]:w-[292px] shrink-0 border-t min-[980px]:border-t-0 min-[980px]:border-l border-border-subtle bg-surface/95 flex flex-col max-h-[156px] min-[980px]:max-h-none overflow-hidden"
          >
            <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border-subtle">
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-fg-primary" aria-hidden="true" />
                <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-primary">
                  Upcoming runs ({filteredUpcoming.length})
                </h3>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-3">
              {attentionRuns.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-danger-ink">
                    <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                    <span>Missed &amp; Needs attention ({attentionRuns.length})</span>
                  </p>
                  {attentionRuns.slice(0, 6).map((occ) => (
                    <button
                      key={`att-${occ.occurrenceKey}`}
                      type="button"
                      onClick={() => selectOccurrence(occ.occurrenceKey)}
                      className="w-full rounded-lg border border-danger-border bg-danger-subtle/70 px-2.5 py-2 text-left space-y-0.5 hover:bg-danger-subtle transition-colors duration-fast"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-semibold text-fg-primary truncate">
                          {occ.title}
                        </span>
                        {renderStatusPill(occ, true)}
                      </div>
                      <p className="font-mono text-[10.5px] text-fg-secondary truncate">
                        {formatFullDateTime(occ.scheduledForAt)} · {occ.minionName}
                      </p>
                    </button>
                  ))}
                </div>
              ) : null}

              {filteredUpcoming.length === 0 ? (
                <p className="py-4 text-center text-xs text-fg-muted">
                  No upcoming runs in the next 31 days.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {filteredUpcoming.slice(0, 15).map((occ) => (
                    <button
                      key={`up-${occ.occurrenceKey}`}
                      type="button"
                      data-upcoming-occ={occ.occurrenceKey}
                      onClick={() => {
                        void setAnchorDate(localDateKey(occ.scheduledForAt));
                        selectOccurrence(occ.occurrenceKey);
                      }}
                      className={cn(
                        'w-full rounded-lg border px-2.5 py-2 text-left space-y-1 transition-colors duration-fast',
                        occ.isNextRun
                          ? 'border-border-strong bg-surface-2 hover:bg-hover'
                          : 'border-border-subtle bg-canvas hover:border-border-strong',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-mono text-[10.5px] font-semibold text-fg-primary">
                          {formatCountdown(occ.scheduledForAt, activeNowMs)}
                        </span>
                        {occ.isNextRun ? renderStatusPill(occ, true) : null}
                      </div>
                      <p className="text-xs font-semibold text-fg-primary truncate">{occ.title}</p>
                      <div className="flex items-center justify-between gap-1.5 text-[10.5px] text-fg-secondary">
                        <span className="truncate">{occ.minionName}</span>
                        <span className="font-mono shrink-0">
                          {formatShortDate(localDateKey(occ.scheduledForAt))} ·{' '}
                          {formatClockTime(occ.scheduledForAt)}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {pausedAutomations.length > 0 ? (
                <div className="pt-2 border-t border-border-subtle space-y-1.5">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                    Paused schedules ({pausedAutomations.length})
                  </p>
                  {pausedAutomations.slice(0, 5).map((auto) => (
                    <div
                      key={auto.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-2/60 px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate text-fg-secondary">{auto.name}</span>
                      <button
                        type="button"
                        onClick={() => openEditSchedule(auto.id)}
                        className="shrink-0 font-mono text-[10.5px] font-semibold text-fg-primary hover:underline"
                      >
                        Edit
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {/* Existing B7 Automation Editor Modal — editing from Week/Day/Month updates the real scheduler */}
      {editorOpen ? (
        <Suspense fallback={null}>
          <AutomationEditorModal
            open={editorOpen}
            minions={minions}
            editing={editingAuto}
            onClose={handleCloseEditor}
          />
        </Suspense>
      ) : null}
    </main>
  );
}
