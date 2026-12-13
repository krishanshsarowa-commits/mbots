import { create } from 'zustand';
import {
  acknowledgeBriefingRuns,
  deleteAutomation,
  generateMorningBriefing,
  getAutostartStatus,
  getMorningBriefing,
  listAutomationRuns,
  listAutomations,
  listStarterAutomationTemplates,
  runAutomationNow,
  saveAutomation,
  setAutomationEnabled,
  setAutostartEnabled,
  stopAutomationRun,
  subscribeAutomationEvents,
  type Automation,
  type AutomationRun,
  type AutomationUiEvent,
  type AutostartStatus,
  type CliProviderId,
  type MorningBriefingSnapshot,
  type SaveAutomationInput,
  type StarterAutomationTemplate,
} from '../lib/api';

interface AutomationsState {
  templates: StarterAutomationTemplate[];
  automations: Automation[];
  runs: AutomationRun[];
  briefing: MorningBriefingSnapshot | null;
  autostart: AutostartStatus;
  loaded: boolean;

  loadAutomationsData: () => Promise<void>;
  refreshBriefing: () => Promise<MorningBriefingSnapshot>;
  saveAutomationItem: (input: SaveAutomationInput) => Promise<Automation>;
  toggleAutomation: (id: string, enabled: boolean) => Promise<Automation>;
  removeAutomation: (id: string) => Promise<void>;
  triggerRunNow: (id: string, detectedDefault?: CliProviderId | null) => Promise<AutomationRun>;
  stopRun: (runId: string) => Promise<boolean>;
  markBriefingRead: (runIds?: string[] | null) => Promise<void>;
  generateDigest: (detectedDefault?: CliProviderId | null) => Promise<AutomationRun>;
  toggleAutostart: (enabled: boolean) => Promise<AutostartStatus>;
  applyAutomationEvent: (event: AutomationUiEvent) => void;
  reset: () => void;
}

const initialState = {
  templates: [] as StarterAutomationTemplate[],
  automations: [] as Automation[],
  runs: [] as AutomationRun[],
  briefing: null as MorningBriefingSnapshot | null,
  autostart: {
    supported: false,
    enabled: false,
    note: '',
  } as AutostartStatus,
  loaded: false,
};

export const useAutomationsStore = create<AutomationsState>((set, get) => ({
  ...initialState,

  loadAutomationsData: async () => {
    const [templates, automations, runs, briefing, autostart] = await Promise.all([
      listStarterAutomationTemplates(),
      listAutomations(),
      listAutomationRuns(null, 40),
      getMorningBriefing(24),
      getAutostartStatus(),
    ]);
    set({
      templates,
      automations,
      runs,
      briefing,
      autostart,
      loaded: true,
    });
  },

  refreshBriefing: async () => {
    const [briefing, runs, automations] = await Promise.all([
      getMorningBriefing(24),
      listAutomationRuns(null, 40),
      listAutomations(),
    ]);
    set({ briefing, runs, automations });
    return briefing;
  },

  saveAutomationItem: async (input) => {
    const saved = await saveAutomation(input);
    set((state) => {
      const exists = state.automations.some((a) => a.id === saved.id);
      return {
        automations: exists
          ? state.automations.map((a) => (a.id === saved.id ? saved : a))
          : [saved, ...state.automations],
      };
    });
    return saved;
  },

  toggleAutomation: async (id, enabled) => {
    const updated = await setAutomationEnabled(id, enabled);
    set((state) => ({
      automations: state.automations.map((a) => (a.id === id ? updated : a)),
    }));
    return updated;
  },

  removeAutomation: async (id) => {
    await deleteAutomation(id);
    set((state) => ({
      automations: state.automations.filter((a) => a.id !== id),
      runs: state.runs.filter((r) => r.automationId !== id),
    }));
    void get().refreshBriefing().catch(() => {});
  },

  triggerRunNow: async (id, detectedDefault = null) => {
    const run = await runAutomationNow(id, detectedDefault);
    set((state) => ({
      runs: [run, ...state.runs.filter((r) => r.id !== run.id)].slice(0, 50),
    }));
    return run;
  },

  stopRun: async (runId) => {
    const stopped = await stopAutomationRun(runId);
    void get().refreshBriefing().catch(() => {});
    return stopped;
  },

  markBriefingRead: async (runIds = null) => {
    await acknowledgeBriefingRuns(runIds);
    await get().refreshBriefing();
  },

  generateDigest: async (detectedDefault = null) => {
    const run = await generateMorningBriefing(detectedDefault);
    await get().refreshBriefing();
    return run;
  },

  toggleAutostart: async (enabled) => {
    const autostart = await setAutostartEnabled(enabled);
    set({ autostart });
    return autostart;
  },

  applyAutomationEvent: (event) => {
    const run = event.run;
    if (run) {
      set((state) => ({
        runs: [run, ...state.runs.filter((r) => r.id !== run.id)].slice(0, 50),
      }));
    }
    void get().refreshBriefing().catch(() => {});
  },

  reset: () => set({ ...initialState }),
}));

let subPromise: Promise<void> | null = null;
let unsubFn: (() => void) | null = null;
let subEpoch = 0;

export function ensureAutomationEventSubscription(): Promise<void> {
  if (subPromise) return subPromise;
  const epoch = subEpoch;
  subPromise = subscribeAutomationEvents((ev) => {
    useAutomationsStore.getState().applyAutomationEvent(ev);
  })
    .then((unsub) => {
      if (epoch !== subEpoch) {
        unsub();
        return;
      }
      unsubFn = unsub;
    })
    .catch((err) => {
      if (epoch === subEpoch) subPromise = null;
      throw err;
    });
  return subPromise;
}

export function teardownAutomationEventSubscription(): void {
  subEpoch += 1;
  unsubFn?.();
  unsubFn = null;
  subPromise = null;
}
