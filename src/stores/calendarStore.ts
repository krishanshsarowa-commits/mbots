import { create } from 'zustand';
import {
  formatApiError,
  type CalendarRangeSnapshot,
  type CalendarViewMode,
} from '../lib/api';
import {
  getCalendarRange,
  getSavedCalendarViewMode,
  reconcileCalendarClock,
  saveCalendarViewMode,
} from '../lib/calendarApi';
import {
  addLocalDays,
  addLocalMonths,
  getRangeForView,
  localDateKey,
} from '../lib/calendarProjection';

export type CalendarStatusFilter =
  | 'all'
  | 'upcoming'
  | 'active'
  | 'completed'
  | 'attention';

interface CalendarState {
  viewMode: CalendarViewMode;
  viewModeHydrated: boolean;
  anchorDate: string; // YYYY-MM-DD local date
  snapshot: CalendarRangeSnapshot | null;
  loading: boolean;
  error: string | null;
  botFilter: string; // 'all' | minionId
  statusFilter: CalendarStatusFilter;
  selectedOccurrenceKey: string | null;
  upcomingOpen: boolean;

  hydrateViewMode: () => Promise<void>;
  setViewMode: (mode: CalendarViewMode) => Promise<void>;
  setAnchorDate: (dateKey: string) => Promise<void>;
  stepRange: (dir: -1 | 1) => Promise<void>;
  goToday: () => Promise<void>;
  setBotFilter: (botId: string) => void;
  setStatusFilter: (status: CalendarStatusFilter) => void;
  selectOccurrence: (key: string | null) => void;
  setUpcomingOpen: (open: boolean) => void;
  loadRange: () => Promise<void>;
  reconcileClockAndReload: () => Promise<number>;
  reset: () => void;
}

let requestSeq = 0;

function todayKey(): string {
  return localDateKey(Date.now());
}

export const useCalendarStore = create<CalendarState>((set, get) => ({
  viewMode: 'week',
  viewModeHydrated: false,
  anchorDate: todayKey(),
  snapshot: null,
  loading: false,
  error: null,
  botFilter: 'all',
  statusFilter: 'all',
  selectedOccurrenceKey: null,
  upcomingOpen: true,

  hydrateViewMode: async () => {
    if (get().viewModeHydrated) return;
    const saved = await getSavedCalendarViewMode();
    set({ viewMode: saved, viewModeHydrated: true });
    await get().loadRange();
  },

  setViewMode: async (mode) => {
    set({ viewMode: mode, viewModeHydrated: true });
    void saveCalendarViewMode(mode).catch(() => {});
    await get().loadRange();
  },

  setAnchorDate: async (dateKey) => {
    set({ anchorDate: dateKey });
    await get().loadRange();
  },

  stepRange: async (dir) => {
    const { viewMode, anchorDate } = get();
    const nextDate =
      viewMode === 'day'
        ? addLocalDays(anchorDate, dir)
        : viewMode === 'week'
          ? addLocalDays(anchorDate, dir * 7)
          : addLocalMonths(anchorDate, dir);
    set({ anchorDate: nextDate });
    await get().loadRange();
  },

  goToday: async () => {
    set({ anchorDate: todayKey() });
    await get().loadRange();
  },

  setBotFilter: (botId) => set({ botFilter: botId }),
  setStatusFilter: (status) => set({ statusFilter: status }),
  selectOccurrence: (key) => set({ selectedOccurrenceKey: key }),
  setUpcomingOpen: (open) => set({ upcomingOpen: open }),

  loadRange: async () => {
    const seq = ++requestSeq;
    const { viewMode, anchorDate } = get();
    const { startMs, endMs } = getRangeForView(viewMode, anchorDate);
    set({ loading: true, error: null });
    try {
      const snap = await getCalendarRange(startMs, endMs);
      if (seq !== requestSeq) return;
      set({ snapshot: snap, loading: false, error: null });
    } catch (err) {
      if (seq !== requestSeq) return;
      set({ loading: false, error: formatApiError(err) });
    }
  },

  reconcileClockAndReload: async () => {
    const count = await reconcileCalendarClock();
    await get().loadRange();
    return count;
  },

  reset: () => {
    requestSeq += 1;
    set({
      viewMode: 'week',
      viewModeHydrated: false,
      anchorDate: todayKey(),
      snapshot: null,
      loading: false,
      error: null,
      botFilter: 'all',
      statusFilter: 'all',
      selectedOccurrenceKey: null,
      upcomingOpen: true,
    });
  },
}));
