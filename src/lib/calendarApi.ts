import { invoke } from '@tauri-apps/api/core';
import {
  browserRuntime,
  type CalendarRangeSnapshot,
  type CalendarViewMode,
} from './api';
import {
  buildBrowserCalendarRange,
  reconcileBrowserScheduleClockChanges,
} from './calendarProjection';
import { getSetting, isTauriEnvironment, setSetting } from './tauri';

const CALENDAR_VIEW_MODE_KEY = 'calendar_view_mode';

export async function getCalendarRange(
  rangeStartMs: number,
  rangeEndMs: number,
): Promise<CalendarRangeSnapshot> {
  if (isTauriEnvironment()) {
    return invoke<CalendarRangeSnapshot>('get_calendar_range', {
      rangeStartMs,
      rangeEndMs,
    });
  }
  return buildBrowserCalendarRange(browserRuntime, rangeStartMs, rangeEndMs);
}

export async function reconcileCalendarClock(): Promise<number> {
  if (isTauriEnvironment()) {
    return invoke<number>('reconcile_calendar_clock');
  }
  return reconcileBrowserScheduleClockChanges(browserRuntime, Date.now());
}

export async function getSavedCalendarViewMode(): Promise<CalendarViewMode> {
  try {
    const raw = await getSetting(CALENDAR_VIEW_MODE_KEY);
    if (raw === 'day' || raw === 'week' || raw === 'month') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'week';
}

export async function saveCalendarViewMode(mode: CalendarViewMode): Promise<void> {
  await setSetting(CALENDAR_VIEW_MODE_KEY, mode);
}
