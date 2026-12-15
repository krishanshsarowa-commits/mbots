import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronUp,
  Filter,
  Gauge,
  Laptop,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { CliProviderId } from '../lib/api';
import { plainText } from '../lib/ownerText';
import { formatRelativeTime } from '../lib/starterPrompts';
import {
  formatBudgetUnits,
  formatMicrosUsd,
  formatTokensCount,
  type BudgetAlert,
  type BudgetInput,
  type BudgetPatch,
  type BudgetProgress,
  type CollapsedQuotaLimit,
  type DashboardFilters,
  type FacetPageRequest,
  type UsageBreakdownRow,
  type UsageChartMetric,
  type UsageDashboard,
  type UsageDayPoint,
  type UsageFacetList,
  type UsageGroupBy,
  type UsageRange,
  type UsageSource,
} from '../lib/usageApi';
import { PROVIDER_LABELS } from '../stores/providersStore';
import { Button, cn } from '../ui';

const UsageTrendChart = lazy(() =>
  import('./UsageTrendChart').then((m) => ({ default: m.UsageTrendChart })),
);
const UsageBudgetsPanel = lazy(() =>
  import('./UsageBudgetsPanel').then((m) => ({ default: m.UsageBudgetsPanel })),
);

export interface UsageDashboardPanelProps {
  dashboard: UsageDashboard | null;
  trendDays: UsageDayPoint[];
  activeFacetSearch?: { field: FacetPageRequest['field']; search: string } | null;
  appliedFacetSearch?: { field: FacetPageRequest['field']; search: string } | null;
  activeFacetSearches?: Partial<Record<FacetPageRequest['field'], string>>;
  appliedFacetSearches?: Partial<Record<FacetPageRequest['field'], string>>;
  facetLoadingFields?: Partial<Record<FacetPageRequest['field'], boolean>>;
  facetLoading?: boolean;
  loading: boolean;
  error: string | null;
  range: UsageRange;
  filters: DashboardFilters;
  activeDay: string | null;
  groupBy: UsageGroupBy;
  metric: UsageChartMetric;
  loadingMoreGroups: boolean;
  budgets: BudgetProgress[];
  budgetsLoading: boolean;
  budgetsError: string | null;
  alerts: BudgetAlert[];
  alertsError?: string | null;
  budgetsSectionRef: Ref<HTMLElement>;
  onRangeChange: (range: UsageRange) => void;
  onFiltersChange: (filters: DashboardFilters) => void;
  onClearFilters: () => void;
  onSelectDay: (dayKey: string | null) => void;
  onGroupByChange: (groupBy: UsageGroupBy) => void;
  onMetricChange: (metric: UsageChartMetric) => void;
  onDrillDownGroup: (row: UsageBreakdownRow) => void;
  onLoadMoreGroups: () => void;
  onLoadFacetOptions?: (req: FacetPageRequest) => void;
  onSaveBudget: (payload: {
    id?: string;
    input?: BudgetInput;
    patch?: BudgetPatch;
  }) => Promise<BudgetProgress>;
  onDeleteBudget: (id: string) => Promise<void>;
  onAcknowledgeAlert: (id: string) => Promise<void>;
  onFocusBudgets: () => void;
  onRetryDashboard: () => void;
  onRetryBudgets: () => void;
}

const NULL_SENTINEL = '__mbots_null__';

function formatResetTime(ts: number | null): string | null {
  if (!ts) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return null;
  }
}

