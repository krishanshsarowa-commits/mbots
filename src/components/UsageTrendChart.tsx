import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import type { CliProviderId } from '../lib/api';
import {
  formatMicrosUsd,
  formatTokensCount,
  type UsageDayPoint,
  type UsageProviderSeries,
} from '../lib/usageApi';
import { getProviderStrokeStyle } from '../lib/usageSeriesStyles';
import { PROVIDER_LABELS } from '../stores/providersStore';
import type { UsageCostBasis } from '../stores/usageStore';
import { cn } from '../ui';

function ProviderLineSwatch({ providerId }: { providerId: CliProviderId }): ReactElement {
  const style = getProviderStrokeStyle(providerId);
  return (
    <svg
      width="18"
      height="8"
      viewBox="0 0 18 8"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <line
        x1="0"
        y1="4"
        x2="18"
        y2="4"
        stroke={style.stroke}
        strokeWidth={style.strokeWidth}
        strokeDasharray={style.dashArray}
        strokeLinecap="round"
      />
    </svg>
  );
}

export interface UsageTrendChartProps {
  days: UsageDayPoint[];
  providerSeries: UsageProviderSeries[];
  mode: 'tokens' | 'cost';
  costBasis: UsageCostBasis;
  showAttempts: boolean;
  activeDay: string | null;
  onToggleAttempts: (show: boolean) => void;
  onSelectDay: (dayKey: string | null) => void;
}

const CHART_HEIGHT = 186;
const CHART_TOP = 16;
const CHART_BOTTOM = 26;
const PLOT_HEIGHT = CHART_HEIGHT - CHART_TOP - CHART_BOTTOM;

