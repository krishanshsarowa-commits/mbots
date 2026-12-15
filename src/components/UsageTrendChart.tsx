import { useCallback, useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactElement } from 'react';
import {
  formatMicrosUsd,
  formatTokensCount,
  type UsageChartMetric,
  type UsageDayPoint,
} from '../lib/usageApi';
import { cn } from '../ui';

export interface UsageTrendChartProps {
  days: UsageDayPoint[];
  metric: UsageChartMetric;
  activeDay: string | null;
  onMetricChange: (metric: UsageChartMetric) => void;
  onSelectDay: (dayKey: string | null) => void;
}

const CHART_HEIGHT = 176;
const CHART_TOP = 14;
const CHART_BOTTOM = 26;
const PLOT_HEIGHT = CHART_HEIGHT - CHART_TOP - CHART_BOTTOM;

function formatCompactAxis(metric: UsageChartMetric, val: number): string {
  if (val <= 0) return metric === 'cost' ? '$0' : '0';
  if (metric === 'cost') {
    const usd = val / 1_000_000;
    if (usd >= 100) return `$${Math.round(usd)}`;
    if (usd >= 1) return `$${usd.toFixed(usd % 1 === 0 ? 0 : 2)}`;
    return `$${usd.toFixed(3)}`;
  }
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(val >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(val));
}

