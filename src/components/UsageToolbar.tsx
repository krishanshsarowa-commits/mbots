import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Filter,
  RefreshCw,
  X,
} from 'lucide-react';
import type { CliProviderId } from '../lib/api';
import { formatRelativeTime } from '../lib/starterPrompts';
import type {
  DashboardFilters,
  FacetPageRequest,
  UsageDashboard,
  UsageFacetList,
  UsageRange,
  UsageSource,
} from '../lib/usageApi';
import { PROVIDER_LABELS } from '../stores/providersStore';
import type { UsageTab } from '../stores/usageStore';
import { Button, DotText, IconButton, cn } from '../ui';

const NULL_SENTINEL = '__mbots_null__';

function encodeNullable(val: string | null): string {
  return val === null ? NULL_SENTINEL : val;
}

function decodeNullable(val: string): string | null {
  return val === NULL_SENTINEL ? null : val;
}

const RANGE_OPTIONS: ReadonlyArray<{ id: UsageRange; label: string }> = [
  { id: '24h', label: 'Past 24h' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
];

const TAB_OPTIONS: ReadonlyArray<{ id: UsageTab; label: string }> = [
  { id: 'cost', label: 'Cost' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'limits', label: 'Limits' },
];

interface FacetDropdownProps {
  field: FacetPageRequest['field'];
  label: string;
  triggerText: string;
  facet: UsageFacetList;
  selected: string[];
  activeSearch?: string;
  appliedSearch?: string;
  loading?: boolean;
  facetLoading?: boolean;
  onToggle: (encodedVal: string) => void;
  onLoadFacetOptions?: (req: FacetPageRequest) => void;
}

function FacetDropdown({
  field,
  label,
  triggerText,
  facet,
  selected,
  activeSearch = '',
  appliedSearch = '',
  loading = false,
  facetLoading = false,
  onToggle,
  onLoadFacetOptions,
}: FacetDropdownProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(activeSearch);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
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

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const closeAndRestoreFocus = () => {
    setOpen(false);
    clearSearchIfNeeded();
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  return (
    <div
      ref={rootRef}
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
          'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-fast whitespace-nowrap',
          count > 0
            ? 'border-border-strong bg-accent text-accent-fg'
            : 'border-border-subtle bg-surface text-fg-primary hover:bg-hover',
        )}
      >
        <span className="font-mono text-xs">{triggerText}</span>
        {open ? (
          <ChevronUp className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
        )}
      </button>

      {open ? (
        <div
          role="region"
          aria-label={`${label} filter options`}
          className="mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-border-strong bg-surface p-2 shadow-lg space-y-1.5 z-30 sm:absolute sm:left-0"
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
                      checked
                        ? 'bg-subtle text-fg-primary font-medium'
                        : 'text-fg-secondary hover:bg-hover',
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

export interface UsageToolbarProps {
  activeTab: UsageTab;
  range: UsageRange;
  filters: DashboardFilters;
  activeDay: string | null;
  dashboard: UsageDashboard | null;
  loading: boolean;
  activeFacetSearch?: { field: FacetPageRequest['field']; search: string } | null;
  appliedFacetSearch?: { field: FacetPageRequest['field']; search: string } | null;
  activeFacetSearches?: Partial<Record<FacetPageRequest['field'], string>>;
  appliedFacetSearches?: Partial<Record<FacetPageRequest['field'], string>>;
  facetLoadingFields?: Partial<Record<FacetPageRequest['field'], boolean>>;
  facetLoading?: boolean;
  onTabChange: (tab: UsageTab) => void;
  onRangeChange: (range: UsageRange) => void;
  onFiltersChange: (filters: DashboardFilters) => void;
  onClearFilters: () => void;
  onSelectDay: (dayKey: string | null) => void;
  onLoadFacetOptions?: (req: FacetPageRequest) => void;
  onRefresh: () => void;
  onOpenProviders?: () => void;
  onClose?: () => void;
}

const EMPTY_FACET: UsageFacetList = { options: [], hasMore: false, totalOptions: 0 };

export function UsageToolbar({
  activeTab,
  range,
  filters,
  activeDay,
  dashboard,
  loading,
  activeFacetSearch = null,
  appliedFacetSearch = null,
  activeFacetSearches,
  appliedFacetSearches,
  facetLoadingFields,
  facetLoading = false,
  onTabChange,
  onRangeChange,
  onFiltersChange,
  onClearFilters,
  onSelectDay,
  onLoadFacetOptions,
  onRefresh,
  onOpenProviders,
  onClose,
}: UsageToolbarProps): ReactElement {
  const [moreOpen, setMoreOpen] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isLimits = activeTab === 'limits';

  const facets = dashboard?.facets;

  const getActiveSearch = (field: FacetPageRequest['field']): string =>
    activeFacetSearches
      ? (activeFacetSearches[field] ?? '')
      : activeFacetSearch?.field === field
        ? activeFacetSearch.search
        : '';

  const getAppliedSearch = (field: FacetPageRequest['field']): string =>
    appliedFacetSearches
      ? (appliedFacetSearches[field] ?? '')
      : appliedFacetSearch?.field === field
        ? appliedFacetSearch.search
        : '';

  const isFieldLoading = (field: FacetPageRequest['field']): boolean =>
    facetLoadingFields ? Boolean(facetLoadingFields[field]) : facetLoading;

  const toggleNonNull = <T extends string>(list: T[], val: T): T[] =>
    list.includes(val) ? list.filter((x) => x !== val) : [...list, val];

  const toggleNullable = (list: Array<string | null>, encoded: string): Array<string | null> => {
    const val = decodeNullable(encoded);
    return list.includes(val) ? list.filter((x) => x !== val) : [...list, val];
  };

  const moreActiveCount = isLimits
    ? filters.accountIds.length
    : filters.accountIds.length +
      filters.modelIds.length +
      filters.minionIds.length +
      filters.sources.length;

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; remove: () => void }> = [];
    const findLabel = (list: UsageFacetList | undefined, val: string | null, fallback: string) =>
      list?.options.find((o) => o.value === val)?.label ?? fallback;

    for (const c of filters.computerIds) {
      chips.push({
        id: `comp:${c}`,
        label: `Environment: ${findLabel(facets?.computers, c, c === 'local' ? 'This computer' : c)}`,
        remove: () =>
          onFiltersChange({
            ...filters,
            computerIds: filters.computerIds.filter((x) => x !== c),
          }),
      });
    }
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
    if (!isLimits) {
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
    }
    return chips;
  }, [facets, filters, isLimits, onFiltersChange]);

  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const idx = TAB_OPTIONS.findIndex((t) => t.id === activeTab);
    if (idx < 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_OPTIONS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_OPTIONS.length) % TAB_OPTIONS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_OPTIONS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const target = TAB_OPTIONS[nextIdx]!;
      onTabChange(target.id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  const envLabel =
    filters.computerIds.length === 0
      ? 'All environments'
      : filters.computerIds.length === 1
        ? facets?.computers.options.find((o) => o.value === filters.computerIds[0])?.label ??
          (filters.computerIds[0] === 'local' ? 'This computer' : filters.computerIds[0]!)
        : `${filters.computerIds.length} environments`;

  const providerCount = facets?.providers.totalOptions ?? 4;
  const provLabel =
    filters.providerIds.length === 0
      ? providerCount > 0
        ? `${providerCount} ${providerCount === 1 ? 'provider' : 'providers'}`
        : 'Providers'
      : filters.providerIds.length === 1
        ? PROVIDER_LABELS[filters.providerIds[0]!] ?? filters.providerIds[0]!
        : `${filters.providerIds.length} providers`;

  return (
    <header className="shrink-0 border-b border-border-subtle bg-surface/95 px-4 min-[900px]:px-6 py-3 space-y-2.5">
      {/* Row 1: USAGE title, primary filters, date range (Cost/Tokens), 3-tab switcher, actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h1 className="pr-2 mr-1 border-r border-border-subtle text-fg-primary leading-none">
            <DotText text="USAGE" label="Usage" height={17} />
          </h1>

          <FacetDropdown
            field="computer"
            label="All environments"
            triggerText={envLabel}
            facet={facets?.computers ?? EMPTY_FACET}
            selected={filters.computerIds}
            activeSearch={getActiveSearch('computer')}
            appliedSearch={getAppliedSearch('computer')}
            loading={loading}
            facetLoading={isFieldLoading('computer')}
            onLoadFacetOptions={onLoadFacetOptions}
            onToggle={(val) =>
              onFiltersChange({
                ...filters,
                computerIds: toggleNonNull(filters.computerIds, val),
              })
            }
          />

          <FacetDropdown
            field="provider"
            label="Providers"
            triggerText={provLabel}
            facet={facets?.providers ?? EMPTY_FACET}
            selected={filters.providerIds}
            activeSearch={getActiveSearch('provider')}
            appliedSearch={getAppliedSearch('provider')}
            loading={loading}
            facetLoading={isFieldLoading('provider')}
            onLoadFacetOptions={onLoadFacetOptions}
            onToggle={(val) =>
              onFiltersChange({
                ...filters,
                providerIds: toggleNonNull(filters.providerIds, val as CliProviderId),
              })
            }
          />

          <button
            type="button"
            aria-expanded={moreOpen}
            aria-label={isLimits ? 'Account filter' : 'More filters'}
            onClick={() => setMoreOpen((v) => !v)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-fast whitespace-nowrap',
              moreActiveCount > 0 || moreOpen
                ? 'border-border-strong bg-subtle text-fg-primary'
                : 'border-border-subtle bg-surface text-fg-secondary hover:bg-hover hover:text-fg-primary',
            )}
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isLimits ? 'Account' : 'More filters'}</span>
            {moreActiveCount > 0 ? (
              <span className="rounded-full bg-accent px-1.5 py-0.2 font-mono text-[10px] text-accent-fg">
                {moreActiveCount}
              </span>
            ) : null}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isLimits ? (
            <div
              role="group"
              aria-label="Date range"
              className="inline-flex flex-wrap items-center rounded-lg border border-border-subtle bg-canvas p-0.5"
            >
              {RANGE_OPTIONS.map((opt) => {
                const active = range === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onRangeChange(opt.id)}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-fast whitespace-nowrap',
                      active
                        ? 'bg-accent text-accent-fg shadow-xs'
                        : 'text-fg-secondary hover:text-fg-primary',
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div
            role="tablist"
            aria-label="Usage sections"
            onKeyDown={handleTabKeyDown}
            className="inline-flex items-center rounded-lg border border-border-subtle bg-canvas p-0.5"
          >
            {TAB_OPTIONS.map((tab, idx) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`usage-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  tabIndex={selected ? 0 : -1}
                  aria-selected={selected}
                  aria-controls={`usage-panel-${tab.id}`}
                  onClick={() => onTabChange(tab.id)}
                  className={cn(
                    'rounded-md px-3 py-1 font-mono text-xs font-medium transition-colors duration-fast whitespace-nowrap',
                    selected
                      ? 'bg-accent text-accent-fg shadow-xs'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            {onOpenProviders ? (
              <Button variant="secondary" size="sm" onClick={onOpenProviders}>
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden min-[1040px]:inline">AI Providers</span>
                <span className="sr-only min-[1040px]:hidden">AI Providers</span>
              </Button>
            ) : null}

            <IconButton
              aria-label="Refresh usage"
              size="sm"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', loading && 'motion-safe:animate-spin')}
                aria-hidden="true"
              />
            </IconButton>

            {onClose ? (
              <IconButton aria-label="Close Usage" size="sm" onClick={onClose}>
                <X className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            ) : null}
          </div>
        </div>
      </div>

      {/* Expandable secondary filters row (Account, Model, Bot, Source — scoped to applicable fields on Limits) */}
      {moreOpen ? (
        <div
          role="region"
          aria-label="Additional usage filters"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-canvas/80 px-3 py-2"
        >
          <FacetDropdown
            field="account"
            label="Account"
            triggerText={
              filters.accountIds.length > 0
                ? `Account (${filters.accountIds.length})`
                : 'Account'
            }
            facet={facets?.accounts ?? EMPTY_FACET}
            selected={filters.accountIds.map(encodeNullable)}
            activeSearch={getActiveSearch('account')}
            appliedSearch={getAppliedSearch('account')}
            loading={loading}
            facetLoading={isFieldLoading('account')}
            onLoadFacetOptions={onLoadFacetOptions}
            onToggle={(val) =>
              onFiltersChange({
                ...filters,
                accountIds: toggleNullable(filters.accountIds, val),
              })
            }
          />
          {!isLimits ? (
            <>
              <FacetDropdown
                field="model"
                label="Model"
                triggerText={
                  filters.modelIds.length > 0 ? `Model (${filters.modelIds.length})` : 'Model'
                }
                facet={facets?.models ?? EMPTY_FACET}
                selected={filters.modelIds.map(encodeNullable)}
                activeSearch={getActiveSearch('model')}
                appliedSearch={getAppliedSearch('model')}
                loading={loading}
                facetLoading={isFieldLoading('model')}
                onLoadFacetOptions={onLoadFacetOptions}
                onToggle={(val) =>
                  onFiltersChange({
                    ...filters,
                    modelIds: toggleNullable(filters.modelIds, val),
                  })
                }
              />
              <FacetDropdown
                field="bot"
                label="Bot"
                triggerText={
                  filters.minionIds.length > 0 ? `Bot (${filters.minionIds.length})` : 'Bot'
                }
                facet={facets?.bots ?? EMPTY_FACET}
                selected={filters.minionIds.map(encodeNullable)}
                activeSearch={getActiveSearch('bot')}
                appliedSearch={getAppliedSearch('bot')}
                loading={loading}
                facetLoading={isFieldLoading('bot')}
                onLoadFacetOptions={onLoadFacetOptions}
                onToggle={(val) =>
                  onFiltersChange({
                    ...filters,
                    minionIds: toggleNullable(filters.minionIds, val),
                  })
                }
              />
              <FacetDropdown
                field="source"
                label="Source"
                triggerText={
                  filters.sources.length > 0 ? `Source (${filters.sources.length})` : 'Source'
                }
                facet={facets?.sources ?? EMPTY_FACET}
                selected={filters.sources}
                activeSearch={getActiveSearch('source')}
                appliedSearch={getAppliedSearch('source')}
                loading={loading}
                facetLoading={isFieldLoading('source')}
                onLoadFacetOptions={onLoadFacetOptions}
                onToggle={(val) =>
                  onFiltersChange({
                    ...filters,
                    sources: toggleNonNull(filters.sources, val as UsageSource),
                  })
                }
              />
            </>
          ) : (
            <span className="text-2xs text-fg-muted">
              Subscription limits filter by environment, provider, and account.
            </span>
          )}
        </div>
      ) : null}

      {/* Metadata strip + active filter chips */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-fg-muted">
        <div className="flex flex-wrap items-center gap-1.5">
          {isLimits ? (
            <span>
              Subscription limits reflect each provider’s latest allowance window; spend budgets
              follow their own daily or monthly calendar period.
            </span>
          ) : dashboard ? (
            <span className="font-mono">
              {dashboard.window.startLabel} – {dashboard.window.endLabel}
              {dashboard.window.hasPartialDay ? ' · includes partial day' : ''}
              {' · '}Updated {formatRelativeTime(dashboard.refreshedAt)}
            </span>
          ) : loading ? (
            <span>Loading usage data…</span>
          ) : null}
        </div>

        {activeFilterChips.length > 0 || (!isLimits && activeDay) ? (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
            {!isLimits && activeDay ? (
              <button
                type="button"
                aria-label={`Remove day: ${activeDay}`}
                onClick={() => onSelectDay(null)}
                className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-canvas px-2.5 py-0.5 text-[11px] font-mono font-medium text-fg-primary hover:bg-hover"
              >
                <span>Day: {activeDay}</span>
                <X className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
            ) : null}
            {activeFilterChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                aria-label={`Remove ${chip.label}`}
                onClick={chip.remove}
                className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover"
              >
                <span className="truncate max-w-[200px]">{chip.label}</span>
                <X className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
            ))}
            <Button variant="ghost" size="sm" onClick={onClearFilters}>
              Clear all filters
            </Button>
          </div>
        ) : null}
      </div>
    </header>
  );
}
