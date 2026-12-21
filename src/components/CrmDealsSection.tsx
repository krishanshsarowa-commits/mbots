import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Calendar,
  Columns3,
  FileText,
  Hash,
  List,
  Mail,
  MessageSquare,
  Plus,
  Settings2,
  StickyNote,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  COMMON_CURRENCIES,
  addCrmNote,
  archiveCrmDeal,
  deleteCrmActivity,
  deleteCrmStage,
  formatMinorForInput,
  formatMoneyMinor,
  linkCrmConversation,
  linkCrmFile,
  linkCrmPermittedMessage,
  listCrmLinkableConversations,
  listLinkablePermittedMessages,
  parseMoneyToMinor,
  reorderCrmStages,
  saveCrmDeal,
  saveCrmStage,
  type CrmActivity,
  type CrmCompany,
  type CrmContact,
  type CrmDeal,
  type CrmDealDetail,
  type CrmDealSortBy,
  type CrmLinkableConversations,
  type CrmStage,
  type CrmStageOutcome,
  type LinkablePermittedMessage,
} from '../lib/crmApi';
import type { LibraryItem } from '../lib/libraryApi';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useAppsStore } from '../stores/appsStore';
import { useCrmStore } from '../stores/crmStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, IconButton, Modal, cn } from '../ui';
import { CrmDealIntelligencePanel } from './CrmReportsSection';

export interface DealPresetContext {
  companyId?: string;
  contactId?: string;
  stageId?: string;
}

export interface CrmDealsSectionProps {
  onOpenNewDeal: (preset?: DealPresetContext) => void;
  onOpenStageManager: () => void;
  onOpenCompany: (companyId: string) => void;
  onOpenContact: (contactId: string) => void;
  onScheduleFollowup?: (preset: {
    dealId?: string;
    companyId?: string;
    contactId?: string;
    minionId?: string;
  }) => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onOpenMinionChat?: (minionId: string, threadId?: string) => void;
  onOpenChannel?: (channelId: string) => void;
  onOpenApps?: () => void;
}

type DealComposerPanel = 'none' | 'note' | 'message' | 'file' | 'conversation';

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isDealOverdue(deal: CrmDeal): boolean {
  if (deal.stageOutcome !== 'open' || !deal.expectedCloseDate) return false;
  return deal.expectedCloseDate < todayIsoDate();
}

function formatCloseDateShort(iso: string | null): string {
  if (!iso) return 'No close date';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(dt.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(dt);
  } catch {
    return iso;
  }
}

