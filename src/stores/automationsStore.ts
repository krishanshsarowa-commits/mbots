import { create } from 'zustand';
import { useScheduleCounts } from './scheduleCounts';
import { useChatStore } from './chatStore';
import { useBotActivityStore } from './botActivityStore';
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
} from '../lib/automationApi';
import {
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

let snapshotVersion = 0;
let loadVersion = 0;
let autostartVersion = 0;

export const useAutomationsStore = create<AutomationsState>((set, get) => ({
  ...initialState,

  loadAutomationsData: async () => {
    const load = ++loadVersion;
    const startup = ++autostartVersion;
    const [templates, autostart] = await Promise.all([
      listStarterAutomationTemplates(),
      getAutostartStatus(),
      get().refreshBriefing(),
    ]);
    if (load !== loadVersion) return;
    set({ templates, ...(startup === autostartVersion && { autostart }), loaded: true });
  },

  refreshBriefing: async () => {
    const version = ++snapshotVersion;
    const [briefing, runs, automations] = await Promise.all([
      getMorningBriefing(24),
      listAutomationRuns(null, 40),
      listAutomations(),
    ]);
    if (version === snapshotVersion) {
      set({ briefing, runs, automations });
      useBotActivityStore.getState().syncAutomationRuns(runs);
    }
    return get().briefing ?? briefing;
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
    void get().refreshBriefing().catch(() => {});
    return saved;
  },

  toggleAutomation: async (id, enabled) => {
    const updated = await setAutomationEnabled(id, enabled);
    set((state) => ({
      automations: state.automations.map((a) => (a.id === id ? updated : a)),
    }));
    void get().refreshBriefing().catch(() => {});
    return updated;
  },

  removeAutomation: async (id) => {
    await deleteAutomation(id);
    useBotActivityStore.getState().clearAutomationActivity(id);
    set((state) => ({
      automations: state.automations.filter((a) => a.id !== id),
      runs: state.runs.filter((r) => r.automationId !== id),
    }));
    void get().refreshBriefing().catch(() => {});
  },

  triggerRunNow: async (id, detectedDefault = null) => {
    const run = await runAutomationNow(id, detectedDefault);
    // A fast completion event can arrive before the command acknowledgement.
    set((state) => state.runs.some((r) => r.id === run.id)
      ? state : { runs: [run, ...state.runs].slice(0, 50) });
    useBotActivityStore.getState().onAutomationEvent({
      kind: run.completedAt === null ? 'run_started' : 'run_updated',
      run,
    });
    return run;
  },

  stopRun: async (runId) => {
    const stopped = await stopAutomationRun(runId);
    void get().refreshBriefing().catch(() => {});
    return stopped;
  },

  markBriefingRead: async (runIds = null) => {
    await acknowledgeBriefingRuns(runIds);
    useBotActivityStore.getState().acknowledgeAutomationRuns(runIds ?? null);
    await get().refreshBriefing();
  },

  generateDigest: async (detectedDefault = null) => {
    const run = await generateMorningBriefing(detectedDefault);
    await get().refreshBriefing();
    return run;
  },

  toggleAutostart: async (enabled) => {
    const version = ++autostartVersion;
    const autostart = await setAutostartEnabled(enabled);
    if (version === autostartVersion) set({ autostart });
    return autostart;
  },

  applyAutomationEvent: (event) => {
    const run = event.run;
    if (run) {
      let accepted = false;
      set((state) => {
        const current = state.runs.find((r) => r.id === run.id);
        if (current && (current.completedAt !== null || event.kind === 'run_started')) return state;
        accepted = true;
        return { runs: [run, ...state.runs.filter((r) => r.id !== run.id)].slice(0, 50) };
      });
      if (accepted) {
        useBotActivityStore.getState().onAutomationEvent(event);
      }
      if (run.threadId && run.completedAt !== null) {
        void useChatStore.getState().refreshScheduledMessages(run.threadId).catch(() => {});
      }
    }
    void get().refreshBriefing().catch(() => {});
  },

  reset: () => {
    loadVersion += 1;
    autostartVersion += 1;
    snapshotVersion += 1;
    useBotActivityStore.getState().reset();
    set({ ...initialState });
  },
}));

useAutomationsStore.subscribe(({ automations, briefing }) => {
  useScheduleCounts.setState({
    active: automations.filter((a) => a.enabled).length,
    unread: (briefing?.runs ?? []).filter((r) => r.acknowledgedAt === null && r.completedAt !== null).length,
  });
});

let subPromise: Promise<void> | null = null;
let unsubFn: (() => void) | null = null;
let subEpoch = 0;

export function ensureAutomationEventSubscription(): Promise<void> {
  if (subPromise) return subPromise;
  const epoch = subEpoch;
  subPromise = subscribeAutomationEvents((ev) => {
    if (epoch === subEpoch) useAutomationsStore.getState().applyAutomationEvent(ev);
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
