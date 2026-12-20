import type { ReactElement } from 'react';
import { cn } from './cn';

export type LedMeterTone = 'neutral' | 'alert' | 'muted';

export interface LedMeterProps {
  /** Accessible name describing what is being measured (e.g. "Codex 5-hour quota remaining"). */
  label: string;
  /** Numeric percentage (0–100+); pass null for unknown/expired/error so NO numeric meter is exposed. */
  percent: number | null;
  /** Human-readable value text (e.g. "77% left" or "124% used ($62.00 of $50.00)"). */
  valueText: string;
  /** Optional warning threshold marker position (1–100), e.g. 80% for spend budgets. */
  thresholdPercent?: number | null;
  /** Visual emphasis tone. */
  tone?: LedMeterTone;
  /** Compact height variant for multi-card grids. */
  compact?: boolean;
  /** Optional extra classes on wrapper. */
  className?: string;
}

/**
 * Static CSS dot-matrix LED meter (zero per-dot DOM nodes, zero timers/animations).
 * - Exposes role="meter" ONLY when `percent` is a finite known number.
 * - Clamps visual bar width and aria-valuenow to 0..100 while preserving exact over-100% values in aria-valuetext and visible text.
 * - Renders honest status text with a dimmed empty dot track when `percent` is null (unknown/expired).
 */
export function LedMeter({
  label,
  percent,
  valueText,
  thresholdPercent = null,
  tone = 'neutral',
  compact = false,
  className,
}: LedMeterProps): ReactElement {
  const isKnown = percent !== null && Number.isFinite(percent);
  const roundedVal = isKnown ? Math.round(percent * 10) / 10 : null;
  const clampedWidth = isKnown ? Math.max(0, Math.min(100, percent)) : 0;
  const threshold =
    thresholdPercent !== null && Number.isFinite(thresholdPercent)
      ? Math.max(0, Math.min(100, thresholdPercent))
      : null;

  const heightClass = compact ? 'h-3' : 'h-4';
  const dotPitch = compact ? '6px 6px' : '7px 7px';
  const dotRadius = compact ? '1.7px' : '2px';

  const trackColor =
    tone === 'alert'
      ? 'color-mix(in srgb, var(--action-red) 22%, transparent)'
      : 'color-mix(in srgb, var(--text-primary) 16%, transparent)';
  const fillColor =
    tone === 'alert'
      ? 'var(--action-red)'
      : tone === 'muted'
        ? 'var(--text-muted)'
        : 'var(--text-primary)';

  const trackPattern = {
    backgroundImage: `radial-gradient(circle, ${trackColor} ${dotRadius}, transparent calc(${dotRadius} + 0.4px))`,
    backgroundSize: dotPitch,
    backgroundPosition: 'left center',
  };

  const fillPattern = {
    width: `${clampedWidth}%`,
    backgroundImage: `radial-gradient(circle, ${fillColor} ${dotRadius}, transparent calc(${dotRadius} + 0.4px))`,
    backgroundSize: dotPitch,
    backgroundPosition: 'left center',
  };

  if (!isKnown) {
    return (
      <div className={cn('space-y-1', className)}>
        <div
          aria-hidden="true"
          className={cn(
            'relative w-full overflow-hidden rounded-sm border border-border-subtle/70 bg-canvas/60',
            heightClass,
          )}
          style={trackPattern}
        />
        <p className="font-mono text-2xs text-fg-muted">{valueText}</p>
      </div>
    );
  }

  return (
    <div className={cn('space-y-1', className)}>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.max(0, Math.min(100, roundedVal ?? 0))}
        aria-valuetext={valueText}
        className={cn(
          'relative w-full overflow-hidden rounded-sm border border-border-subtle/80 bg-canvas/80',
          heightClass,
        )}
      >
        <div aria-hidden="true" className="absolute inset-0" style={trackPattern} />
        {clampedWidth > 0 ? (
          <div aria-hidden="true" className="absolute inset-y-0 left-0" style={fillPattern} />
        ) : null}
        {threshold !== null ? (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 w-0.5 bg-[var(--action-red)]"
            style={{ left: `${threshold}%` }}
          />
        ) : null}
      </div>
    </div>
  );
}