function formatTimestamp(ts: number): string {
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

function sumByCurrency(deals: CrmDeal[]): Array<{ currency: string; totalMinor: number }> {
  const map = new Map<string, number>();
  for (const d of deals) {
    const cur = (d.currency || 'USD').toUpperCase();
    map.set(cur, (map.get(cur) ?? 0) + d.amountMinor);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([currency, totalMinor]) => ({ currency, totalMinor }));
}

function formatCurrencySums(deals: CrmDeal[]): string {
  const sums = sumByCurrency(deals);
  if (sums.length === 0) return '$0';
  return sums.map((s) => formatMoneyMinor(s.totalMinor, s.currency)).join(' · ');
}

function stageToneClasses(outcome: CrmStageOutcome): string {
  if (outcome === 'won') return 'border-fg-primary bg-fg-primary text-canvas';
  if (outcome === 'lost') return 'border-danger-border bg-danger-subtle text-danger-ink';
  return 'border-border-strong bg-surface-2 text-fg-primary';
}

function activityKindLabel(act: CrmActivity): string {
  if (act.kind === 'stage_change') return 'Stage';
  if (act.kind === 'followup_decision') return 'Decision';
  if (act.kind === 'followup_delivery') return 'Delivered';
  if (act.kind === 'followup_stopped') return 'Stopped';
  if (act.kind === 'note') return 'Note';
  if (act.kind === 'call') return 'Call';
  if (act.kind === 'meeting') return 'Meeting';
  if (act.kind === 'file') {
    return act.libraryVersionNumber ? `File · v${act.libraryVersionNumber}` : 'File';
  }
  if (act.kind === 'conversation') return act.channelId ? 'Channel' : 'Chat';
  if (act.kind === 'message') {
    const app = act.appNameSnapshot ?? 'Message';
    const dir = act.direction === 'outbound' ? 'Sent' : 'Received';
    return `${app} · ${dir}`;
  }
  return 'History';
}

export function CrmDealsSection({
  onOpenNewDeal,
  onOpenStageManager,
  onOpenCompany,
  onOpenContact,
  onScheduleFollowup,
  onOpenLibraryItem,
  onOpenMinionChat,
  onOpenChannel,
  onOpenApps,
}: CrmDealsSectionProps) {
  const dealsViewMode = useCrmStore((s) => s.dealsViewMode);
  const stages = useCrmStore((s) => s.stages);
  const deals = useCrmStore((s) => s.deals);
  const dealsTotal = useCrmStore((s) => s.dealsTotal);
  const dealsHasMore = useCrmStore((s) => s.dealsHasMore);
  const selected = useCrmStore((s) => s.selected);
  const dealDetail = useCrmStore((s) => s.dealDetail);
  const loadingList = useCrmStore((s) => s.loadingList);
  const loadingDetail = useCrmStore((s) => s.loadingDetail);
  const error = useCrmStore((s) => s.error);

  const dealOutcomeFilter = useCrmStore((s) => s.dealOutcomeFilter);
  const dealOwnerFilter = useCrmStore((s) => s.dealOwnerFilter);
  const dealCurrencyFilter = useCrmStore((s) => s.dealCurrencyFilter);
  const dealSortBy = useCrmStore((s) => s.dealSortBy);

  const setDealsViewMode = useCrmStore((s) => s.setDealsViewMode);
  const setDealOutcomeFilter = useCrmStore((s) => s.setDealOutcomeFilter);
  const setDealOwnerFilter = useCrmStore((s) => s.setDealOwnerFilter);
  const setDealCurrencyFilter = useCrmStore((s) => s.setDealCurrencyFilter);
  const setDealSort = useCrmStore((s) => s.setDealSort);
  const loadPipeline = useCrmStore((s) => s.loadPipeline);
  const selectDeal = useCrmStore((s) => s.selectDeal);
  const moveDealToStage = useCrmStore((s) => s.moveDealToStage);
  const clearSelection = useCrmStore((s) => s.clearSelection);
  const refreshAll = useCrmStore((s) => s.refreshAll);

  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const showToast = useToastStore((s) => s.showToast);

  const roleNameById = useMemo(
    () => new Map(roles.map((r) => [r.id, r.name])),
    [roles],
  );

  const [draggingDealId, setDraggingDealId] = useState<string | null>(null);
  const [dragOverStageId, setDragOverStageId] = useState<string | null>(null);
  const [movingDealId, setMovingDealId] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const pendingFocusDealIdRef = useRef<string | null>(null);

  const openDeals = useMemo(() => deals.filter((d) => d.stageOutcome === 'open'), [deals]);
  const wonDeals = useMemo(() => deals.filter((d) => d.stageOutcome === 'won'), [deals]);

  const availableCurrencies = useMemo(() => {
    const set = new Set<string>(COMMON_CURRENCIES);
    for (const d of deals) set.add((d.currency || 'USD').toUpperCase());
    return Array.from(set);
  }, [deals]);

  const dealsByStageId = useMemo(() => {
    const map = new Map<string, CrmDeal[]>();
    for (const s of stages) map.set(s.id, []);
    for (const d of deals) {
      const bucket = map.get(d.stageId);
      if (bucket) bucket.push(d);
      else map.set(d.stageId, [d]);
    }
    return map;
  }, [deals, stages]);

  const visibleStages = useMemo(() => {
    if (!dealOutcomeFilter) return stages;
    return stages.filter((s) => s.outcome === dealOutcomeFilter);
  }, [dealOutcomeFilter, stages]);

  useEffect(() => {
    const focusId = pendingFocusDealIdRef.current;
    if (!focusId) return;
    pendingFocusDealIdRef.current = null;
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-crm-deal-card="${focusId}"]`);
      el?.focus();
    });
  }, [deals]);

  const handleMoveStage = useCallback(
    async (deal: CrmDeal, targetStage: CrmStage, restoreCardFocus = false) => {
      if (deal.stageId === targetStage.id) return;
      setMovingDealId(deal.id);
      try {
        await moveDealToStage(deal.id, targetStage.id, null, null);
        const msg = `Moved ${deal.title} to ${targetStage.name}.`;
        setLiveAnnouncement(msg);
        showToast(msg);
        if (restoreCardFocus) {
          pendingFocusDealIdRef.current = deal.id;
        }
      } catch (err) {
        showToast(formatApiError(err));
      } finally {
        setMovingDealId(null);
      }
    },
    [moveDealToStage, showToast],
  );

  const handleCardKeyDown = (
    e: ReactKeyboardEvent<HTMLDivElement>,
    deal: CrmDeal,
    stageIndex: number,
  ) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && ['BUTTON', 'SELECT', 'INPUT', 'TEXTAREA'].includes(targetEl.tagName)) {
      return;
    }
    const moveLeft = (e.altKey && e.key === 'ArrowLeft') || e.key === '[';
    const moveRight = (e.altKey && e.key === 'ArrowRight') || e.key === ']';
    if (moveLeft && stageIndex > 0) {
      e.preventDefault();
      const prevStage = visibleStages[stageIndex - 1];
      if (prevStage) void handleMoveStage(deal, prevStage, true);
      return;
    }
    if (moveRight && stageIndex < visibleStages.length - 1) {
      e.preventDefault();
      const nextStage = visibleStages[stageIndex + 1];
      if (nextStage) void handleMoveStage(deal, nextStage, true);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      void selectDeal(deal.id);
    }
  };

  const handleDragStart = (e: DragEvent<HTMLDivElement>, dealId: string) => {
    setDraggingDealId(dealId);
    e.dataTransfer.setData('text/plain', dealId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOverStage = (e: DragEvent<HTMLElement>, stageId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverStageId !== stageId) setDragOverStageId(stageId);
  };

  const handleDropOnStage = (e: DragEvent<HTMLElement>, targetStage: CrmStage) => {
    e.preventDefault();
    const dealId = e.dataTransfer.getData('text/plain') || draggingDealId;
    setDraggingDealId(null);
    setDragOverStageId(null);
    if (!dealId) return;
    const deal = deals.find((d) => d.id === dealId);
    if (!deal || deal.stageId === targetStage.id) return;
    void handleMoveStage(deal, targetStage, false);
  };

  const sortHeaderButton = (field: CrmDealSortBy, label: string) => {
    const active = dealSortBy === field;
    return (
      <button
        type="button"
        onClick={() => void setDealSort(field)}
        className={cn(
          'inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors duration-fast',
          active ? 'text-fg-primary' : 'text-fg-secondary hover:text-fg-primary',
        )}
      >
        <span>{label}</span>
        <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
      </button>
    );
  };

  const selectedDealId = selected?.kind === 'deal' ? selected.id : null;

  return (
    <div className="relative z-10 flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      {/* Screen-reader announcement for keyboard Kanban moves */}
      <div className="sr-only" role="status" aria-live="polite" data-testid="crm-deal-live-status">
        {liveAnnouncement}
      </div>

      {/* Pipeline Controls Strip */}
      <div className="shrink-0 border-b border-border-subtle bg-surface/95 px-3 min-[900px]:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Persisted Board / List Switch */}
          <div
            role="group"
            aria-label="Deals view mode"
            className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
          >
            <button
              type="button"
              data-testid="crm-deals-view-board"
              aria-pressed={dealsViewMode === 'board'}
              onClick={() => void setDealsViewMode('board')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                dealsViewMode === 'board'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <Columns3 className="h-3 w-3" aria-hidden="true" />
              <span>Board</span>
            </button>
            <button
              type="button"
              data-testid="crm-deals-view-list"
              aria-pressed={dealsViewMode === 'list'}
              onClick={() => void setDealsViewMode('list')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-6 text-[11px] font-semibold transition-colors duration-fast',
                dealsViewMode === 'list'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <List className="h-3 w-3" aria-hidden="true" />
              <span>List</span>
            </button>
          </div>

          {/* Separate Open vs Won Per-Currency Totals */}
          <div
            data-testid="crm-pipeline-totals"
            className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]"
          >
            <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-fg-primary">
              <span className="text-fg-secondary">Open ({openDeals.length}):</span>
              <span className="font-semibold">{formatCurrencySums(openDeals)}</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 text-fg-primary">
              <span className="text-fg-secondary">Won ({wonDeals.length}):</span>
              <span className="font-semibold">{formatCurrencySums(wonDeals)}</span>
            </span>
          </div>
        </div>

        {/* Deal Filters + Manage Stages */}
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Filter deals by assigned bot"
            value={dealOwnerFilter}
            onChange={(e) => void setDealOwnerFilter(e.target.value)}
            className="h-7 max-w-[165px] rounded-full border border-border-subtle bg-canvas px-2.5 text-[11px] text-fg-primary focus:border-accent focus:outline-none"
          >
            <option value="">All bots</option>
            <option value="__unassigned__">Unassigned</option>
            {minions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({roleNameById.get(m.roleId) ?? m.roleId})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter deals by status"
            value={dealOutcomeFilter}
            onChange={(e) => void setDealOutcomeFilter(e.target.value as CrmStageOutcome | '')}
            className="h-7 rounded-full border border-border-subtle bg-canvas px-2.5 text-[11px] text-fg-primary focus:border-accent focus:outline-none"
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="won">Won</option>
            <option value="lost">Lost</option>
          </select>

          <select
            aria-label="Filter deals by currency"
            value={dealCurrencyFilter}
            onChange={(e) => void setDealCurrencyFilter(e.target.value)}
            className="h-7 rounded-full border border-border-subtle bg-canvas px-2 text-[11px] font-mono text-fg-primary focus:border-accent focus:outline-none"
          >
            <option value="">All currencies</option>
            {availableCurrencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <Button variant="secondary" size="sm" onClick={onOpenStageManager}>
            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Stages</span>
          </Button>
        </div>
      </div>

      {/* Main Board/List + Optional Deal Inspector Split */}
      <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
        <div
          className={cn(
            'flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden',
            selectedDealId ? 'hidden min-[980px]:flex' : 'flex',
          )}
        >
          {error ? (
            <div
              role="alert"
              className="m-3 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
            >
              {error}
            </div>
          ) : null}

          {dealsTotal === 0 && !loadingList ? (
            <div className="flex-1 overflow-y-auto p-6 flex items-center justify-center">
              <div className="max-w-md w-full rounded-2xl border border-dashed border-border-strong bg-surface/95 p-7 text-center space-y-3">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-2 text-fg-primary">
                  <Columns3 className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="text-sm font-semibold text-fg-primary">No deals in the pipeline yet</h2>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  Add your first lead or deal, assign a bot such as Sales, and track stages across
                  both Kanban board and List view.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button variant="action" size="sm" onClick={() => onOpenNewDeal()}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>New deal</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={onOpenStageManager}>
                    <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Customize stages</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : dealsViewMode === 'board' ? (
            /* ---- KANBAN BOARD VIEW ---- */
            <div
              data-testid="crm-deals-board"
              role="region"
              aria-label="Deals Kanban board"
              className="flex-1 min-w-0 min-h-0 overflow-x-auto overflow-y-hidden mbots-scroll p-3"
            >
              <div className="h-full inline-flex items-stretch gap-3 min-w-full">
                {visibleStages.map((stage, stageIdx) => {
                  const stageDeals = dealsByStageId.get(stage.id) ?? [];
                  const isDropTarget = dragOverStageId === stage.id;
                  const stageSums = sumByCurrency(stageDeals);
                  return (
                    <section
                      key={stage.id}
                      data-crm-stage-column={stage.id}
                      aria-label={`${stage.name} stage (${stageDeals.length})`}
                      onDragOver={(e) => handleDragOverStage(e, stage.id)}
                      onDragLeave={() => {
                        if (dragOverStageId === stage.id) setDragOverStageId(null);
                      }}
                      onDrop={(e) => handleDropOnStage(e, stage)}
                      className={cn(
                        'w-[264px] shrink-0 h-full flex flex-col rounded-2xl border transition-colors duration-fast overflow-hidden',
                        isDropTarget
                          ? 'border-fg-primary border-dashed bg-surface-2 shadow-sm'
                          : 'border-border-subtle bg-surface/92',
                      )}
                    >
                      {/* Stage Column Header */}
                      <div className="shrink-0 border-b border-border-subtle px-3 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={cn(
                                'inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider truncate',
                                stageToneClasses(stage.outcome),
                              )}
                            >
                              {stage.name}
                            </span>
                            <span className="font-mono text-[10.5px] font-semibold text-fg-secondary">
                              {stageDeals.length}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              title="Default stage probability"
                              className="font-mono text-[10px] text-fg-secondary"
                            >
                              {stage.defaultProbability}%
                            </span>
                            <IconButton
                              aria-label={`Add deal to ${stage.name}`}
                              size="sm"
                              onClick={() => onOpenNewDeal({ stageId: stage.id })}
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </IconButton>
                          </div>
                        </div>

                        {stageSums.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1">
                            {stageSums.map((s) => (
                              <span
                                key={s.currency}
                                className="rounded-md border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-fg-primary"
                              >
                                {formatMoneyMinor(s.totalMinor, s.currency)}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="font-mono text-[10px] text-fg-secondary">No deals</p>
                        )}
                      </div>

                      {/* Stage Cards List */}
                      <div className="flex-1 min-h-0 overflow-y-auto mbots-scroll p-2 space-y-2">
                        {stageDeals.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-border-subtle px-3 py-5 text-center">
                            <p className="text-[11px] text-fg-secondary">
                              Drop a deal here or press + to add one.
                            </p>
                          </div>
                        ) : (
                          stageDeals.map((deal) => {
                            const active = selectedDealId === deal.id;
                            const overdue = isDealOverdue(deal);
                            const prevStage = stageIdx > 0 ? visibleStages[stageIdx - 1] : null;
                            const nextStage =
                              stageIdx < visibleStages.length - 1
                                ? visibleStages[stageIdx + 1]
                                : null;
                            const busy = movingDealId === deal.id;

                            return (
                              <div
                                key={deal.id}
                                role="group"
                                tabIndex={0}
                                draggable={!busy}
                                data-crm-deal-card={deal.id}
                                aria-label={`${deal.title}, ${deal.stageName}, ${formatMoneyMinor(deal.amountMinor, deal.currency)}. Press Alt+Left or Alt+Right to move stage, Enter to inspect.`}
                                onDragStart={(e) => handleDragStart(e, deal.id)}
                                onDragEnd={() => {
                                  setDraggingDealId(null);
                                  setDragOverStageId(null);
                                }}
                                onKeyDown={(e) => handleCardKeyDown(e, deal, stageIdx)}
                                className={cn(
                                  'rounded-xl border p-2.5 space-y-2 transition-colors duration-fast cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-fg-primary',
                                  active
                                    ? 'border-fg-primary bg-surface-2 shadow-xs'
                                    : 'border-border-subtle bg-canvas hover:border-border-strong',
                                  draggingDealId === deal.id ? 'opacity-60' : '',
                                )}
                              >
                                <div className="space-y-0.5">
                                  <button
                                    type="button"
                                    onClick={() => void selectDeal(deal.id)}
                                    className="w-full text-left text-xs font-semibold text-fg-primary hover:underline leading-snug line-clamp-2"
                                  >
                                    {deal.title}
                                  </button>
                                  {(deal.companyName || deal.primaryContactName) ? (
                                    <p className="text-[11px] text-fg-secondary truncate">
                                      {[deal.companyName, deal.primaryContactName]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                  ) : null}
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="font-mono text-xs font-bold text-fg-primary">
                                    {formatMoneyMinor(deal.amountMinor, deal.currency)}
                                  </span>
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px]',
                                      overdue
                                        ? 'border-danger-border bg-danger-subtle text-danger-ink font-semibold'
                                        : 'border-border-subtle bg-surface text-fg-secondary',
                                    )}
                                  >
                                    {overdue ? (
                                      <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                                    ) : (
                                      <Calendar className="h-2.5 w-2.5" aria-hidden="true" />
                                    )}
                                    <span>
                                      {overdue ? 'Overdue · ' : ''}
                                      {formatCloseDateShort(deal.expectedCloseDate)}
                                    </span>
                                  </span>
                                </div>

                                {deal.nextStep ? (
                                  <p className="text-[11px] text-fg-secondary line-clamp-1">
                                    Next: {deal.nextStep}
                                  </p>
                                ) : null}

                                {/* Assigned Bot + Keyboard-Accessible Stage Move Controls */}
                                <div className="pt-1.5 border-t border-border-subtle flex items-center justify-between gap-1.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {deal.ownerMinionCharacterId ? (
                                      <Avatar
                                        characterId={deal.ownerMinionCharacterId as MinionCharacterId}
                                        paletteId={
                                          (deal.ownerMinionPaletteId ?? undefined) as
                                            | MinionPaletteId
                                            | undefined
                                        }
                                        size={18}
                                        staticFace
                                      />
                                    ) : (
                                      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-border-subtle bg-surface text-fg-secondary">
                                        <User className="h-2.5 w-2.5" aria-hidden="true" />
                                      </span>
                                    )}
                                    <span className="text-[10.5px] font-medium text-fg-primary truncate">
                                      {deal.ownerMinionName
                                        ? deal.ownerMinionArchived
                                          ? `${deal.ownerMinionName} (Archived)`
                                          : deal.ownerMinionRoleName
                                            ? `${deal.ownerMinionName} · ${deal.ownerMinionRoleName}`
                                            : deal.ownerMinionName
                                        : 'Unassigned'}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      type="button"
                                      disabled={!prevStage || busy}
                                      aria-label={
                                        prevStage
                                          ? `Move ${deal.title} left to ${prevStage.name}`
                                          : `Cannot move ${deal.title} further left`
                                      }
                                      onClick={() =>
                                        prevStage && void handleMoveStage(deal, prevStage, true)
                                      }
                                      className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-border-subtle bg-surface text-fg-primary hover:border-border-strong disabled:opacity-35 disabled:cursor-not-allowed transition-colors duration-fast"
                                    >
                                      <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!nextStage || busy}
                                      aria-label={
                                        nextStage
                                          ? `Move ${deal.title} right to ${nextStage.name}`
                                          : `Cannot move ${deal.title} further right`
                                      }
                                      onClick={() =>
                                        nextStage && void handleMoveStage(deal, nextStage, true)
                                      }
                                      className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-border-subtle bg-surface text-fg-primary hover:border-border-strong disabled:opacity-35 disabled:cursor-not-allowed transition-colors duration-fast"
                                    >
                                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          ) : (
            /* ---- SYNCHRONIZED LIST VIEW ---- */
            <div
              data-testid="crm-deals-list"
              role="region"
              aria-label="Deals list view"
              className="flex-1 min-w-0 min-h-0 overflow-y-auto mbots-scroll p-3 min-[900px]:px-5 space-y-2"
            >
              {/* Sort Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface/95 px-3 py-2">
                <div className="flex flex-wrap items-center gap-3">
                  {sortHeaderButton('title', 'Deal')}
                  {sortHeaderButton('stage', 'Stage')}
                  {sortHeaderButton('amount_minor', 'Value')}
                  {sortHeaderButton('expected_close_date', 'Close date')}
                  {sortHeaderButton('updated_at', 'Updated')}
                </div>
                <span className="font-mono text-[10.5px] text-fg-secondary">
                  {dealsTotal} {dealsTotal === 1 ? 'deal' : 'deals'}
                </span>
              </div>

              {/* Deal Rows */}
              <div className="space-y-1.5">
                {deals.map((deal) => {
                  const active = selectedDealId === deal.id;
                  const overdue = isDealOverdue(deal);
                  return (
                    <div
                      key={deal.id}
                      data-crm-deal-row={deal.id}
                      className={cn(
                        'rounded-xl border px-3 py-2.5 transition-colors duration-fast flex flex-wrap items-center justify-between gap-2.5',
                        active
                          ? 'border-fg-primary bg-surface-2 shadow-xs'
                          : 'border-border-subtle bg-surface/95 hover:border-border-strong',
                      )}
                    >
                      <div className="min-w-[180px] flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void selectDeal(deal.id)}
                            className="text-xs font-semibold text-fg-primary hover:underline text-left"
                          >
                            {deal.title}
                          </button>
                          <span className="font-mono text-[10px] text-fg-secondary">
                            {deal.effectiveProbability}%
                            {deal.manualProbability !== null ? ' manual' : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-fg-secondary truncate">
                          {[deal.companyName, deal.primaryContactName, deal.nextStep]
                            .filter(Boolean)
                            .join(' · ') || 'No company linked yet'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {/* Inline Stage Selector */}
                        <select
                          aria-label={`Stage for ${deal.title}`}
                          value={deal.stageId}
                          disabled={movingDealId === deal.id}
                          onChange={(e) => {
                            const target = stages.find((s) => s.id === e.target.value);
                            if (target) void handleMoveStage(deal, target, false);
                          }}
                          className="h-7 rounded-full border border-border-strong bg-canvas px-2.5 text-[11px] font-semibold text-fg-primary focus:border-accent focus:outline-none"
                        >
                          {stages.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.defaultProbability}%)
                            </option>
                          ))}
                        </select>

                        {/* Value */}
                        <span
                          data-testid={`crm-deal-list-value-${deal.id}`}
                          className="min-w-[84px] text-right font-mono text-xs font-bold text-fg-primary"
                        >
                          {formatMoneyMinor(deal.amountMinor, deal.currency)}
                        </span>

                        {/* Expected Close Date */}
                        <span
                          data-testid={`crm-deal-list-close-${deal.id}`}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10.5px]',
                            overdue
                              ? 'border-danger-border bg-danger-subtle text-danger-ink font-semibold'
                              : 'border-border-subtle bg-canvas text-fg-secondary',
                          )}
                        >
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                          <span>{formatCloseDateShort(deal.expectedCloseDate)}</span>
                        </span>

                        {/* Bot Owner */}
                        <span
                          data-testid={`crm-deal-list-owner-${deal.id}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-[11px] font-medium text-fg-primary max-w-[170px]"
                        >
                          {deal.ownerMinionCharacterId ? (
                            <Avatar
                              characterId={deal.ownerMinionCharacterId as MinionCharacterId}
                              paletteId={
                                (deal.ownerMinionPaletteId ?? undefined) as
                                  | MinionPaletteId
                                  | undefined
                              }
                              size={16}
                              staticFace
                            />
                          ) : (
                            <User className="h-3 w-3 text-fg-secondary shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate">
                            {deal.ownerMinionName
                              ? deal.ownerMinionArchived
                                ? `${deal.ownerMinionName} (Archived)`
                                : deal.ownerMinionName
                              : 'Unassigned'}
                          </span>
                        </span>

                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void selectDeal(deal.id)}
                        >
                          Inspect
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {dealsHasMore ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  disabled={loadingList}
                  onClick={() => void loadPipeline(true)}
                >
                  Load more deals
                </Button>
              ) : null}
            </div>
          )}
        </div>

        {/* Right Deal Inspector Pane / Drawer */}
        {selectedDealId ? (
          <DealInspectorPane
            detail={dealDetail}
            loading={loadingDetail}
            stages={stages}
            onClose={clearSelection}
            onOpenCompany={onOpenCompany}
            onOpenContact={onOpenContact}
            onScheduleFollowup={onScheduleFollowup}
            onOpenLibraryItem={onOpenLibraryItem}
            onOpenMinionChat={onOpenMinionChat}
            onOpenChannel={onOpenChannel}
            onOpenApps={onOpenApps}
            onRefresh={() => void refreshAll()}
          />
        ) : null}
      </div>
    </div>
  );
}