function formatCompactAxis(kind: 'tokens' | 'cost' | 'attempts', val: number): string {
  if (val <= 0) return kind === 'cost' ? '$0' : '0';
  if (kind === 'cost') {
    const usd = val / 1_000_000;
    if (usd >= 100) return `$${Math.round(usd)}`;
    if (usd >= 1) return `$${usd.toFixed(usd % 1 === 0 ? 0 : 2)}`;
    return `$${usd.toFixed(3)}`;
  }
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}B`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(val >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(val));
}

function pointValueForDay(
  d: UsageDayPoint,
  kind: 'tokens' | 'cost' | 'attempts',
  costBasis: UsageCostBasis,
): number | null {
  if (kind === 'attempts') {
    return d.totals.attempts;
  }
  if (kind === 'tokens') {
    return d.totals.totalTokens.knownCount > 0 ? d.totals.totalTokens.value : null;
  }
  const metric =
    costBasis === 'estimated' ? d.totals.estimatedCostMicros : d.totals.reportedCostMicros;
  return metric.knownCount > 0 ? metric.value : null;
}

export function UsageTrendChart({
  days,
  providerSeries,
  mode,
  costBasis,
  showAttempts,
  activeDay,
  onToggleAttempts,
  onSelectDay,
}: UsageTrendChartProps): ReactElement {
  const uid = useId();
  const partialHatchId = `mbots-partial-${uid.replace(/:/g, '')}`;
  const titleId = `mbots-chart-title-${uid.replace(/:/g, '')}`;
  const descId = `mbots-chart-desc-${uid.replace(/:/g, '')}`;

  const [focusedIdx, setFocusedIdx] = useState<number>(() => Math.max(0, days.length - 1));
  const activeKind: 'tokens' | 'cost' | 'attempts' = showAttempts ? 'attempts' : mode;

  useEffect(() => {
    if (activeDay) {
      const idx = days.findIndex((d) => d.dayKey === activeDay);
      if (idx >= 0) {
        setFocusedIdx(idx);
        return;
      }
    }
    setFocusedIdx((prev) => {
      if (days.length === 0) return 0;
      if (prev >= days.length) return days.length - 1;
      return prev;
    });
  }, [days, activeDay]);

  const safeIdx = days.length > 0 ? Math.min(Math.max(0, focusedIdx), days.length - 1) : -1;
  const focusedDay = safeIdx >= 0 ? days[safeIdx] : null;

  const alignedSeries = useMemo(
    () => providerSeries.filter((s) => s.days.length === days.length),
    [providerSeries, days.length],
  );

  const maxValue = useMemo(() => {
    let max = 0;
    if (alignedSeries.length > 0) {
      for (const s of alignedSeries) {
        for (const d of s.days) {
          const val = pointValueForDay(d, activeKind, costBasis);
          if (val !== null && val > max) max = val;
        }
      }
    } else {
      for (const d of days) {
        const val = pointValueForDay(d, activeKind, costBasis);
        if (val !== null && val > max) max = val;
      }
    }
    return max;
  }, [alignedSeries, days, activeKind, costBasis]);

  const hasAnyData = useMemo(() => days.some((d) => d.totals.attempts > 0), [days]);

  const handleSelectorKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (days.length === 0) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusedIdx((i) => Math.min(days.length - 1, i + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setFocusedIdx(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setFocusedIdx(days.length - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (focusedDay) {
          onSelectDay(activeDay === focusedDay.dayKey ? null : focusedDay.dayKey);
        }
      } else if (e.key === 'Escape') {
        if (activeDay) {
          e.preventDefault();
          e.stopPropagation();
          onSelectDay(null);
        }
      }
    },
    [days.length, focusedDay, activeDay, onSelectDay],
  );

  const plotLeft = 48;
  const plotWidth = 640;
  const totalWidth = plotLeft + plotWidth + 14;
  const slotWidth = days.length > 0 ? plotWidth / days.length : plotWidth;
  const xForIndex = (idx: number): number =>
    days.length <= 1 ? plotLeft + plotWidth / 2 : plotLeft + idx * slotWidth + slotWidth / 2;
  const yForValue = (val: number): number => {
    if (maxValue <= 0 || val <= 0) return CHART_TOP + PLOT_HEIGHT;
    const ratio = Math.min(1, val / maxValue);
    return CHART_TOP + PLOT_HEIGHT - Math.max(1.5, ratio * PLOT_HEIGHT);
  };
  const labelStride = days.length <= 8 ? 1 : days.length <= 31 ? 5 : 14;

  const heading = showAttempts
    ? 'Daily recorded attempts'
    : mode === 'tokens'
      ? 'Daily processed tokens'
      : costBasis === 'estimated'
        ? 'Daily estimated spend'
        : 'Daily reported charges';

  const subtitle = showAttempts
    ? 'Attempts per local calendar day, including retries and backup failovers.'
    : mode === 'tokens'
      ? 'Known processed tokens per provider and local day. Unknown days break the line.'
      : costBasis === 'estimated'
        ? 'Estimated USD per provider. Provider-reported charges remain separate in the table below.'
        : 'Provider-reported USD per provider. Estimated prices remain separate in the table below.';

  return (
    <figure
      aria-label="Daily usage trend"
      className="rounded-xl border border-border-subtle bg-surface p-4 flex flex-col justify-between gap-3 h-full"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <figcaption className="font-mono text-sm font-semibold text-fg-primary">
            {heading}
          </figcaption>
          <p className="mt-0.5 text-2xs text-fg-muted">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {alignedSeries.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-fg-secondary">
              {alignedSeries.map((s) => (
                <span key={s.providerId} className="inline-flex items-center gap-1.5">
                  <ProviderLineSwatch providerId={s.providerId} />
                  <span>{PROVIDER_LABELS[s.providerId]}</span>
                </span>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            aria-pressed={showAttempts}
            onClick={() => onToggleAttempts(!showAttempts)}
            className={cn(
              'rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition-colors duration-fast',
              showAttempts
                ? 'border-border-strong bg-accent text-accent-fg'
                : 'border-border-subtle bg-canvas text-fg-secondary hover:text-fg-primary',
            )}
          >
            Attempts
          </button>
        </div>
      </div>

      {/* Focused day readout + partial day key */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-secondary">
        <span className="inline-flex items-center gap-1.5 text-fg-muted">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm border border-dashed border-border-strong"
            aria-hidden="true"
          />
          <span>Partial day</span>
        </span>

        {focusedDay ? (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-fg-primary">
            <span className="font-semibold">
              {focusedDay.label}
              {focusedDay.isPartial ? ' (partial)' : ''}
            </span>
            {focusedDay.totals.attempts === 0 ? (
              <span className="text-fg-muted">No activity</span>
            ) : showAttempts ? (
              <span>
                {focusedDay.totals.attempts}{' '}
                {focusedDay.totals.attempts === 1 ? 'attempt' : 'attempts'} ·{' '}
                {focusedDay.totals.sessions}{' '}
                {focusedDay.totals.sessions === 1 ? 'session' : 'sessions'}
              </span>
            ) : mode === 'tokens' ? (
              <span>
                {focusedDay.totals.totalTokens.knownCount > 0
                  ? `${formatTokensCount(focusedDay.totals.totalTokens.value)} tok (${focusedDay.totals.totalTokens.knownCount}/${focusedDay.totals.attempts})`
                  : `Unknown tokens (${focusedDay.totals.attempts} attempts)`}
              </span>
            ) : (
              <span>
                Est.{' '}
                {focusedDay.totals.estimatedCostMicros.knownCount > 0
                  ? `${formatMicrosUsd(focusedDay.totals.estimatedCostMicros.value)} (${focusedDay.totals.estimatedCostMicros.knownCount}/${focusedDay.totals.attempts})`
                  : 'Unknown'}{' '}
                · Rep.{' '}
                {focusedDay.totals.reportedCostMicros.knownCount > 0
                  ? `${formatMicrosUsd(focusedDay.totals.reportedCostMicros.value)} (${focusedDay.totals.reportedCostMicros.knownCount}/${focusedDay.totals.attempts})`
                  : 'Unknown'}
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                onSelectDay(activeDay === focusedDay.dayKey ? null : focusedDay.dayKey)
              }
              className="rounded-md border border-border-strong bg-canvas px-1.5 py-0.5 text-[10px] font-sans font-medium text-fg-primary hover:bg-hover"
            >
              {activeDay === focusedDay.dayKey ? 'Clear day' : 'Filter day'}
            </button>
          </div>
        ) : null}
      </div>

      {/* Keyboard-navigable multi-series SVG chart */}
      <div
        role="listbox"
        tabIndex={0}
        aria-label="Inspect daily usage trend (use Left, Right, Home, End, and Enter)"
        aria-activedescendant={focusedDay ? `${uid}-day-${focusedDay.dayKey}` : undefined}
        onKeyDown={handleSelectorKeyDown}
        className="relative w-full overflow-hidden rounded-lg border border-border-subtle bg-canvas p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* Labelled screen-reader options outside the visual SVG */}
        <div className="sr-only">
          {days.map((d) => {
            const isSelected = activeDay === d.dayKey;
            const summary =
              d.totals.attempts === 0
                ? 'No activity'
                : showAttempts
                  ? `${d.totals.attempts} attempts`
                  : mode === 'cost'
                    ? `Estimated ${d.totals.estimatedCostMicros.knownCount > 0 ? formatMicrosUsd(d.totals.estimatedCostMicros.value) : 'Unknown'} (${d.totals.estimatedCostMicros.knownCount}/${d.totals.attempts}), Reported ${d.totals.reportedCostMicros.knownCount > 0 ? formatMicrosUsd(d.totals.reportedCostMicros.value) : 'Unknown'} (${d.totals.reportedCostMicros.knownCount}/${d.totals.attempts})`
                    : `${d.totals.totalTokens.knownCount > 0 ? `${formatTokensCount(d.totals.totalTokens.value)} tokens` : 'Tokens unknown'} (${d.totals.measuredCount} measured, ${d.totals.partialCount} partial, ${d.totals.unknownCount} unknown of ${d.totals.attempts})`;
            return (
              <div
                key={d.dayKey}
                id={`${uid}-day-${d.dayKey}`}
                role="option"
                aria-selected={isSelected}
              >
                {`${d.label}${d.isPartial ? ' (partial)' : ''}: ${summary}`}
              </div>
            );
          })}
        </div>

        <svg
          viewBox={`0 0 ${totalWidth} ${CHART_HEIGHT}`}
          className="block w-full h-auto text-fg-primary select-none"
          role="img"
          aria-labelledby={`${titleId} ${descId}`}
        >
          <title id={titleId}>{heading}</title>
          <desc id={descId}>
            {hasAnyData
              ? `${days.length} local calendar days across ${alignedSeries.length || 1} series, maximum ${formatCompactAxis(activeKind, maxValue)}.`
              : 'No recorded activity in the active filter selection.'}
          </desc>

          <defs>
            <pattern
              id={partialHatchId}
              width="4"
              height="4"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(-45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="4"
                stroke="currentColor"
                strokeOpacity="0.35"
                strokeWidth="1"
              />
            </pattern>
          </defs>

          {/* Horizontal reference grid lines */}
          {[0, 0.33, 0.67, 1].map((step) => {
            const y = CHART_TOP + PLOT_HEIGHT - step * PLOT_HEIGHT;
            const axisVal = maxValue * step;
            return (
              <g key={step}>
                <line
                  x1={plotLeft}
                  y1={y}
                  x2={plotLeft + plotWidth}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity={step === 0 ? 0.25 : 0.1}
                  strokeDasharray={step === 0 ? undefined : '2 3'}
                />
                <text
                  x={plotLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fill="currentColor"
                  fillOpacity="0.58"
                  fontFamily="var(--font-mono, monospace)"
                >
                  {formatCompactAxis(activeKind, axisVal)}
                </text>
              </g>
            );
          })}

          {/* Day hit columns, partial hatching, and x-axis labels */}
          {days.map((d, idx) => {
            const x0 = plotLeft + idx * slotWidth;
            const isSelected = activeDay === d.dayKey;
            const isFocused = idx === safeIdx;
            const showTick =
              idx === 0 || idx === days.length - 1 || idx % labelStride === 0;
            return (
              <g
                key={d.dayKey}
                onMouseEnter={() => setFocusedIdx(idx)}
                onClick={() => {
                  setFocusedIdx(idx);
                  onSelectDay(isSelected ? null : d.dayKey);
                }}
                className="cursor-pointer"
              >
                <rect
                  x={x0}
                  y={CHART_TOP}
                  width={slotWidth}
                  height={PLOT_HEIGHT}
                  fill="currentColor"
                  fillOpacity={isSelected ? 0.12 : isFocused ? 0.06 : 0}
                />
                {d.isPartial ? (
                  <rect
                    x={x0 + 1}
                    y={CHART_TOP}
                    width={Math.max(2, slotWidth - 2)}
                    height={PLOT_HEIGHT}
                    fill={`url(#${partialHatchId})`}
                    fillOpacity="0.22"
                  />
                ) : null}
                {showTick ? (
                  <text
                    x={xForIndex(idx)}
                    y={CHART_HEIGHT - 8}
                    textAnchor="middle"
                    fontSize="9"
                    fill="currentColor"
                    fillOpacity={isSelected || isFocused ? 0.95 : 0.6}
                    fontWeight={isSelected ? 600 : 400}
                    fontFamily="var(--font-mono, monospace)"
                  >
                    {d.label}
                  </text>
                ) : null}
              </g>
            );
          })}

          {/* Multi-series provider lines (missing measurements break paths cleanly; isolated points get markers) */}
          {alignedSeries.map((series) => {
            const style = getProviderStrokeStyle(series.providerId);
            const segments: Array<Array<{ x: number; y: number; idx: number; val: number }>> = [];
            let current: Array<{ x: number; y: number; idx: number; val: number }> = [];

            for (let i = 0; i < series.days.length; i += 1) {
              const dp = series.days[i]!;
              // Days with attempts === 0 in active series sit at baseline 0 only if no unknown gap;
              // days with attempts > 0 and unknown measurement MUST break the line!
              let val: number | null;
              if (activeKind === 'attempts') {
                val = dp.totals.attempts;
              } else if (dp.totals.attempts === 0) {
                val = 0;
              } else {
                val = pointValueForDay(dp, activeKind, costBasis);
              }
              if (val === null) {
                if (current.length > 0) {
                  segments.push(current);
                  current = [];
                }
              } else {
                current.push({ x: xForIndex(i), y: yForValue(val), idx: i, val });
              }
            }
            if (current.length > 0) segments.push(current);

            return (
              <g key={series.providerId} className="pointer-events-none">
                {segments.map((seg, sIdx) => {
                  if (seg.length === 1) {
                    const pt = seg[0]!;
                    return (
                      <circle
                        key={`${series.providerId}-pt-${sIdx}`}
                        cx={pt.x}
                        cy={pt.y}
                        r={3.2}
                        fill={style.stroke}
                      />
                    );
                  }
                  const dPath = seg
                    .map((pt, j) => `${j === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
                    .join(' ');
                  return (
                    <path
                      key={`${series.providerId}-seg-${sIdx}`}
                      d={dPath}
                      fill="none"
                      stroke={style.stroke}
                      strokeWidth={style.strokeWidth}
                      strokeDasharray={style.dashArray}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                })}
                {/* Highlight active/focused day marker for non-null known values */}
                {safeIdx >= 0 && series.days[safeIdx] ? (() => {
                  const dp = series.days[safeIdx]!;
                  const v =
                    activeKind === 'attempts'
                      ? dp.totals.attempts
                      : dp.totals.attempts === 0
                        ? null
                        : pointValueForDay(dp, activeKind, costBasis);
                  if (v === null) return null;
                  return (
                    <circle
                      cx={xForIndex(safeIdx)}
                      cy={yForValue(v)}
                      r={3.5}
                      fill={style.stroke}
                      stroke="var(--bg-canvas)"
                      strokeWidth="1.5"
                    />
                  );
                })() : null}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Equivalent accessible HTML day table (keeps Estimated & Reported side-by-side simultaneously!) */}
      <details className="rounded-lg border border-border-subtle bg-canvas">
        <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-fg-secondary hover:text-fg-primary">
          Daily values table ({days.length} {days.length === 1 ? 'day' : 'days'})
        </summary>
        <div className="max-h-56 overflow-y-auto mbots-scroll border-t border-border-subtle">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-surface text-[11px] font-mono text-fg-muted border-b border-border-subtle">
              <tr>
                <th className="px-3 py-1.5 font-medium">Day</th>
                <th className="px-2 py-1.5 font-medium text-right">Attempts</th>
                <th className="px-2 py-1.5 font-medium text-right">Coverage</th>
                <th className="px-2 py-1.5 font-medium text-right">Processed tokens</th>
                <th className="px-2 py-1.5 font-medium text-right">Estimated USD</th>
                <th className="px-3 py-1.5 font-medium text-right">Reported USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle font-mono text-[11px]">
              {days.map((d) => {
                const selected = activeDay === d.dayKey;
                const coverageText =
                  d.totals.attempts === 0
                    ? '—'
                    : d.totals.partialCount > 0 || d.totals.unknownCount > 0
                      ? `${d.totals.measuredCount}m/${d.totals.partialCount}p/${d.totals.unknownCount}u`
                      : `${d.totals.measuredCount}/${d.totals.attempts} measured`;
                return (
                  <tr
                    key={d.dayKey}
                    className={cn(selected ? 'bg-subtle text-fg-primary' : 'text-fg-secondary')}
                  >
                    <td className="px-3 py-1.5 font-sans">
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onSelectDay(selected ? null : d.dayKey)}
                        className="font-medium text-fg-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                      >
                        {d.label}
                      </button>
                      {d.isPartial ? (
                        <span className="ml-1.5 text-[10px] text-fg-muted">(partial)</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {d.totals.attempts === 0 ? 'No activity' : d.totals.attempts}
                    </td>
                    <td className="px-2 py-1.5 text-right text-fg-muted">{coverageText}</td>
                    <td className="px-2 py-1.5 text-right">
                      {d.totals.attempts === 0
                        ? '—'
                        : d.totals.totalTokens.knownCount > 0
                          ? formatTokensCount(d.totals.totalTokens.value)
                          : 'Unknown'}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {d.totals.attempts === 0
                        ? '—'
                        : d.totals.estimatedCostMicros.knownCount > 0
                          ? formatMicrosUsd(d.totals.estimatedCostMicros.value)
                          : 'Unknown'}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {d.totals.attempts === 0
                        ? '—'
                        : d.totals.reportedCostMicros.knownCount > 0
                          ? formatMicrosUsd(d.totals.reportedCostMicros.value)
                          : 'Unknown'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
