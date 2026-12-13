import { create } from 'zustand';
import {
  clearMinionBrowserSession,
  closeMinionBrowser,
  deleteBrowserWorkflow,
  detectBrowsers,
  getMinionBrowserStatus,
  listAllBrowserWorkflows,
  listAllMinionBrowserSettings,
  listBrowserStatuses,
  openMinionBrowser,
  runBrowserWorkflow,
  saveBrowserWorkflow,
  setMinionBrowserSettings,
  startShowMeRecording,
  stopShowMeRecording,
  subscribeBrowserEvents,
  type BrowserUiEvent,
  type BrowserWorkflow,
  type BrowserWorkflowStep,
  type DetectedBrowser,
  type MinionBrowserSettings,
  type MinionBrowserStatus,
  type SaveWorkflowInput,
  type SetBrowserSettingsInput,
  type WorkflowReplayResult,
} from '../lib/api';

interface BrowserStoreState {
  detectedBrowsers: DetectedBrowser[];
  settingsByMinionId: Record<string, MinionBrowserSettings>;
  statusByMinionId: Record<string, MinionBrowserStatus>;
  workflowsByMinionId: Record<string, BrowserWorkflow[]>;
  liveStepsByMinionId: Record<string, BrowserWorkflowStep[]>;
  lastReplayByWorkflowId: Record<string, WorkflowReplayResult>;
  loaded: boolean;

  loadBrowserData: () => Promise<void>;
  refreshStatus: (minionId: string) => Promise<void>;
  refreshDetectedBrowsers: () => Promise<DetectedBrowser[]>;
  updateSettings: (input: SetBrowserSettingsInput) => Promise<MinionBrowserSettings>;
  openBrowser: (minionId: string, startUrl?: string | null) => Promise<MinionBrowserStatus>;
  closeBrowser: (minionId: string) => Promise<MinionBrowserStatus>;
  clearSession: (minionId: string) => Promise<MinionBrowserStatus>;
  startShowMe: (minionId: string, startUrl?: string | null) => Promise<MinionBrowserStatus>;
  stopShowMe: (minionId: string) => Promise<BrowserWorkflowStep[]>;
  saveWorkflow: (input: SaveWorkflowInput) => Promise<BrowserWorkflow>;
  removeWorkflow: (minionId: string, workflowId: string) => Promise<void>;
  replayWorkflow: (minionId: string, workflowId: string) => Promise<WorkflowReplayResult>;
  applyBrowserEvent: (event: BrowserUiEvent) => void;
  clearMinionBrowserState: (minionId: string) => void;
  reset: () => void;
}

function indexSettings(
  list: MinionBrowserSettings[],
): Record<string, MinionBrowserSettings> {
  const out: Record<string, MinionBrowserSettings> = {};
  for (const item of list) {
    out[item.minionId] = item;
  }
  return out;
}

function indexStatuses(
  list: MinionBrowserStatus[],
): Record<string, MinionBrowserStatus> {
  const out: Record<string, MinionBrowserStatus> = {};
  for (const item of list) {
    out[item.minionId] = item;
  }
  return out;
}

function indexWorkflows(
  list: BrowserWorkflow[],
): Record<string, BrowserWorkflow[]> {
  const out: Record<string, BrowserWorkflow[]> = {};
  for (const item of list) {
    const arr = out[item.minionId] ?? (out[item.minionId] = []);
    arr.push(item);
  }
  return out;
}

const initialState = {
  detectedBrowsers: [] as DetectedBrowser[],
  settingsByMinionId: {} as Record<string, MinionBrowserSettings>,
  statusByMinionId: {} as Record<string, MinionBrowserStatus>,
  workflowsByMinionId: {} as Record<string, BrowserWorkflow[]>,
  liveStepsByMinionId: {} as Record<string, BrowserWorkflowStep[]>,
  lastReplayByWorkflowId: {} as Record<string, WorkflowReplayResult>,
  loaded: false,
};

function withoutReplays(state: BrowserStoreState, ids: string[]) {
  const remaining = { ...state.lastReplayByWorkflowId };
  for (const id of ids) delete remaining[id];
  return remaining;
}