// ---- Deal Inspector Pane (Inline Editable Details + Unified Deal History) ----

interface DealInspectorPaneProps {
  detail: CrmDealDetail | null;
  loading: boolean;
  stages: CrmStage[];
  onClose: () => void;
  onOpenCompany: (companyId: string) => void;
  onOpenContact: (contactId: string) => void;
  onScheduleFollowup?: (preset: {
    dealId?: string;
    companyId?: string;
    contactId?: string;
    minionId?: string;
  }) => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onOpenMinionChat?: (minionId: string, threadId?: string) => void;
  onOpenChannel?: (channelId: string) => void;
  onOpenApps?: () => void;
  onRefresh: () => void;
}

function DealInspectorPane({
  detail,
  loading,
  stages,
  onClose,
  onOpenCompany,
  onOpenContact,
  onScheduleFollowup,
  onOpenLibraryItem,
  onOpenMinionChat,
  onOpenChannel,
  onOpenApps,
  onRefresh,
}: DealInspectorPaneProps) {
  const companies = useCrmStore((s) => s.companies);
  const contacts = useCrmStore((s) => s.contacts);
  const dealIntelligence = useCrmStore((s) => s.dealIntelligence);
  const setDealIntelligence = useCrmStore((s) => s.setDealIntelligence);
  const selectDeal = useCrmStore((s) => s.selectDeal);
  const moveDealToStage = useCrmStore((s) => s.moveDealToStage);
  const loadPipeline = useCrmStore((s) => s.loadPipeline);
  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const connectedApps = useAppsStore((s) => s.apps);
  const showToast = useToastStore((s) => s.showToast);

  const roleNameById = useMemo(
    () => new Map(roles.map((r) => [r.id, r.name])),
    [roles],
  );

  const deal = detail?.deal ?? null;
  const inspectorRef = useRef<HTMLElement | null>(null);

  const titleId = useId();
  const stageSelectId = useId();
  const ownerSelectId = useId();
  const valueInputId = useId();
  const currencySelectId = useId();
  const closeDateId = useId();
  const manualProbId = useId();
  const closeReasonId = useId();
  const nextStepId = useId();
  const summaryId = useId();
  const companySelectId = useId();
  const contactSelectId = useId();

  const [title, setTitle] = useState('');
  const [stageId, setStageId] = useState('');
  const [ownerMinionId, setOwnerMinionId] = useState('');
  const [amountInput, setAmountInput] = useState('0');
  const [currency, setCurrency] = useState('USD');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [manualProbability, setManualProbability] = useState('');
  const [closeReason, setCloseReason] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [summary, setSummary] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [primaryContactId, setPrimaryContactId] = useState('');
  const [saving, setSaving] = useState(false);

  // Deal timeline inline panels
  const [activePanel, setActivePanel] = useState<DealComposerPanel>('none');
  const [noteKind, setNoteKind] = useState<'note' | 'call' | 'meeting'>('note');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [panelBusy, setPanelBusy] = useState(false);
  const [linkableFiles, setLinkableFiles] = useState<LibraryItem[]>([]);
  const [selectedFileId, setSelectedFileId] = useState('');
  const [fileLinkNote, setFileLinkNote] = useState('');
  const [linkableConvs, setLinkableConvs] = useState<CrmLinkableConversations>({
    threads: [],
    channels: [],
  });
  const [selectedConvValue, setSelectedConvValue] = useState('');
  const [convLinkNote, setConvLinkNote] = useState('');
  const [linkableMsgs, setLinkableMsgs] = useState<LinkablePermittedMessage[]>([]);

  useEffect(() => {
    if (!deal) return;
    setTitle(deal.title);
    setStageId(deal.stageId);
    setOwnerMinionId(deal.ownerMinionId ?? '');
    setAmountInput(formatMinorForInput(deal.amountMinor, deal.currency));
    setCurrency(deal.currency);
    setExpectedCloseDate(deal.expectedCloseDate ?? '');
    setManualProbability(deal.manualProbability !== null ? String(deal.manualProbability) : '');
    setCloseReason(deal.closeReason);
    setNextStep(deal.nextStep);
    setSummary(deal.summary);
    setCompanyId(deal.companyId ?? '');
    setPrimaryContactId(deal.primaryContactId ?? '');
    setActivePanel('none');
    if (inspectorRef.current) {
      inspectorRef.current.scrollTop = 0;
    }
  }, [deal]);

  const selectedStageObj = useMemo(
    () => stages.find((s) => s.id === stageId) ?? detail?.stage ?? null,
    [detail?.stage, stageId, stages],
  );

  const stageIndex = useMemo(
    () => stages.findIndex((s) => s.id === (deal?.stageId ?? '')),
    [deal?.stageId, stages],
  );

  const filteredContacts = useMemo(() => {
    if (!companyId) return contacts;
    return contacts.filter((c) => c.companyId === companyId || c.id === primaryContactId);
  }, [companyId, contacts, primaryContactId]);

  const connectedMessagingApps = useMemo(
    () => connectedApps.filter((a) => a.status === 'connected'),
    [connectedApps],
  );

  const handleSaveDealChanges = async () => {
    if (!deal) return;
    if (!title.trim()) {
      showToast('Deal title is required.');
      return;
    }
    const parsedMinor = parseMoneyToMinor(amountInput, currency);
    if (parsedMinor === null) {
      showToast('Enter a valid non-negative deal value.');
      return;
    }
    let parsedProb: number | null = null;
    let clearProb = false;
    if (manualProbability.trim() === '') {
      clearProb = true;
    } else {
      const n = Number(manualProbability.trim());
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        showToast('Manual probability must be between 0 and 100.');
        return;
      }
      parsedProb = Math.round(n);
    }

    setSaving(true);
    try {
      const updated = await saveCrmDeal({
        id: deal.id,
        title: title.trim(),
        companyId: companyId || null,
        primaryContactId: primaryContactId || null,
        stageId: stageId || deal.stageId,
        amountMinor: parsedMinor,
        currency,
        manualProbability: parsedProb,
        clearManualProbability: clearProb,
        expectedCloseDate: expectedCloseDate.trim() || null,
        closeReason: closeReason.trim(),
        ownerMinionId: ownerMinionId || null,
        nextStep: nextStep.trim(),
        summary: summary.trim(),
      });
      showToast(`Saved ${updated.title}.`);
      await Promise.all([loadPipeline(false), selectDeal(updated.id)]);
      if (inspectorRef.current) {
        inspectorRef.current.scrollTop = 0;
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleStepStage = async (delta: -1 | 1) => {
    if (!deal) return;
    const next = stages[stageIndex + delta];
    if (!next) return;
    try {
      await moveDealToStage(deal.id, next.id, null, null);
      showToast(`Moved ${deal.title} to ${next.name}.`);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleArchiveDeal = async () => {
    if (!deal) return;
    try {
      await archiveCrmDeal(deal.id, true);
      showToast(`Archived ${deal.title}.`);
      onClose();
      onRefresh();
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const openPanel = async (panel: DealComposerPanel) => {
    if (!deal) return;
    if (activePanel === panel) {
      setActivePanel('none');
      return;
    }
    setActivePanel(panel);
    if (panel === 'file') {
      try {
        const { listLibraryItems } = await import('../lib/libraryApi');
        const res = await listLibraryItems({ limit: 50, offset: 0 });
        setLinkableFiles(res.items);
        if (res.items.length > 0 && !selectedFileId) setSelectedFileId(res.items[0]!.id);
      } catch (err) {
        showToast(formatApiError(err));
      }
    } else if (panel === 'conversation') {
      try {
        const res = await listCrmLinkableConversations();
        setLinkableConvs(res);
        if (res.threads.length > 0) setSelectedConvValue(`thread:${res.threads[0]!.threadId}`);
        else if (res.channels.length > 0)
          setSelectedConvValue(`channel:${res.channels[0]!.channelId}`);
        else setSelectedConvValue('');
      } catch (err) {
        showToast(formatApiError(err));
      }
    } else if (panel === 'message') {
      try {
        const msgs = await listLinkablePermittedMessages(deal.primaryContactId, deal.companyId);
        setLinkableMsgs(msgs);
      } catch (err) {
        showToast(formatApiError(err));
      }
    }
  };

  const handleAddNote = async () => {
    if (!deal) return;
    if (!noteTitle.trim() && !noteBody.trim()) {
      showToast('Write a title or note first.');
      return;
    }
    setPanelBusy(true);
    try {
      await addCrmNote({
        companyId: deal.companyId,
        contactId: deal.primaryContactId,
        dealId: deal.id,
        kind: noteKind,
        title: noteTitle.trim(),
        body: noteBody.trim(),
      });
      setNoteTitle('');
      setNoteBody('');
      setActivePanel('none');
      showToast('Added note to deal history.');
      await selectDeal(deal.id);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLinkFile = async () => {
    if (!deal || !selectedFileId) return;
    setPanelBusy(true);
    try {
      await linkCrmFile({
        companyId: deal.companyId,
        contactId: deal.primaryContactId,
        dealId: deal.id,
        libraryItemId: selectedFileId,
        note: fileLinkNote.trim() || null,
      });
      setFileLinkNote('');
      setActivePanel('none');
      showToast('Linked Library file to deal.');
      await selectDeal(deal.id);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLinkConversation = async () => {
    if (!deal || !selectedConvValue) return;
    setPanelBusy(true);
    try {
      const isThread = selectedConvValue.startsWith('thread:');
      const id = selectedConvValue.replace(/^(thread:|channel:)/, '');
      await linkCrmConversation({
        companyId: deal.companyId,
        contactId: deal.primaryContactId,
        dealId: deal.id,
        threadId: isThread ? id : null,
        channelId: isThread ? null : id,
        note: convLinkNote.trim() || null,
      });
      setConvLinkNote('');
      setActivePanel('none');
      showToast('Linked conversation to deal.');
      await selectDeal(deal.id);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLinkMessage = async (msg: LinkablePermittedMessage) => {
    if (!deal) return;
    setPanelBusy(true);
    try {
      await linkCrmPermittedMessage({
        companyId: deal.companyId,
        contactId: deal.primaryContactId,
        dealId: deal.id,
        appId: msg.appId,
        externalMessageId: msg.externalMessageId,
        externalThreadRef: msg.externalThreadRef,
        direction: msg.direction,
        subject: msg.subject,
        snippet: msg.snippet,
        senderRef: msg.senderRef,
        recipientRef: msg.recipientRef,
        occurredAt: msg.occurredAt,
      });
      showToast(`Linked ${msg.appName} message to deal.`);
      await selectDeal(deal.id);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  return (
    <aside
      ref={inspectorRef}
      aria-label="Deal inspector"
      data-testid="crm-deal-inspector"
      className="w-full min-[980px]:w-[420px] min-[1220px]:w-[460px] shrink-0 h-full overflow-y-auto mbots-scroll border-l border-border-subtle bg-surface/98 p-4 space-y-4"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2 min-w-0">
          <Button variant="ghost" size="sm" onClick={onClose} className="min-[980px]:hidden">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back</span>
          </Button>
          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary truncate">
            Deal inspector
          </span>
        </div>
        <div className="flex items-center gap-1">
          {deal ? (
            <Button variant="ghost" size="sm" onClick={() => void handleArchiveDeal()}>
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Archive</span>
            </Button>
          ) : null}
          <IconButton aria-label="Close deal inspector" size="sm" onClick={onClose}>
            <X className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {loading && !deal ? (
        <p className="py-10 text-center text-xs text-fg-secondary">Loading deal…</p>
      ) : !deal ? (
        <p className="py-10 text-center text-xs text-fg-secondary">Deal not found.</p>
      ) : (
        <>
          {/* Linked Records & Quick Stage Stepper */}
          <div className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                data-testid="crm-deal-inspector-stage-badge"
                className={cn(
                  'inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider',
                  stageToneClasses(deal.stageOutcome),
                )}
              >
                {deal.stageName} · {deal.effectiveProbability}%
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={stageIndex <= 0}
                  onClick={() => void handleStepStage(-1)}
                >
                  <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                  <span>Prev</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={stageIndex < 0 || stageIndex >= stages.length - 1}
                  onClick={() => void handleStepStage(1)}
                >
                  <span>Next</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {detail?.company ? (
                <button
                  type="button"
                  onClick={() => onOpenCompany(detail.company!.id)}
                  className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-0.5 font-medium text-fg-primary hover:border-border-strong"
                >
                  <Building2 className="h-3 w-3" aria-hidden="true" />
                  <span>{detail.company.name}</span>
                </button>
              ) : null}
              {detail?.primaryContact ? (
                <button
                  type="button"
                  onClick={() => onOpenContact(detail.primaryContact!.id)}
                  className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2.5 py-0.5 font-medium text-fg-primary hover:border-border-strong"
                >
                  <User className="h-3 w-3" aria-hidden="true" />
                  <span>{detail.primaryContact.fullName}</span>
                </button>
              ) : null}
              {deal.ownerMinionId && onOpenMinionChat ? (
                <button
                  type="button"
                  onClick={() => onOpenMinionChat(deal.ownerMinionId!)}
                  className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2.5 py-0.5 font-medium text-fg-primary hover:bg-hover"
                >
                  <MessageSquare className="h-3 w-3" aria-hidden="true" />
                  <span>Chat with {deal.ownerMinionName ?? 'bot'}</span>
                </button>
              ) : null}
              {onScheduleFollowup && deal.stageOutcome === 'open' && !deal.archived ? (
                <button
                  type="button"
                  onClick={() =>
                    onScheduleFollowup({
                      dealId: deal.id,
                      companyId: deal.companyId ?? undefined,
                      contactId: deal.primaryContactId ?? undefined,
                      minionId: deal.ownerMinionId ?? undefined,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-fg-primary bg-fg-primary text-canvas px-2.5 py-0.5 font-medium hover:opacity-90"
                >
                  <Calendar className="h-3 w-3" aria-hidden="true" />
                  <span>Schedule follow-up</span>
                </button>
              ) : null}
            </div>

            {deal.ownerMinionArchived && deal.ownerMinionName ? (
              <p className="rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-[11px] text-fg-secondary">
                Previously assigned to{' '}
                <strong className="text-fg-primary">{deal.ownerMinionName}</strong>
                {deal.ownerMinionRoleName ? ` (${deal.ownerMinionRoleName})` : ''}, who has been let
                go. Assign an active teammate below when ready.
              </p>
            ) : null}
          </div>

          {/* Inline Editable Deal Fields */}
          <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-3">
            <div className="space-y-1">
              <label htmlFor={titleId} className="block text-[11px] font-semibold text-fg-primary">
                Deal title
              </label>
              <input
                id={titleId}
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor={stageSelectId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  Stage
                </label>
                <select
                  id={stageSelectId}
                  value={stageId}
                  onChange={(e) => setStageId(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.defaultProbability}%)
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={ownerSelectId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  Assigned bot
                </label>
                <select
                  id={ownerSelectId}
                  value={ownerMinionId}
                  onChange={(e) => setOwnerMinionId(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  <option value="">Unassigned</option>
                  {minions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {roleNameById.get(m.roleId) ?? m.roleId}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={valueInputId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  Deal value
                </label>
                <div className="flex gap-1.5">
                  <select
                    id={currencySelectId}
                    aria-label="Deal currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-[74px] h-8 rounded-lg border border-border-subtle bg-surface px-1.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                  >
                    {COMMON_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    id={valueInputId}
                    type="text"
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="24000"
                    className="flex-1 min-w-0 h-8 rounded-lg border border-border-subtle bg-surface px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={closeDateId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  Expected close date
                </label>
                <input
                  id={closeDateId}
                  type="date"
                  value={expectedCloseDate}
                  onChange={(e) => setExpectedCloseDate(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={companySelectId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  Company
                </label>
                <select
                  id={companySelectId}
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  <option value="">No company</option>
                  {companies.map((co) => (
                    <option key={co.id} value={co.id}>
                      {co.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={contactSelectId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  Primary contact
                </label>
                <select
                  id={contactSelectId}
                  value={primaryContactId}
                  onChange={(e) => setPrimaryContactId(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                >
                  <option value="">No contact</option>
                  {filteredContacts.map((ct) => (
                    <option key={ct.id} value={ct.id}>
                      {ct.fullName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={manualProbId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  Manual probability (%)
                </label>
                {manualProbability.trim() !== '' ? (
                  <button
                    type="button"
                    onClick={() => setManualProbability('')}
                    className="text-[10.5px] text-fg-secondary hover:text-fg-primary underline"
                  >
                    Use stage default ({selectedStageObj?.defaultProbability ?? 0}%)
                  </button>
                ) : null}
              </div>
              <input
                id={manualProbId}
                type="number"
                min={0}
                max={100}
                value={manualProbability}
                onChange={(e) => setManualProbability(e.target.value)}
                placeholder={`Stage default (${selectedStageObj?.defaultProbability ?? 0}%)`}
                className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            {selectedStageObj && selectedStageObj.outcome !== 'open' ? (
              <div className="space-y-1">
                <label
                  htmlFor={closeReasonId}
                  className="block text-[11px] font-semibold text-fg-primary"
                >
                  {selectedStageObj.outcome === 'won' ? 'Win note' : 'Loss reason'}
                </label>
                <input
                  id={closeReasonId}
                  type="text"
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  placeholder={
                    selectedStageObj.outcome === 'won'
                      ? 'Signed annual order form'
                      : 'Budget deferred until Q3'
                  }
                  className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
              </div>
            ) : null}

            <div className="space-y-1">
              <label
                htmlFor={nextStepId}
                className="block text-[11px] font-semibold text-fg-primary"
              >
                Next step
              </label>
              <input
                id={nextStepId}
                type="text"
                value={nextStep}
                onChange={(e) => setNextStep(e.target.value)}
                placeholder="Send revised pricing before Thursday review"
                className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor={summaryId}
                className="block text-[11px] font-semibold text-fg-primary"
              >
                Deal notes
              </label>
              <textarea
                id={summaryId}
                rows={2}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Scope, key stakeholders, or timeline context…"
                className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                variant="action"
                size="sm"
                disabled={saving}
                onClick={() => void handleSaveDealChanges()}
              >
                Save deal changes
              </Button>
            </div>
          </div>

          {/* Lead Score, Explainable Factors & Source-Backed Research (B.15) */}
          <CrmDealIntelligencePanel
            deal={deal}
            intelligence={
              dealIntelligence && dealIntelligence.dealId === deal.id ? dealIntelligence : null
            }
            onIntelligenceChanged={setDealIntelligence}
            onOpenLibraryItem={onOpenLibraryItem}
            onOpenCompany={onOpenCompany}
            onOpenContact={onOpenContact}
          />

          {/* Deal History & Quick Linking */}
          <div className="rounded-xl border border-border-subtle bg-canvas p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
                Deal history ({detail?.totalActivities ?? 0})
              </h3>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant={activePanel === 'note' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => void openPanel('note')}
                >
                  <StickyNote className="h-3 w-3" aria-hidden="true" />
                  <span>Note</span>
                </Button>
                <Button
                  variant={activePanel === 'message' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => void openPanel('message')}
                >
                  <Mail className="h-3 w-3" aria-hidden="true" />
                  <span>Message</span>
                </Button>
                <Button
                  variant={activePanel === 'file' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => void openPanel('file')}
                >
                  <FileText className="h-3 w-3" aria-hidden="true" />
                  <span>File</span>
                </Button>
                <Button
                  variant={activePanel === 'conversation' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => void openPanel('conversation')}
                >
                  <MessageSquare className="h-3 w-3" aria-hidden="true" />
                  <span>Chat</span>
                </Button>
              </div>
            </div>

            {activePanel === 'note' ? (
              <div className="rounded-lg border border-border-strong bg-surface p-2.5 space-y-2">
                <div className="flex gap-1">
                  {(['note', 'call', 'meeting'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={noteKind === k}
                      onClick={() => setNoteKind(k)}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[10.5px] font-medium capitalize',
                        noteKind === k
                          ? 'border-fg-primary bg-fg-primary text-canvas'
                          : 'border-border-subtle bg-canvas text-fg-secondary',
                      )}
                    >
                      {k}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  aria-label="Deal note title"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Summary title…"
                  className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
                <textarea
                  rows={2}
                  aria-label="Deal note details"
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Key takeaways or next actions…"
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                />
                <div className="flex justify-end gap-1.5">
                  <Button variant="ghost" size="sm" onClick={() => setActivePanel('none')}>
                    Cancel
                  </Button>
                  <Button
                    variant="action"
                    size="sm"
                    disabled={panelBusy}
                    onClick={() => void handleAddNote()}
                  >
                    Save note
                  </Button>
                </div>
              </div>
            ) : null}

            {activePanel === 'file' ? (
              <div className="rounded-lg border border-border-strong bg-surface p-2.5 space-y-2">
                {linkableFiles.length === 0 ? (
                  <p className="text-xs text-fg-secondary">
                    No Library files yet. Upload a file in Library first.
                  </p>
                ) : (
                  <>
                    <select
                      aria-label="Choose Library file for deal"
                      value={selectedFileId}
                      onChange={(e) => setSelectedFileId(e.target.value)}
                      className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                    >
                      {linkableFiles.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title} (v{item.currentVersion})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      aria-label="Deal file link note"
                      value={fileLinkNote}
                      onChange={(e) => setFileLinkNote(e.target.value)}
                      placeholder="Optional context…"
                      className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => setActivePanel('none')}>
                        Cancel
                      </Button>
                      <Button
                        variant="action"
                        size="sm"
                        disabled={panelBusy}
                        onClick={() => void handleLinkFile()}
                      >
                        Link file
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {activePanel === 'conversation' ? (
              <div className="rounded-lg border border-border-strong bg-surface p-2.5 space-y-2">
                {linkableConvs.threads.length === 0 && linkableConvs.channels.length === 0 ? (
                  <p className="text-xs text-fg-secondary">No conversations available to link yet.</p>
                ) : (
                  <>
                    <select
                      aria-label="Choose conversation for deal"
                      value={selectedConvValue}
                      onChange={(e) => setSelectedConvValue(e.target.value)}
                      className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
                    >
                      {linkableConvs.threads.map((t) => (
                        <option key={t.threadId} value={`thread:${t.threadId}`}>
                          {t.minionName} · {t.title}
                        </option>
                      ))}
                      {linkableConvs.channels.map((c) => (
                        <option key={c.channelId} value={`channel:${c.channelId}`}>
                          #{c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      aria-label="Deal conversation note"
                      value={convLinkNote}
                      onChange={(e) => setConvLinkNote(e.target.value)}
                      placeholder="Optional note…"
                      className="w-full h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => setActivePanel('none')}>
                        Cancel
                      </Button>
                      <Button
                        variant="action"
                        size="sm"
                        disabled={panelBusy}
                        onClick={() => void handleLinkConversation()}
                      >
                        Link chat
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {activePanel === 'message' ? (
              <div className="rounded-lg border border-border-strong bg-surface p-2.5 space-y-2">
                {connectedMessagingApps.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-secondary">
                    <span>Connect Gmail, Slack, or HubSpot in Apps to link messages.</span>
                    {onOpenApps ? (
                      <Button variant="secondary" size="sm" onClick={onOpenApps}>
                        Open Apps
                      </Button>
                    ) : null}
                  </div>
                ) : linkableMsgs.length === 0 ? (
                  <p className="text-xs text-fg-secondary">
                    No approved connected-app messages found for this deal yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {linkableMsgs.slice(0, 6).map((msg) => (
                      <div
                        key={`${msg.appId}:${msg.externalMessageId}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-fg-primary truncate">{msg.subject}</p>
                          <p className="text-[10.5px] text-fg-secondary truncate">
                            {msg.appName} · {msg.recipientRef ?? msg.senderRef ?? ''}
                          </p>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={panelBusy}
                          onClick={() => void handleLinkMessage(msg)}
                        >
                          Link
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {/* Timeline items */}
            <div data-testid="crm-deal-timeline" className="space-y-1.5">
              {(detail?.activities ?? []).length === 0 ? (
                <p className="text-xs text-fg-secondary py-2">
                  Stage moves, notes, files, messages, and chats linked to this deal appear here.
                </p>
              ) : (
                (detail?.activities ?? []).map((act) => (
                  <div
                    key={act.id}
                    className="rounded-lg border border-border-subtle bg-surface px-2.5 py-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full border border-border-subtle bg-surface-2 px-1.5 py-px font-mono text-[9.5px] font-semibold uppercase text-fg-primary">
                        {activityKindLabel(act)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-fg-secondary">
                          {formatTimestamp(act.occurredAt)}
                        </span>
                        <IconButton
                          aria-label="Remove deal history item"
                          size="sm"
                          onClick={() => {
                            void deleteCrmActivity(act.id)
                              .then(() => selectDeal(deal.id))
                              .catch((err) => showToast(formatApiError(err)));
                          }}
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </IconButton>
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-fg-primary">{act.title}</p>
                    {act.body ? (
                      <p className="text-[11px] text-fg-secondary whitespace-pre-wrap">{act.body}</p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {act.kind === 'file' && act.libraryItemId && onOpenLibraryItem ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenLibraryItem(act.libraryItemId!)}
                        >
                          <FileText className="h-3 w-3" aria-hidden="true" />
                          <span>Open in Library</span>
                        </Button>
                      ) : null}
                      {act.kind === 'conversation' && act.channelId && onOpenChannel ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenChannel(act.channelId!)}
                        >
                          <Hash className="h-3 w-3" aria-hidden="true" />
                          <span>Open channel</span>
                        </Button>
                      ) : null}
                      {act.kind === 'conversation' && act.minionId && onOpenMinionChat ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenMinionChat(act.minionId!, act.threadId ?? undefined)}
                        >
                          <MessageSquare className="h-3 w-3" aria-hidden="true" />
                          <span>Open chat</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}

// ---- Create Deal Modal ----

export interface DealFormModalProps {
  open: boolean;
  preset?: DealPresetContext | null;
  stages: CrmStage[];
  companies: CrmCompany[];
  contacts: CrmContact[];
  onClose: () => void;
  onSaved: (deal: CrmDeal) => void;
}

export function DealFormModal({
  open,
  preset,
  stages,
  companies,
  contacts,
  onClose,
  onSaved,
}: DealFormModalProps) {
  const minions = useMinionsStore((s) => s.minions);
  const roles = useRolesStore((s) => s.roles);
  const showToast = useToastStore((s) => s.showToast);

  const roleNameById = useMemo(
    () => new Map(roles.map((r) => [r.id, r.name])),
    [roles],
  );

  const titleId = useId();
  const stageId = useId();
  const ownerId = useId();
  const valueId = useId();
  const currencyId = useId();
  const closeDateId = useId();
  const companyIdField = useId();
  const contactIdField = useId();
  const nextStepId = useId();

  const defaultStageId =
    preset?.stageId || stages.find((s) => s.outcome === 'open')?.id || stages[0]?.id || '';
  const defaultSalesBot = useMemo(
    () => minions.find((m) => m.roleId === 'sales')?.id ?? '',
    [minions],
  );

  const [title, setTitle] = useState('');
  const [selectedStageId, setSelectedStageId] = useState(defaultStageId);
  const [ownerMinionId, setOwnerMinionId] = useState(defaultSalesBot);
  const [companyId, setCompanyId] = useState(preset?.companyId ?? '');
  const [primaryContactId, setPrimaryContactId] = useState(preset?.contactId ?? '');
  const [amountInput, setAmountInput] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filteredContacts = useMemo(() => {
    if (!companyId) return contacts;
    return contacts.filter((c) => c.companyId === companyId || c.id === primaryContactId);
  }, [companyId, contacts, primaryContactId]);

  const handleSave = async () => {
    if (!title.trim()) {
      setFormError('Deal title is required.');
      return;
    }
    const minor = parseMoneyToMinor(amountInput, currency);
    if (minor === null) {
      setFormError('Enter a valid non-negative deal value.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const saved = await saveCrmDeal({
        title: title.trim(),
        companyId: companyId || null,
        primaryContactId: primaryContactId || null,
        stageId: selectedStageId || null,
        amountMinor: minor,
        currency,
        expectedCloseDate: expectedCloseDate.trim() || null,
        ownerMinionId: ownerMinionId || null,
        nextStep: nextStep.trim(),
      });
      showToast(`Created ${saved.title}.`);
      onSaved(saved);
    } catch (err) {
      setFormError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New deal"
      description="Track a lead or opportunity across pipeline stages and assign a bot owner."
    >
      <div className="space-y-3" data-testid="crm-deal-modal">
        {formError ? (
          <p role="alert" className="text-xs font-medium text-danger-ink">
            {formError}
          </p>
        ) : null}

        <div className="space-y-1">
          <label htmlFor={titleId} className="block text-xs font-medium text-fg-primary">
            Deal title
          </label>
          <input
            id={titleId}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Northstar 50-Seat Expansion"
            className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label htmlFor={stageId} className="block text-xs font-medium text-fg-primary">
              Stage
            </label>
            <select
              id={stageId}
              value={selectedStageId}
              onChange={(e) => setSelectedStageId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.defaultProbability}%)
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={ownerId} className="block text-xs font-medium text-fg-primary">
              Assigned bot
            </label>
            <select
              id={ownerId}
              value={ownerMinionId}
              onChange={(e) => setOwnerMinionId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">Unassigned</option>
              {minions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {roleNameById.get(m.roleId) ?? m.roleId}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={valueId} className="block text-xs font-medium text-fg-primary">
              Deal value
            </label>
            <div className="flex gap-1.5">
              <select
                id={currencyId}
                aria-label="Currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-[74px] h-9 rounded-lg border border-border-subtle bg-canvas px-2 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              >
                {COMMON_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                id={valueId}
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="24000"
                className="flex-1 min-w-0 h-9 rounded-lg border border-border-subtle bg-canvas px-3 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor={closeDateId} className="block text-xs font-medium text-fg-primary">
              Expected close date
            </label>
            <input
              id={closeDateId}
              type="date"
              value={expectedCloseDate}
              onChange={(e) => setExpectedCloseDate(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 font-mono text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor={companyIdField} className="block text-xs font-medium text-fg-primary">
              Company
            </label>
            <select
              id={companyIdField}
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">No company</option>
              {companies.map((co) => (
                <option key={co.id} value={co.id}>
                  {co.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={contactIdField} className="block text-xs font-medium text-fg-primary">
              Primary contact
            </label>
            <select
              id={contactIdField}
              value={primaryContactId}
              onChange={(e) => setPrimaryContactId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">No contact</option>
              {filteredContacts.map((ct) => (
                <option key={ct.id} value={ct.id}>
                  {ct.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor={nextStepId} className="block text-xs font-medium text-fg-primary">
            Next step
          </label>
          <input
            id={nextStepId}
            type="text"
            value={nextStep}
            onChange={(e) => setNextStep(e.target.value)}
            placeholder="Share enterprise price sheet and schedule follow-up"
            className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="action" size="sm" disabled={saving} onClick={() => void handleSave()}>
            Create deal
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ---- Stage Manager Modal ----

export interface StageManagerModalProps {
  open: boolean;
  stages: CrmStage[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export function StageManagerModal({
  open,
  stages,
  onClose,
  onChanged,
}: StageManagerModalProps) {
  const showToast = useToastStore((s) => s.showToast);
  const [newName, setNewName] = useState('');
  const [newProb, setNewProb] = useState('40');
  const [newOutcome, setNewOutcome] = useState<CrmStageOutcome>('open');
  const [busy, setBusy] = useState(false);
  const [deletingStage, setDeletingStage] = useState<CrmStage | null>(null);
  const [reassignId, setReassignId] = useState('');

  const handleAddStage = async () => {
    if (!newName.trim()) {
      showToast('Enter a stage name first.');
      return;
    }
    setBusy(true);
    try {
      await saveCrmStage({
        name: newName.trim(),
        defaultProbability: Math.max(0, Math.min(100, Number(newProb) || 0)),
        outcome: newOutcome,
      });
      setNewName('');
      await onChanged();
      showToast('Added pipeline stage.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= stages.length) return;
    const ids = stages.map((s) => s.id);
    const [item] = ids.splice(idx, 1);
    ids.splice(nextIdx, 0, item!);
    setBusy(true);
    try {
      await reorderCrmStages(ids);
      await onChanged();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateProbability = async (stage: CrmStage, nextProb: number) => {
    setBusy(true);
    try {
      await saveCrmStage({
        id: stage.id,
        name: stage.name,
        defaultProbability: Math.max(0, Math.min(100, Math.round(nextProb))),
        outcome: stage.outcome,
      });
      await onChanged();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingStage) return;
    setBusy(true);
    try {
      await deleteCrmStage(deletingStage.id, deletingStage.dealCount > 0 ? reassignId : null);
      setDeletingStage(null);
      await onChanged();
      showToast(`Removed stage ${deletingStage.name}.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Pipeline stages"
      description="Reorder stages, adjust default stage probabilities, or add custom open stages."
    >
      <div className="space-y-3" data-testid="crm-stage-manager-modal">
        <div className="space-y-1.5 max-h-[260px] overflow-y-auto mbots-scroll pr-0.5">
          {stages.map((st, idx) => (
            <div
              key={st.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-canvas px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                    stageToneClasses(st.outcome),
                  )}
                >
                  {st.outcome}
                </span>
                <span className="font-semibold text-fg-primary truncate">{st.name}</span>
                <span className="font-mono text-[10.5px] text-fg-secondary">
                  ({st.dealCount})
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <label className="inline-flex items-center gap-1 font-mono text-[10.5px] text-fg-secondary">
                  <span className="sr-only">Default probability for {st.name}</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    defaultValue={st.defaultProbability}
                    disabled={busy}
                    onBlur={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val) && val !== st.defaultProbability) {
                        void handleUpdateProbability(st, val);
                      }
                    }}
                    className="w-14 h-7 rounded-md border border-border-subtle bg-surface px-1.5 text-right font-mono text-xs text-fg-primary"
                  />
                  <span>%</span>
                </label>

                <IconButton
                  aria-label={`Move ${st.name} up`}
                  size="sm"
                  disabled={busy || idx === 0}
                  onClick={() => void handleMove(idx, -1)}
                >
                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                </IconButton>
                <IconButton
                  aria-label={`Move ${st.name} down`}
                  size="sm"
                  disabled={busy || idx === stages.length - 1}
                  onClick={() => void handleMove(idx, 1)}
                >
                  <ArrowDown className="h-3 w-3" aria-hidden="true" />
                </IconButton>
                <IconButton
                  aria-label={`Delete ${st.name}`}
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    const fallback = stages.find((x) => x.id !== st.id);
                    setReassignId(fallback?.id ?? '');
                    setDeletingStage(st);
                  }}
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                </IconButton>
              </div>
            </div>
          ))}
        </div>

        {deletingStage ? (
          <div className="rounded-xl border border-danger-border bg-danger-subtle p-3 space-y-2 text-xs">
            <p className="font-semibold text-danger-ink">
              Remove stage &ldquo;{deletingStage.name}&rdquo;?
            </p>
            {deletingStage.dealCount > 0 ? (
              <div className="space-y-1">
                <label className="block text-[11px] text-fg-primary">
                  Move {deletingStage.dealCount} deal(s) into:
                </label>
                <select
                  aria-label="Replacement stage for deals"
                  value={reassignId}
                  onChange={(e) => setReassignId(e.target.value)}
                  className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2 text-xs text-fg-primary"
                >
                  {stages
                    .filter((x) => x.id !== deletingStage.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </div>
            ) : null}
            <div className="flex justify-end gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => setDeletingStage(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
              >
                Remove stage
              </Button>
            </div>
          </div>
        ) : null}

        {/* Add Custom Stage */}
        <div className="pt-2 border-t border-border-subtle space-y-2">
          <p className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
            Add stage
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              aria-label="New stage name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Security Review"
              className="flex-1 min-w-[140px] h-8 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
            <input
              type="number"
              aria-label="New stage default probability"
              min={0}
              max={100}
              value={newProb}
              onChange={(e) => setNewProb(e.target.value)}
              className="w-16 h-8 rounded-lg border border-border-subtle bg-canvas px-2 font-mono text-xs text-fg-primary"
            />
            <select
              aria-label="New stage outcome"
              value={newOutcome}
              onChange={(e) => setNewOutcome(e.target.value as CrmStageOutcome)}
              className="h-8 rounded-lg border border-border-subtle bg-canvas px-2 text-xs text-fg-primary"
            >
              <option value="open">Open</option>
              <option value="won">Won</option>
              <option value="lost">Lost</option>
            </select>
            <Button
              variant="action"
              size="sm"
              disabled={busy}
              onClick={() => void handleAddStage()}
            >
              Add
            </Button>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}
