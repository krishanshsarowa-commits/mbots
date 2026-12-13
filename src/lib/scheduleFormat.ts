import type { ScheduleKind } from './api';

export const WEEKDAYS = [
  { id: 1, short: 'Mon' },
  { id: 2, short: 'Tue' },
  { id: 3, short: 'Wed' },
  { id: 4, short: 'Thu' },
  { id: 5, short: 'Fri' },
  { id: 6, short: 'Sat' },
  { id: 0, short: 'Sun' },
] as const;

export function formatScheduleSummary(
  kind: ScheduleKind,
  time: string,
  days: number[],
  intervalHours: number,
): string {
  const [hRaw, mRaw] = (time || '08:00').split(':');
  const h = Number(hRaw) || 0;
  const m = String(Number(mRaw) || 0).padStart(2, '0');
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const clock = `${h12}:${m} ${suffix}`;

  switch (kind) {
    case 'daily':
      return `Every day at ${clock}`;
    case 'weekdays':
      return `Weekdays at ${clock}`;
    case 'weekly': {
      const names = (days.length > 0 ? days : [1]).map(
        (d) => WEEKDAYS.find((w) => w.id === d)?.short ?? 'Mon',
      );
      return `Every ${names.join(', ')} at ${clock}`;
    }
    case 'interval_hours':
      return intervalHours === 1 ? 'Every hour' : `Every ${intervalHours} hours`;
    case 'monthly':
      return `Monthly on day ${days[0] ?? 1} at ${clock}`;
  }
}