let loadEpoch = 0;
export const useBrowserStore = create<BrowserStoreState>((set, get) => ({
  ...initialState,

  loadBrowserData: async () => {
    const epoch = ++loadEpoch;
    const before = get();
    const [detectedBrowsers, settingsList, statuses, workflows] = await Promise.all([
      detectBrowsers(),
      listAllMinionBrowserSettings(),
      listBrowserStatuses(),
      listAllBrowserWorkflows(),
    ]);
    if (epoch !== loadEpoch) return;
    // Keep edits and events that arrived while the initial reads were in flight.
    function merge<T>(previous: Record<string, T>, current: Record<string, T>, next: Record<string, T>) {
      for (const id of new Set([...Object.keys(previous), ...Object.keys(current)])) {
        if (previous[id] === current[id]) continue;
        if (current[id] === undefined) delete next[id];
        else next[id] = current[id];
      }
      return next;
    }
    set((state) => ({
      detectedBrowsers: before.detectedBrowsers === state.detectedBrowsers ? detectedBrowsers : state.detectedBrowsers,
      settingsByMinionId: merge(before.settingsByMinionId, state.settingsByMinionId, indexSettings(settingsList)),
      statusByMinionId: merge(before.statusByMinionId, state.statusByMinionId, indexStatuses(statuses)),
      workflowsByMinionId: merge(before.workflowsByMinionId, state.workflowsByMinionId, indexWorkflows(workflows)),
      loaded: true,
    }));
  },

  refreshStatus: async (minionId) => {
    const before = get().statusByMinionId[minionId];
    const status = await getMinionBrowserStatus(minionId);
    if (get().statusByMinionId[minionId] === before) {
      get().applyBrowserEvent({ kind: 'status', minionId, status, step: null });
    }
  },

  refreshDetectedBrowsers: async () => {
    const detectedBrowsers = await detectBrowsers();
    set({ detectedBrowsers });
    return detectedBrowsers;
  },

  updateSettings: async (input) => {
    const saved = await setMinionBrowserSettings(input);
    set((state) => ({
      settingsByMinionId: {
        ...state.settingsByMinionId,
        [saved.minionId]: saved,
      },
    }));
    return saved;
  },

  openBrowser: async (minionId, startUrl) => {
    const status = await openMinionBrowser(minionId, startUrl);
    set((state) => ({
      statusByMinionId: { ...state.statusByMinionId, [minionId]: status },
    }));
    return status;
  },

  closeBrowser: async (minionId) => {
    const status = await closeMinionBrowser(minionId);
    set((state) => ({
      statusByMinionId: { ...state.statusByMinionId, [minionId]: status },
    }));
    return status;
  },

  clearSession: async (minionId) => {
    const status = await clearMinionBrowserSession(minionId);
    set((state) => ({
      liveStepsByMinionId: { ...state.liveStepsByMinionId, [minionId]: [] },
      lastReplayByWorkflowId: withoutReplays(state, (state.workflowsByMinionId[minionId] ?? []).map((w) => w.id)),
      statusByMinionId: { ...state.statusByMinionId, [minionId]: status },
    }));
    return status;
  },

  startShowMe: async (minionId, startUrl) => {
    set((state) => ({
      liveStepsByMinionId: { ...state.liveStepsByMinionId, [minionId]: [] },
    }));
    await ensureBrowserEventSubscription();
    const status = await startShowMeRecording(minionId, startUrl);
    set((state) => ({
      statusByMinionId: { ...state.statusByMinionId, [minionId]: status },
    }));
    return status;
  },

  stopShowMe: async (minionId) => {
    const captured = await stopShowMeRecording(minionId);
    const steps = captured.length ? captured : get().liveStepsByMinionId[minionId] ?? [];
    set((state) => ({
      liveStepsByMinionId: { ...state.liveStepsByMinionId, [minionId]: steps },
    }));
    return steps;
  },

  saveWorkflow: async (input) => {
    const saved = await saveBrowserWorkflow(input);
    set((state) => {
      const current = state.workflowsByMinionId[saved.minionId] ?? [];
      const exists = current.some((w) => w.id === saved.id);
      const next = exists
        ? current.map((w) => (w.id === saved.id ? saved : w))
        : [saved, ...current];
      return {
        lastReplayByWorkflowId: withoutReplays(state, [saved.id]),
        liveStepsByMinionId: { ...state.liveStepsByMinionId, [saved.minionId]: [] },
        workflowsByMinionId: {
          ...state.workflowsByMinionId,
          [saved.minionId]: next,
        },
      };
    });
    return saved;
  },

  removeWorkflow: async (minionId, workflowId) => {
    await deleteBrowserWorkflow(workflowId);
    set((state) => ({
      lastReplayByWorkflowId: withoutReplays(state, [workflowId]),
      workflowsByMinionId: {
        ...state.workflowsByMinionId,
        [minionId]: (state.workflowsByMinionId[minionId] ?? []).filter(
          (w) => w.id !== workflowId,
        ),
      },
    }));
  },

  replayWorkflow: async (minionId, workflowId) => {
    const before = get().workflowsByMinionId[minionId]?.find((w) => w.id === workflowId);
    const result = await runBrowserWorkflow(workflowId);
    if (!before || !get().workflowsByMinionId[minionId]?.includes(before)) return result;
    const now = Date.now();
    set((state) => ({
      lastReplayByWorkflowId: {
        ...state.lastReplayByWorkflowId,
        [workflowId]: result,
      },
      workflowsByMinionId: {
        ...state.workflowsByMinionId,
        [minionId]: (state.workflowsByMinionId[minionId] ?? []).map((w) =>
          w.id === workflowId ? { ...w, lastRunAt: now } : w,
        ),
      },
    }));
    return result;
  },

  applyBrowserEvent: (event) => {
    set((state) => {
      const previous = state.statusByMinionId[event.minionId];
      if (!event.status && event.kind === 'show_me_stopped' && previous) {
        return { statusByMinionId: { ...state.statusByMinionId, [event.minionId]: {
          ...previous, running: false, recording: false, currentUrl: '', currentTitle: '', recordedStepsCount: 0,
        } } };
      }
      const nextStatus = event.status
        ? { ...state.statusByMinionId, [event.minionId]: event.status }
        : state.statusByMinionId;

      if (event.kind === 'show_me_step' && event.step) {
        const prev = state.liveStepsByMinionId[event.minionId] ?? [];
        const already = prev.length >= 100 || prev.some((s) => s.id === event.step!.id);
        return {
          statusByMinionId: nextStatus,
          liveStepsByMinionId: already
            ? state.liveStepsByMinionId
            : {
                ...state.liveStepsByMinionId,
                [event.minionId]: [...prev, event.step],
              },
        };
      }

      return { statusByMinionId: nextStatus };
    });
  },

  clearMinionBrowserState: (minionId) => {
    set((state) => {
      const settingsByMinionId = { ...state.settingsByMinionId };
      const statusByMinionId = { ...state.statusByMinionId };
      const workflowsByMinionId = { ...state.workflowsByMinionId };
      const liveStepsByMinionId = { ...state.liveStepsByMinionId };
      delete settingsByMinionId[minionId];
      delete statusByMinionId[minionId];
      delete workflowsByMinionId[minionId];
      delete liveStepsByMinionId[minionId];
      return {
        lastReplayByWorkflowId: withoutReplays(state, (state.workflowsByMinionId[minionId] ?? []).map((w) => w.id)),
        settingsByMinionId,
        statusByMinionId,
        workflowsByMinionId,
        liveStepsByMinionId,
      };
    });
  },

  reset: () => { loadEpoch += 1; set({ ...initialState }); },
}));

let subscriptionPromise: Promise<void> | null = null;
let unsubscribeFn: (() => void) | null = null;
let subscriptionEpoch = 0;

export function ensureBrowserEventSubscription(): Promise<void> {
  if (subscriptionPromise) return subscriptionPromise;
  const epoch = subscriptionEpoch;
  subscriptionPromise = subscribeBrowserEvents((event) => {
    if (epoch === subscriptionEpoch) useBrowserStore.getState().applyBrowserEvent(event);
  })
    .then((unsub) => {
      if (epoch !== subscriptionEpoch) {
        unsub();
        return;
      }
      unsubscribeFn = unsub;
    })
    .catch((err) => {
      if (epoch === subscriptionEpoch) subscriptionPromise = null;
      throw err;
    });
  return subscriptionPromise;
}

export function teardownBrowserEventSubscription(): void {
  subscriptionEpoch += 1;
  unsubscribeFn?.();
  unsubscribeFn = null;
  subscriptionPromise = null;
}