export function UsageTrendChart({
  days,
  metric,
  activeDay,
  onMetricChange,
  onSelectDay,
}: UsageTrendChartProps): ReactElement {
  const uid = useId();
  const hatchId = `mbots-hatch-${uid.replace(/:/g, '')}`;
  const partialHatchId = `mbots-partial-${uid.replace(/:/g, '')}`;
  const titleId = `mbots-chart-title-${uid.replace(/:/g, '')}`;
  const descId = `mbots-chart-desc-${uid.replace(/:/g, '')}`;

  const [focusedIdx, setFocusedIdx] = useState<number>(() => Math.max(0, days.length - 1));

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

  const maxValue = useMemo(() => {
    let max = 0;
    for (const d of days) {
      if (metric === 'tokens') {
        max = Math.max(max, d.totals.totalTokens.value ?? 0);
      } else if (metric === 'attempts') {
        max = Math.max(max, d.totals.attempts);
      } else {
        max = Math.max(
          max,
          d.totals.estimatedCostMicros.value ?? 0,
          d.totals.reportedCostMicros.value ?? 0,
        );
      }
    }
    return max;
  }, [days, metric]);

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

  // Responsive SVG geometry (fixed coordinate width so 90d never overflows horizontally)
  const plotLeft = 46;
  const plotWidth = 640;
  const totalWidth = plotLeft + plotWidth + 12;
  const slotWidth = days.length > 0 ? plotWidth / days.length : plotWidth;
  const labelStride = days.length <= 8 ? 1 : days.length <= 31 ? 5 : 14;

  const yForValue = (val: number): number => {
    if (maxValue <= 0 || val <= 0) return CHART_TOP + PLOT_HEIGHT;
    const ratio = Math.min(1, val / maxValue);
    return CHART_TOP + PLOT_HEIGHT - Math.max(2, ratio * PLOT_HEIGHT);
  };

  return (
    <figure
      aria-label="Daily usage trend"
      className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <figcaption className="text-sm font-semibold text-fg-primary">
            Daily trend
          </figcaption>
          <p className="text-2xs text-fg-muted">
            {metric === 'cost'
              ? 'Estimated prices (solid) and provider-reported charges (hatched) stay separate on one USD scale.'
              : metric === 'tokens'
                ? 'Measured tokens per local calendar day. Days with unknown tokens appear as gaps.'
                : 'Total recorded attempts per local calendar day, including retries and backup failovers.'}
          </p>
        </div>

        <div
          role="group"
          aria-label="Chart measure"
          className="inline-flex rounded-full border border-border-subtle bg-canvas p-0.5"
        >
          {(
            [
              { id: 'tokens', label: 'Tokens' },
              { id: 'cost', label: 'Cost' },
              { id: 'attempts', label: 'Attempts' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={metric === item.id}
              onClick={() => onMetricChange(item.id)}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition-colors duration-fast',
                metric === item.id
                  ? 'bg-accent text-accent-fg'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Text legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-secondary">
        <div className="flex flex-wrap items-center gap-3">
          {metric === 'cost' ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-fg-primary" aria-hidden="true" />
                <span>Estimated USD</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-sm border border-fg-primary"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(45deg, currentColor 0, currentColor 1px, transparent 1px, transparent 3px)',
                  }}
                  aria-hidden="true"
                />
                <span>Reported USD</span>
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-fg-primary" aria-hidden="true" />
              <span>{metric === 'tokens' ? 'Measured tokens' : 'Recorded attempts'}</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-fg-muted">
            <span className="inline-block h-2.5 w-2.5 rounded-sm border border-dashed border-border-strong" aria-hidden="true" />
            <span>Partial day</span>
          </span>
        </div>

        {focusedDay ? (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-fg-primary">
            <span className="font-semibold">
              {focusedDay.label}
              {focusedDay.isPartial ? ' (partial)' : ''}
            </span>
            {focusedDay.totals.attempts === 0 ? (
              <span className="text-fg-muted">No activity</span>
            ) : metric === 'tokens' ? (
              <span>
                {focusedDay.totals.totalTokens.knownCount > 0
                  ? `${formatTokensCount(focusedDay.totals.totalTokens.value)} tok (${focusedDay.totals.totalTokens.knownCount}/${focusedDay.totals.attempts})`
                  : `Unknown tokens (${focusedDay.totals.attempts} attempts)`}
              </span>
            ) : metric === 'attempts' ? (
              <span>
                {focusedDay.totals.attempts}{' '}
                {focusedDay.totals.attempts === 1 ? 'attempt' : 'attempts'} ·{' '}
                {focusedDay.totals.sessions}{' '}
                {focusedDay.totals.sessions === 1 ? 'session' : 'sessions'}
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

      {/* Keyboard-navigable SVG chart with labelled HTML options outside <svg> (M8) */}
      <div
        role="listbox"
        tabIndex={0}
        aria-label="Inspect daily usage bars (use Left, Right, Home, End, and Enter)"
        aria-activedescendant={focusedDay ? `${uid}-day-${focusedDay.dayKey}` : undefined}
        onKeyDown={handleSelectorKeyDown}
        className="relative w-full overflow-hidden rounded-lg border border-border-subtle bg-canvas p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* Labelled screen-reader options outside the visual SVG image role */}
        <div className="sr-only">
          {days.map((d) => {
            const isSelected = activeDay === d.dayKey;
            const summary =
              d.totals.attempts === 0
                ? 'No activity'
                : metric === 'cost'
                  ? `Estimated ${d.totals.estimatedCostMicros.knownCount > 0 ? formatMicrosUsd(d.totals.estimatedCostMicros.value) : 'Unknown'} (${d.totals.estimatedCostMicros.knownCount}/${d.totals.attempts}), Reported ${d.totals.reportedCostMicros.knownCount > 0 ? formatMicrosUsd(d.totals.reportedCostMicros.value) : 'Unknown'} (${d.totals.reportedCostMicros.knownCount}/${d.totals.attempts})`
                  : metric === 'tokens'
                    ? `${d.totals.totalTokens.knownCount > 0 ? `${formatTokensCount(d.totals.totalTokens.value)} tokens` : 'Tokens unknown'} (${d.totals.measuredCount} measured, ${d.totals.partialCount} partial, ${d.totals.unknownCount} unknown of ${d.totals.attempts})`
                    : `${d.totals.attempts} attempts`;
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
          <title id={titleId}>
            {metric === 'cost'
              ? 'Daily estimated and reported cost chart'
              : metric === 'tokens'
                ? 'Daily measured tokens chart'
                : 'Daily recorded attempts chart'}
          </title>
          <desc id={descId}>
            {hasAnyData
              ? `${days.length} local calendar days shown with maximum ${formatCompactAxis(metric, maxValue)}.`
              : 'No recorded activity in the active filter selection.'}
          </desc>

          <defs>
            <pattern
              id={hatchId}
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="5" stroke="currentColor" strokeWidth="1.8" />
            </pattern>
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
          {[0, 0.5, 1].map((step) => {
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
                  {formatCompactAxis(metric, axisVal)}
                </text>
              </g>
            );
          })}

          {/* Day slots */}
          {days.map((d, idx) => {
            const x0 = plotLeft + idx * slotWidth;
            const isSelected = activeDay === d.dayKey;
            const isFocused = idx === safeIdx;
            const pad = Math.min(4, slotWidth * 0.14);
            const innerW = Math.max(2, slotWidth - pad * 2);
            const barW = Math.min(28, innerW);
            const barX = x0 + (slotWidth - barW) / 2;
            const pairW = Math.min(34, innerW);
            const pairX = x0 + (slotWidth - pairW) / 2;
            const subW = Math.max(1.5, pairW * 0.46);

            const estVal = d.totals.estimatedCostMicros.value;
            const repVal = d.totals.reportedCostMicros.value;
            const singleVal =
              metric === 'tokens'
                ? d.totals.totalTokens.value
                : metric === 'attempts'
                  ? d.totals.attempts > 0
                    ? d.totals.attempts
                    : null
                  : null;
            const isUnknownGap =
              d.totals.attempts > 0 &&
              ((metric === 'tokens' && d.totals.totalTokens.knownCount === 0) ||
                (metric === 'cost' &&
                  d.totals.estimatedCostMicros.knownCount === 0 &&
                  d.totals.reportedCostMicros.knownCount === 0));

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
                {/* Invisible hit column + subtle focus/selection highlight */}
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
                    x={x0 + pad * 0.5}
                    y={CHART_TOP}
                    width={Math.max(2, slotWidth - pad)}
                    height={PLOT_HEIGHT}
                    fill={`url(#${partialHatchId})`}
                    fillOpacity="0.22"
                  />
                ) : null}

                {isUnknownGap ? (
                  <rect
                    x={barX}
                    y={CHART_TOP + PLOT_HEIGHT - 8}
                    width={barW}
                    height={8}
                    rx={1.5}
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.45"
                    strokeDasharray="2 2"
                  />
                ) : metric === 'cost' ? (
                  <>
                    {estVal !== null && estVal > 0 ? (
                      <rect
                        x={pairX}
                        y={yForValue(estVal)}
                        width={subW}
                        height={CHART_TOP + PLOT_HEIGHT - yForValue(estVal)}
                        rx={1.5}
                        fill="currentColor"
                        fillOpacity={isSelected || isFocused ? 1 : 0.85}
                      />
                    ) : null}
                    {repVal !== null && repVal > 0 ? (
                      <rect
                        x={pairX + pairW * 0.52}
                        y={yForValue(repVal)}
                        width={subW}
                        height={CHART_TOP + PLOT_HEIGHT - yForValue(repVal)}
                        rx={1.5}
                        fill={`url(#${hatchId})`}
                        stroke="currentColor"
                        strokeWidth="1"
                      />
                    ) : null}
                  </>
                ) : singleVal !== null && singleVal > 0 ? (
                  <rect
                    x={barX}
                    y={yForValue(singleVal)}
                    width={barW}
                    height={CHART_TOP + PLOT_HEIGHT - yForValue(singleVal)}
                    rx={Math.min(3, barW / 2)}
                    fill="currentColor"
                    fillOpacity={isSelected || isFocused ? 1 : 0.82}
                  />
                ) : null}

                {showTick ? (
                  <text
                    x={x0 + slotWidth / 2}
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
        </svg>
      </div>

      {/* Equivalent accessible HTML day table */}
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
                <th className="px-2 py-1.5 font-medium text-right">Measured tokens</th>
                <th className="px-2 py-1.5 font-medium text-right">Estimated</th>
                <th className="px-3 py-1.5 font-medium text-right">Reported</th>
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
                    <td className="px-2 py-1.5 text-right text-fg-muted">
                      {coverageText}
                    </td>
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
