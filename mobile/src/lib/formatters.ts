import type { MobileKnownMetric } from '../../../shared/mobile-protocol';

export function formatTokenCount(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw)) return 'Unknown';
  const abs = Math.abs(raw);
  if (abs >= 1_000_000) return `${(raw / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(raw / 1_000).toFixed(1)}k`;
  return String(Math.round(raw));
}

export function formatKnownTokens(metric: MobileKnownMetric | null | undefined): string {
  if (!metric || metric.value == null || metric.knownCount === 0) return 'Unknown';
  return formatTokenCount(metric.value);
}

export function formatMicrosUsd(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw)) return 'Unknown';
  const usd = raw / 1_000_000;
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return '<$0.01';
  if (usd < 100) return `$${usd.toFixed(2)}`;
  return `$${usd.toFixed(0)}`;
}

export function formatKnownMicrosUsd(metric: MobileKnownMetric | null | undefined): string {
  if (!metric || metric.value == null || metric.knownCount === 0) return 'Unknown';
  return formatMicrosUsd(metric.value);
}

export function formatCurrencyMinor(
  amountMinor: number,
  currency = 'USD',
  compact = false,
): string {
  const major = amountMinor / 100;
  const symbol = currency.toUpperCase() === 'EUR' ? '€' : currency.toUpperCase() === 'GBP' ? '£' : '$';
  if (compact) {
    if (Math.abs(major) >= 1_000_000) return `${symbol}${(major / 1_000_000).toFixed(1)}M`;
    if (Math.abs(major) >= 1_000) return `${symbol}${Math.round(major / 1_000)}k`;
  }
  return `${symbol}${Math.round(major).toLocaleString('en-US')}`;
}

export function formatResetCountdown(resetsAt: number | null | undefined): string {
  if (!resetsAt || !Number.isFinite(resetsAt)) return 'Reset time unknown';
  const diffMs = resetsAt - Date.now();
  if (diffMs <= 0) return 'Resetting soon';
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return `Resets in ${mins}m`;
  const hrs = Math.ceil(mins / 60);
  if (hrs < 48) return `Resets in ${hrs}h`;
  const days = Math.ceil(hrs / 24);
  return `Resets in ${days}d`;
}

export function formatBudgetUnits(metric: string, units: number | null | undefined): string {
  if (units == null) return 'Unknown';
  if (metric === 'tokens') return `${formatTokenCount(units)} tok`;
  return formatMicrosUsd(units);
}