function formatDateOnly(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function encodeNullable(val: string | null): string {
  return val === null ? NULL_SENTINEL : val;
}

function decodeNullable(val: string): string | null {
  return val === NULL_SENTINEL ? null : val;
}

interface FilterPickerProps {
  field: FacetPageRequest['field'];
  label: string;
  facet: UsageFacetList;
  selected: string[];
  activeSearch?: string;
  appliedSearch?: string;
  loading?: boolean;
  facetLoading?: boolean;
  onToggle: (encodedVal: string) => void;
  onLoadFacetOptions?: (req: FacetPageRequest) => void;
}

function FilterDropdown({
  field,
  label,
  facet,
  selected,
  activeSearch = '',
  appliedSearch = '',
  loading = false,
  facetLoading = false,
  onToggle,
  onLoadFacetOptions,
}: FilterPickerProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(activeSearch);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const count = selected.length;
  const showSearch = Boolean(
    onLoadFacetOptions &&
      (facet.hasMore || facet.totalOptions > 10 || search.length > 0 || appliedSearch.length > 0),
  );

  useEffect(() => {
    setSearch((prev) => (prev.trim() === activeSearch ? prev : activeSearch));
  }, [activeSearch]);

  const clearSearchIfNeeded = () => {
    if (search.trim().length > 0 || activeSearch.length > 0 || appliedSearch.length > 0) {
      setSearch('');
      onLoadFacetOptions?.({ field, search: null, offset: 0 });
    }
  };

  const closeAndRestoreFocus = () => {
    setOpen(false);
    clearSearchIfNeeded();
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeAndRestoreFocus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-label={`Filter by ${label}${count > 0 ? ` (${count} selected)` : ''}`}
        onClick={() => {
          setOpen((wasOpen) => {
            if (wasOpen) clearSearchIfNeeded();
            return !wasOpen;
          });
        }}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast',
          count > 0
            ? 'border-border-strong bg-accent text-accent-fg'
            : 'border-border-subtle bg-surface text-fg-primary hover:bg-hover',
        )}
      >
        <span>{label}</span>
        {count > 0 ? (
          <span className="rounded-full bg-canvas/20 px-1.5 font-mono text-[10px]">{count}</span>
        ) : null}
        {open ? (
          <ChevronUp className="h-3 w-3 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
        )}
      </button>

      {open ? (
        <div
          role="region"
          aria-label={`${label} filter options`}
          className="mt-1.5 w-60 max-w-[calc(100vw-3rem)] rounded-xl border border-border-strong bg-surface p-2 shadow-lg space-y-1.5 z-20 sm:absolute sm:left-0"
        >
          <div className="flex items-center justify-between px-1.5 pb-1 border-b border-border-subtle">
            <span className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
              {label}
              {facet.totalOptions > 0 ? ` (${facet.totalOptions})` : ''}
            </span>
            <button
              type="button"
              onClick={closeAndRestoreFocus}
              className="text-[11px] text-fg-secondary hover:text-fg-primary"
            >
              Done
            </button>
          </div>
          {showSearch ? (
            <input
              type="search"
              aria-label={`Search ${label} options`}
              value={search}
              placeholder={`Search ${label.toLowerCase()}…`}
              onChange={(e) => {
                const next = e.target.value;
                setSearch(next);
                onLoadFacetOptions?.({ field, search: next.trim() || null, offset: 0 });
              }}
              className="w-full rounded-lg border border-border-subtle bg-canvas px-2 py-1 text-xs text-fg-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          ) : null}
          {facet.options.length === 0 ? (
            <p className="px-2 py-2 text-2xs text-fg-muted">No options in this range</p>
          ) : (
            <div className="max-h-48 overflow-y-auto mbots-scroll space-y-0.5">
              {facet.options.map((opt) => {
                const enc = encodeNullable(opt.value);
                const checked = selectedSet.has(enc);
                return (
                  <label
                    key={enc}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs cursor-pointer',
                      checked ? 'bg-subtle text-fg-primary font-medium' : 'text-fg-secondary hover:bg-hover',
                    )}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggle(enc)}
                        className="h-3.5 w-3.5 shrink-0 rounded border-border-strong"
                      />
                      <span className="truncate">{opt.label}</span>
                    </span>
                    <span className="font-mono text-[10px] text-fg-muted shrink-0">
                      {opt.count}
                    </span>
                  </label>
                );
              })}
              {facet.hasMore && onLoadFacetOptions ? (
                <button
                  type="button"
                  disabled={loading || facetLoading || search.trim() !== appliedSearch}
                  onClick={() =>
                    onLoadFacetOptions({
                      field,
                      search: appliedSearch || null,
                      offset: facet.options.length,
                    })
                  }
                  className="w-full rounded-lg border border-border-subtle bg-canvas px-2 py-1 text-[11px] font-medium text-fg-primary hover:bg-hover disabled:opacity-50 disabled:pointer-events-none"
                >
                  Load more ({facet.options.length} of {facet.totalOptions})
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function UsageDashboardPanel({
  dashboard,
  trendDays,
  activeFacetSearch = null,
  appliedFacetSearch = null,
  activeFacetSearches,
  appliedFacetSearches,
  facetLoadingFields,
  facetLoading = false,
  loading,
  error,
  range,
  filters,
  activeDay,
  groupBy,
  metric,
  loadingMoreGroups,
  budgets,
  budgetsLoading,
  budgetsError,
  alerts,
  alertsError,
  budgetsSectionRef,
  onRangeChange,
  onFiltersChange,
  onClearFilters,
  onSelectDay,
  onGroupByChange,
  onMetricChange,
  onDrillDownGroup,
  onLoadMoreGroups,
  onLoadFacetOptions,
  onSaveBudget,
  onDeleteBudget,
  onAcknowledgeAlert,
  onFocusBudgets,
  onRetryDashboard,
  onRetryBudgets,
}: UsageDashboardPanelProps): ReactElement {
  const [filtersExpanded, setFiltersExpanded] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 900,
  );
  const [dismissingAlertId, setDismissingAlertId] = useState<string | null>(null);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; remove: () => void }> = [];
    const facets = dashboard?.facets;
    const findLabel = (list: UsageFacetList | undefined, val: string | null, fallback: string) =>
      list?.options.find((o) => o.value === val)?.label ?? fallback;

    for (const p of filters.providerIds) {
      chips.push({
        id: `prov:${p}`,
        label: `Provider: ${PROVIDER_LABELS[p] ?? p}`,
        remove: () =>
          onFiltersChange({
            ...filters,
            providerIds: filters.providerIds.filter((x) => x !== p),
          }),
      });
    }
    for (const a of filters.accountIds) {
      chips.push({
        id: `acct:${encodeNullable(a)}`,
        label: `Account: ${a === null ? 'Unknown account' : findLabel(facets?.accounts, a, a)}`,
        remove: () =>
          onFiltersChange({
            ...filters,
            accountIds: filters.accountIds.filter((x) => x !== a),
          }),
      });
    }
    for (const m of filters.modelIds) {
      chips.push({
        id: `model:${encodeNullable(m)}`,
        label: `Model: ${m === null ? 'Unknown model' : m}`,
        remove: () =>
          onFiltersChange({
            ...filters,
            modelIds: filters.modelIds.filter((x) => x !== m),
          }),
      });
    }
    for (const b of filters.minionIds) {
      chips.push({
        id: `bot:${encodeNullable(b)}`,
        label: `Bot: ${b === null ? 'Outside / no bot' : findLabel(facets?.bots, b, b)}`,
        remove: () =>
          onFiltersChange({
            ...filters,
            minionIds: filters.minionIds.filter((x) => x !== b),
          }),
      });
    }
    for (const c of filters.computerIds) {
      chips.push({
        id: `comp:${c}`,
        label: `Computer: ${findLabel(facets?.computers, c, c === 'local' ? 'This computer' : c)}`,
        remove: () =>
          onFiltersChange({
            ...filters,
            computerIds: filters.computerIds.filter((x) => x !== c),
          }),
      });
    }
    for (const s of filters.sources) {
      chips.push({
        id: `src:${s}`,
        label: `Source: ${s === 'mbots' ? 'M Bots' : 'Outside imported'}`,
        remove: () =>
          onFiltersChange({
            ...filters,
            sources: filters.sources.filter((x) => x !== s),
          }),
      });
    }
    return chips;
  }, [dashboard?.facets, filters, onFiltersChange]);

  const toggleNonNull = <T extends string>(list: T[], val: T): T[] =>
    list.includes(val) ? list.filter((x) => x !== val) : [...list, val];

  const toggleNullable = (list: Array<string | null>, encoded: string): Array<string | null> => {
    const val = decodeNullable(encoded);
    return list.includes(val) ? list.filter((x) => x !== val) : [...list, val];
  };

  const totals = dashboard?.totals;
  const bySource = dashboard?.bySource;
  const chartDays = trendDays.length > 0 ? trendDays : (dashboard?.days ?? []);
  const limits = dashboard?.limits ?? [];

  const handleDismiss = async (id: string) => {
    setDismissingAlertId(id);
    try {
      await onAcknowledgeAlert(id);
    } finally {
      setDismissingAlertId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact active budget warnings banner (single status region, zero duplicate announcements) */}
      {alerts.length > 0 ? (
        <section
          role="status"
          aria-live="polite"
          aria-label="Active budget warnings"
          className="rounded-xl border border-border-strong bg-surface p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg"
                aria-hidden="true"
              >
                <Bell className="h-3.5 w-3.5" />
              </span>
              <p className="text-xs font-semibold text-fg-primary">
                {alerts.length === 1
                  ? '1 budget warning reached (warn-only)'
                  : `${alerts.length} budget warnings reached (warn-only)`}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={onFocusBudgets}>
              Review budgets
            </Button>
          </div>

          <div className="space-y-2">
            {alerts.map((alert) => {
              const p = alert.progress;
              const partialCount = p.partialCount ?? 0;
              const incomplete = p.recordCount > 0 && (p.knownCount < p.recordCount || partialCount > 0);
              const coverage = incomplete
                ? partialCount > 0
                  ? ` · Known subtotal (${p.knownCount} measured, ${partialCount} partial of ${p.recordCount})`
                  : ` · Known subtotal (${p.knownCount} of ${p.recordCount} attempts)`
                : '';
              return (
                <div
                  key={alert.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-fg-primary">
                      {p.label}:{' '}
                      <span className="font-mono">
                        {formatBudgetUnits(p.metric, p.usedUnits)} /{' '}
                        {formatBudgetUnits(p.metric, p.limitUnits)}
                      </span>{' '}
                      ({p.warningPercent}% warning)
                    </p>
                    <p className="text-2xs text-fg-muted">
                      Resets {formatDateOnly(p.resetsAt)}
                      {coverage}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={dismissingAlertId === alert.id}
                    aria-label={`Dismiss warning for ${p.label}`}
                    onClick={() => void handleDismiss(alert.id)}
                  >
                    {dismissingAlertId === alert.id ? 'Dismissing…' : 'Dismiss'}
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Recoverable error / budget check notice */}
      {error || alertsError || dashboard?.budgetCheckError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-xs text-danger-ink"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error ?? alertsError ?? dashboard?.budgetCheckError}</span>
          </span>
          <Button variant="secondary" size="sm" onClick={onRetryDashboard}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* Range selector & window bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="group"
          aria-label="Date range"
          className="inline-flex rounded-full border border-border-subtle bg-surface p-0.5"
        >
          {(['24h', '7d', '30d', '90d'] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => onRangeChange(r)}
              className={cn(
                'rounded-full px-3 py-1 font-mono text-xs font-medium transition-colors duration-fast',
                range === r
                  ? 'bg-accent text-accent-fg'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-2xs text-fg-muted">
          {dashboard ? (
            <span>
              {dashboard.window.startLabel} – {dashboard.window.endLabel}
              {dashboard.window.hasPartialDay ? ' · includes partial day' : ''}
              {' · '}Updated {formatRelativeTime(dashboard.refreshedAt)}
            </span>
          ) : loading ? (
            <span>Loading usage data…</span>
          ) : null}
          {activeDay ? (
            <button
              type="button"
              aria-label={`Remove day: ${activeDay}`}
              onClick={() => onSelectDay(null)}
              className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2.5 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover"
            >
              <span>Day: {activeDay}</span>
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Combined 6-filter bar with compact disclosure at 760px */}
      <section aria-label="Dashboard filters" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            aria-expanded={filtersExpanded}
            onClick={() => setFiltersExpanded((e) => !e)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-secondary hover:text-fg-primary"
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              Filters{activeFilterChips.length > 0 ? ` (${activeFilterChips.length} active)` : ''}
            </span>
            {filtersExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {activeFilterChips.length > 0 || activeDay ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onClearFilters();
              }}
            >
              Clear all filters
            </Button>
          ) : null}
        </div>

        {filtersExpanded && dashboard ? (
          <div className="flex flex-wrap items-center gap-2">
            <FilterDropdown
              field="provider"
              label="Provider"
              facet={dashboard.facets.providers}
              selected={filters.providerIds}
              activeSearch={
                activeFacetSearches
                  ? (activeFacetSearches.provider ?? '')
                  : activeFacetSearch?.field === 'provider'
                    ? activeFacetSearch.search
                    : ''
              }
              appliedSearch={
                appliedFacetSearches
                  ? (appliedFacetSearches.provider ?? '')
                  : appliedFacetSearch?.field === 'provider'
                    ? appliedFacetSearch.search
                    : ''
              }
              loading={loading}
              facetLoading={facetLoadingFields ? Boolean(facetLoadingFields.provider) : facetLoading}
              onLoadFacetOptions={onLoadFacetOptions}
              onToggle={(val) =>
                onFiltersChange({
                  ...filters,
                  providerIds: toggleNonNull(filters.providerIds, val as CliProviderId),
                })
              }
            />
            <FilterDropdown
              field="account"
              label="Account"
              facet={dashboard.facets.accounts}
              selected={filters.accountIds.map(encodeNullable)}
              activeSearch={
                activeFacetSearches
                  ? (activeFacetSearches.account ?? '')
                  : activeFacetSearch?.field === 'account'
                    ? activeFacetSearch.search
                    : ''
              }
              appliedSearch={
                appliedFacetSearches
                  ? (appliedFacetSearches.account ?? '')
                  : appliedFacetSearch?.field === 'account'
                    ? appliedFacetSearch.search
                    : ''
              }
              loading={loading}
              facetLoading={facetLoadingFields ? Boolean(facetLoadingFields.account) : facetLoading}
              onLoadFacetOptions={onLoadFacetOptions}
              onToggle={(val) =>
                onFiltersChange({
                  ...filters,
                  accountIds: toggleNullable(filters.accountIds, val),
                })
              }
            />
            <FilterDropdown
              field="model"
              label="Model"
              facet={dashboard.facets.models}
              selected={filters.modelIds.map(encodeNullable)}
              activeSearch={
                activeFacetSearches
                  ? (activeFacetSearches.model ?? '')
                  : activeFacetSearch?.field === 'model'
                    ? activeFacetSearch.search
                    : ''
              }
              appliedSearch={
                appliedFacetSearches
                  ? (appliedFacetSearches.model ?? '')
                  : appliedFacetSearch?.field === 'model'
                    ? appliedFacetSearch.search
                    : ''
              }
              loading={loading}
              facetLoading={facetLoadingFields ? Boolean(facetLoadingFields.model) : facetLoading}
              onLoadFacetOptions={onLoadFacetOptions}
              onToggle={(val) =>
                onFiltersChange({
                  ...filters,
                  modelIds: toggleNullable(filters.modelIds, val),
                })
              }
            />
            <FilterDropdown
              field="bot"
              label="Bot"
              facet={dashboard.facets.bots}
              selected={filters.minionIds.map(encodeNullable)}
              activeSearch={
                activeFacetSearches
                  ? (activeFacetSearches.bot ?? '')
                  : activeFacetSearch?.field === 'bot'
                    ? activeFacetSearch.search
                    : ''
              }
              appliedSearch={
                appliedFacetSearches
                  ? (appliedFacetSearches.bot ?? '')
                  : appliedFacetSearch?.field === 'bot'
                    ? appliedFacetSearch.search
                    : ''
              }
              loading={loading}
              facetLoading={facetLoadingFields ? Boolean(facetLoadingFields.bot) : facetLoading}
              onLoadFacetOptions={onLoadFacetOptions}
              onToggle={(val) =>
                onFiltersChange({
                  ...filters,
                  minionIds: toggleNullable(filters.minionIds, val),
                })
              }
            />
            <FilterDropdown
              field="computer"
              label="Computer"
              facet={dashboard.facets.computers}
              selected={filters.computerIds}
              activeSearch={
                activeFacetSearches
                  ? (activeFacetSearches.computer ?? '')
                  : activeFacetSearch?.field === 'computer'
                    ? activeFacetSearch.search
                    : ''
              }
              appliedSearch={
                appliedFacetSearches
                  ? (appliedFacetSearches.computer ?? '')
                  : appliedFacetSearch?.field === 'computer'
                    ? appliedFacetSearch.search
                    : ''
              }
              loading={loading}
              facetLoading={facetLoadingFields ? Boolean(facetLoadingFields.computer) : facetLoading}
              onLoadFacetOptions={onLoadFacetOptions}
              onToggle={(val) =>
                onFiltersChange({
                  ...filters,
                  computerIds: toggleNonNull(filters.computerIds, val),
                })
              }
            />
            <FilterDropdown
              field="source"
              label="Source"
              facet={dashboard.facets.sources}
              selected={filters.sources}
              activeSearch={
                activeFacetSearches
                  ? (activeFacetSearches.source ?? '')
                  : activeFacetSearch?.field === 'source'
                    ? activeFacetSearch.search
                    : ''
              }
              appliedSearch={
                appliedFacetSearches
                  ? (appliedFacetSearches.source ?? '')
                  : appliedFacetSearch?.field === 'source'
                    ? appliedFacetSearch.search
                    : ''
              }
              loading={loading}
              facetLoading={facetLoadingFields ? Boolean(facetLoadingFields.source) : facetLoading}
              onLoadFacetOptions={onLoadFacetOptions}
              onToggle={(val) =>
                onFiltersChange({
                  ...filters,
                  sources: toggleNonNull(filters.sources, val as UsageSource),
                })
              }
            />
          </div>
        ) : null}

        {activeFilterChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
            {activeFilterChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                aria-label={`Remove ${chip.label}`}
                onClick={chip.remove}
                className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2.5 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover"
              >
                <span className="truncate max-w-[200px]">{chip.label}</span>
                <X className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {/* 4 Reconciled KPI Summary Cards (never flash 0 during initial load) */}
      <section aria-label="Usage totals" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
            Attempts &amp; sessions
          </p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-fg-primary font-mono">
            {totals ? totals.attempts : '—'}
          </p>
          <p className="mt-1 text-2xs text-fg-secondary">
            {totals
              ? `${totals.sessions} ${totals.sessions === 1 ? 'session' : 'sessions'}${totals.inferredSessions > 0 ? ` (${totals.inferredSessions} inferred)` : ''} · ${totals.retryCount} ${totals.retryCount === 1 ? 'retry' : 'retries'} · ${totals.failoverCount} ${totals.failoverCount === 1 ? 'fallback' : 'fallbacks'}`
              : 'Loading…'}
          </p>
          {totals && bySource ? (
            <p className="mt-0.5 text-[11px] text-fg-muted">
              M Bots {bySource.mbots.attempts} · Imported {bySource.imported.attempts}
              {bySource.imported.sessions > 0
                ? ` (${bySource.imported.sessions} ${bySource.imported.sessions === 1 ? 'session' : 'sessions'})`
                : ''}
              {dashboard && dashboard.excludedOverlapCount > 0
                ? ` · ${dashboard.excludedOverlapCount} overlap excluded`
                : ''}
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
            Measured tokens
          </p>
          <p className="mt-1.5 text-lg font-semibold tracking-tight text-fg-primary font-mono">
            {totals
              ? totals.attempts === 0
                ? '0'
                : totals.totalTokens.knownCount > 0
                  ? formatTokensCount(totals.totalTokens.value)
                  : 'Unknown'
              : '—'}
          </p>
          {totals ? (
            <>
              <p className="mt-1 text-2xs text-fg-secondary">
                In {totals.uncachedInputTokens.knownCount > 0 ? formatTokensCount(totals.uncachedInputTokens.value) : totals.attempts === 0 ? '0' : 'Unknown'} · Cache{' '}
                {totals.cacheReadTokens.knownCount > 0 ? formatTokensCount(totals.cacheReadTokens.value) : totals.attempts === 0 ? '0' : 'Unknown'}
                {(totals.cacheWriteTokens.value ?? 0) > 0
                  ? ` · Write ${formatTokensCount(totals.cacheWriteTokens.value)}`
                  : ''}{' '}
                · Out {totals.outputTokens.knownCount > 0 ? formatTokensCount(totals.outputTokens.value) : totals.attempts === 0 ? '0' : 'Unknown'}
              </p>
              <p className="mt-0.5 text-[11px] text-fg-muted">
                {totals.measuredCount} measured
                {totals.partialCount > 0 ? ` · ${totals.partialCount} partial` : ''} ·{' '}
                {totals.unknownCount} unknown
              </p>
            </>
          ) : null}
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
            Estimated cost
          </p>
          <p className="mt-1.5 text-lg font-semibold tracking-tight text-fg-primary font-mono">
            {totals ? formatMicrosUsd(totals.estimatedCostMicros.value) : '—'}
          </p>
          {totals ? (
            <>
              <p className="mt-1 text-2xs text-fg-secondary">
                {totals.attempts === 0
                  ? 'No attempts in range'
                  : `Prices estimated for ${totals.estimatedCostMicros.knownCount} of ${totals.attempts} ${totals.attempts === 1 ? 'attempt' : 'attempts'}`}
              </p>
              <p className="mt-0.5 text-[11px] text-fg-muted">
                Est. cache saved:{' '}
                {totals.estimatedCacheSavingsMicros.knownCount > 0
                  ? formatMicrosUsd(totals.estimatedCacheSavingsMicros.value)
                  : '—'}
              </p>
            </>
          ) : null}
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
            Reported charges
          </p>
          <p className="mt-1.5 text-lg font-semibold tracking-tight text-fg-primary font-mono">
            {totals ? formatMicrosUsd(totals.reportedCostMicros.value) : '—'}
          </p>
          {totals ? (
            <>
              <p className="mt-1 text-2xs text-fg-secondary">
                {totals.attempts === 0
                  ? 'No attempts in range'
                  : `Charges reported for ${totals.reportedCostMicros.knownCount} of ${totals.attempts} ${totals.attempts === 1 ? 'attempt' : 'attempts'}`}
              </p>
              <p className="mt-0.5 text-[11px] text-fg-muted">
                Kept separate from estimated prices
              </p>
            </>
          ) : null}
        </div>
      </section>

      {/* Lazy Daily Trend Chart */}
      {chartDays.length > 0 ? (
        <Suspense
          fallback={
            <div className="rounded-xl border border-border-subtle bg-surface p-6 text-xs text-fg-muted">
              Loading trend chart…
            </div>
          }
        >
          <UsageTrendChart
            days={chartDays}
            metric={metric}
            activeDay={activeDay}
            onMetricChange={onMetricChange}
            onSelectDay={onSelectDay}
          />
        </Suspense>
      ) : null}

      {/* Breakdowns: Model / Day / Bot / Account */}
      <section aria-label="Usage breakdown" className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-fg-primary">Breakdown</h2>
            <p className="text-2xs text-fg-muted">
              Select any row to narrow the dashboard and jump to its matching records.
            </p>
          </div>
          <div
            role="tablist"
            aria-label="Breakdown dimension"
            className="inline-flex rounded-full border border-border-subtle bg-canvas p-0.5"
          >
            {(
              [
                { id: 'model', label: 'Model' },
                { id: 'day', label: 'Day' },
                { id: 'bot', label: 'Bot' },
                { id: 'account', label: 'Account' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={groupBy === tab.id}
                onClick={() => onGroupByChange(tab.id)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium transition-colors duration-fast',
                  groupBy === tab.id
                    ? 'bg-accent text-accent-fg'
                    : 'text-fg-secondary hover:text-fg-primary',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {!dashboard || dashboard.groups.length === 0 ? (
          <p className="py-4 text-center text-xs text-fg-muted">
            {totals && totals.attempts === 0
              ? 'No matching activity for this filter and date range.'
              : 'Loading breakdown…'}
          </p>
        ) : (
          <div className="space-y-1.5">
            {dashboard.groups.map((row) => (
              <button
                key={row.key}
                type="button"
                onClick={() => onDrillDownGroup(row)}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-left hover:bg-hover transition-colors duration-fast flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-fg-primary truncate">
                      {row.label}
                    </span>
                    {row.secondaryLabel ? (
                      <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] text-fg-secondary">
                        {row.secondaryLabel}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-fg-muted">
                    {row.totals.attempts} {row.totals.attempts === 1 ? 'attempt' : 'attempts'} ·{' '}
                    {row.totals.sessions} {row.totals.sessions === 1 ? 'session' : 'sessions'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-fg-secondary">
                  <span>
                    {row.totals.totalTokens.knownCount > 0
                      ? `${formatTokensCount(row.totals.totalTokens.value)} tok`
                      : 'Tokens unknown'}
                  </span>
                  {row.totals.estimatedCostMicros.knownCount > 0 ? (
                    <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 text-fg-primary">
                      Est. {formatMicrosUsd(row.totals.estimatedCostMicros.value)}
                    </span>
                  ) : null}
                  {row.totals.reportedCostMicros.knownCount > 0 ? (
                    <span className="rounded border border-border-strong bg-subtle px-1.5 py-0.5 text-fg-primary">
                      Rep. {formatMicrosUsd(row.totals.reportedCostMicros.value)}
                    </span>
                  ) : null}
                </div>
              </button>
            ))}

            {dashboard.groups.length < dashboard.groupCount ? (
              <div className="pt-1 text-center">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={loading || loadingMoreGroups}
                  onClick={onLoadMoreGroups}
                >
                  {loadingMoreGroups
                    ? 'Loading more…'
                    : `Show more (${dashboard.groups.length} of ${dashboard.groupCount})`}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Shared Subscription Limits */}
      <section aria-label="Subscription limits" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-fg-primary">Subscription limits</h2>
            <p className="text-xs text-fg-muted">
              Latest reported allowance per recognised subscription, independent of chart dates and bot filters.
            </p>
          </div>
        </div>

        {limits.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-surface px-4 py-3 text-xs text-fg-muted">
            No matching accounts for the selected provider, account, or computer filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {limits.map((lim: CollapsedQuotaLimit) => {
              const resetText = formatResetTime(lim.resetsAt);
              const checkedText =
                lim.capturedAt && lim.capturedAt > 0 ? formatRelativeTime(lim.capturedAt) : null;
              const isMultiComputer =
                lim.sharedVerified && new Set(lim.members.map((m) => m.computerId)).size > 1;
              return (
                <article
                  key={lim.id}
                  className="rounded-xl border border-border-subtle bg-surface p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <Gauge className="h-3.5 w-3.5 shrink-0 text-fg-primary" aria-hidden="true" />
                      <h3 className="text-xs font-semibold text-fg-primary truncate">
                        {PROVIDER_LABELS[lim.providerId] ?? lim.providerId}
                        {lim.planLabel ? ` · ${lim.planLabel}` : ''}
                      </h3>
                      <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-fg-secondary">
                        {lim.windowLabel}
                      </span>
                    </div>

                    {lim.status === 'available' && lim.remainingPercent !== null ? (
                      <span className="font-mono text-xs font-semibold text-fg-primary">
                        {Math.round(lim.remainingPercent)}% remaining
                      </span>
                    ) : (
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[10px] font-medium',
                          lim.status === 'error'
                            ? 'border-danger-border bg-danger-subtle text-danger-ink'
                            : 'border-border-subtle bg-canvas text-fg-muted',
                        )}
                      >
                        {lim.status === 'expired'
                          ? 'Expired'
                          : lim.status === 'error'
                            ? 'Check failed'
                            : 'Unknown'}
                      </span>
                    )}
                  </div>

                  {lim.status === 'available' && lim.usedPercent !== null ? (
                    <div className="space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                        <div
                          className="h-full rounded-full bg-fg-primary"
                          style={{ width: `${Math.min(100, Math.max(0, lim.usedPercent))}%` }}
                        />
                      </div>
                      <p className="font-mono text-[11px] text-fg-secondary">
                        {Math.round(lim.usedPercent)}% used
                        {resetText ? ` · resets ${resetText}` : ''}
                        {checkedText ? ` · checked ${checkedText}` : ' · observation time unavailable'}
                      </p>
                      {lim.note ? (
                        <p className="text-[11px] text-fg-muted">{plainText(lim.note)}</p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-[11px] text-fg-muted">
                      {plainText(lim.note ?? 'Remaining allowance is unknown.')}
                      {checkedText ? ` · checked ${checkedText}` : ''}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-secondary">
                    {isMultiComputer ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-canvas px-2 py-0.5 text-[10px] font-medium text-fg-primary">
                        <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Shared subscription across {lim.members.length} accounts</span>
                      </span>
                    ) : !lim.sharedVerified ? (
                      <span className="rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-[10px] text-fg-muted">
                        Shared account unverified
                      </span>
                    ) : null}
                    {lim.members.map((m) => (
                      <span
                        key={`${m.computerId}:${m.accountId}`}
                        className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-[10px] text-fg-secondary"
                      >
                        <Laptop className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                        <span>
                          {m.accountName} ({m.computerLabel})
                        </span>
                      </span>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Lazy Budgets & Warnings panel */}
      <Suspense
        fallback={
          <div className="rounded-xl border border-border-subtle bg-surface p-5 text-xs text-fg-muted">
            Loading budgets…
          </div>
        }
      >
        <UsageBudgetsPanel
          budgets={budgets}
          loading={budgetsLoading}
          error={budgetsError}
          accounts={dashboard?.historyAccess ?? []}
          sectionRef={budgetsSectionRef}
          onSaveBudget={onSaveBudget}
          onDeleteBudget={onDeleteBudget}
          onRetry={onRetryBudgets}
        />
      </Suspense>
    </div>
  );
}
