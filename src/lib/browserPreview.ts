// Browser preview fallback for Minion Browser & Show Me workflows.
// Desktop Chromium CDP lifecycle and password scrubbing live in Rust (`src-tauri/src/browser.rs`).
import type {
  BrowserRuntime,
  BrowserWorkflow,
  BrowserWorkflowStep,
  DetectedBrowser,
  MinionBrowserSettings,
  MinionBrowserStatus,
  SaveWorkflowInput,
  SetBrowserSettingsInput,
  WorkflowReplayResult,
} from './api';

interface PreviewBrowserSession {
  running: boolean;
  headless: boolean;
  recording: boolean;
  currentUrl: string;
  currentTitle: string;
  profileExists: boolean;
  recordedSteps: BrowserWorkflowStep[];
  timers: ReturnType<typeof setTimeout>[];
}

const previewSessions = new Map<string, PreviewBrowserSession>();

const SENSITIVE_HINT_RE =
  /password|passcode|passwd|pwd|secret|token|api.?key|cvv|cvc|card.?number|credit.?card|ssn|otp|2fa|verification.?code/i;

export function resetBrowserPreviewSessions(): void {
  for (const sess of previewSessions.values()) {
    for (const t of sess.timers) clearTimeout(t);
  }
  previewSessions.clear();
}

function defaultSettings(minionId: string): MinionBrowserSettings {
  return {
    minionId,
    accessMode: 'off',
    headless: false,
    startUrl: '',
    updatedAt: 0,
  };
}

function statusFromSession(minionId: string, sess?: PreviewBrowserSession): MinionBrowserStatus {
  return {
    minionId,
    running: sess?.running ?? false,
    headless: sess?.headless ?? false,
    recording: sess?.recording ?? false,
    currentUrl: sess?.currentUrl ?? '',
    currentTitle: sess?.currentTitle ?? '',
    recordedStepsCount: sess?.recordedSteps.length ?? 0,
    profileExists: sess?.profileExists ?? false,
  };
}

function normalizeStartUrl(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  if (/^(file|chrome|javascript|data|about):/i.test(trimmed)) {
    throw new Error('Only http:// and https:// website addresses are supported.');
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function scrubStep(step: BrowserWorkflowStep, randomHexId: () => string): BrowserWorkflowStep {
  const sensitive =
    step.sensitive ||
    SENSITIVE_HINT_RE.test(step.label) ||
    SENSITIVE_HINT_RE.test(step.selector ?? '') ||
    SENSITIVE_HINT_RE.test(step.targetName ?? '');
  return {
    ...step,
    id: step.id?.trim() || randomHexId(),
    value: sensitive ? null : (step.value ?? null),
    label:
      sensitive && step.kind === 'fill'
        ? `Enter private value into "${step.targetName || 'protected field'}" (not saved)`
        : step.label.trim(),
    sensitive,
  };
}

export async function detectBrowsers(): Promise<DetectedBrowser[]> {
  return [
    { kind: 'chrome', name: 'Google Chrome', path: '/usr/bin/google-chrome' },
    { kind: 'edge', name: 'Microsoft Edge', path: '/usr/bin/microsoft-edge' },
  ];
}

export async function getMinionBrowserSettings(
  { readBrowserDb }: BrowserRuntime,
  minionId: string,
): Promise<MinionBrowserSettings> {
  return readBrowserDb().minionBrowserSettings[minionId] ?? defaultSettings(minionId);
}

export async function listAllMinionBrowserSettings({
  readBrowserDb,
}: BrowserRuntime): Promise<MinionBrowserSettings[]> {
  return Object.values(readBrowserDb().minionBrowserSettings);
}

export async function setMinionBrowserSettings(
  { readBrowserDb, writeBrowserDb }: BrowserRuntime,
  input: SetBrowserSettingsInput,
): Promise<MinionBrowserSettings> {
  const db = readBrowserDb();
  const startUrl = normalizeStartUrl(input.startUrl);
  const updated: MinionBrowserSettings = {
    minionId: input.minionId,
    accessMode: input.accessMode,
    headless: input.headless,
    startUrl,
    updatedAt: Date.now(),
  };
  writeBrowserDb({
    ...db,
    minionBrowserSettings: {
      ...db.minionBrowserSettings,
      [input.minionId]: updated,
    },
  });
  return updated;
}

export async function getMinionBrowserStatus(
  _rt: BrowserRuntime,
  minionId: string,
): Promise<MinionBrowserStatus> {
  return statusFromSession(minionId, previewSessions.get(minionId));
}

export async function listBrowserStatuses(): Promise<MinionBrowserStatus[]> {
  return Array.from(previewSessions.entries())
    .filter(([, s]) => s.running)
    .map(([id, s]) => statusFromSession(id, s));
}

export async function openMinionBrowser(
  { readBrowserDb, emitBrowserUiEvent }: BrowserRuntime,
  minionId: string,
  startUrl?: string | null,
): Promise<MinionBrowserStatus> {
  const settings = readBrowserDb().minionBrowserSettings[minionId];
  const targetUrl =
    normalizeStartUrl(startUrl || settings?.startUrl || '') || 'https://portal.northstar-supply.example/orders';
  const prev = previewSessions.get(minionId);
  const sess: PreviewBrowserSession = {
    running: true,
    headless: false,
    recording: prev?.recording ?? false,
    currentUrl: targetUrl,
    currentTitle: targetUrl.includes('northstar')
      ? 'Northstar Supplier Portal — Pending Orders'
      : new URL(targetUrl).hostname,
    profileExists: true,
    recordedSteps: prev?.recordedSteps ?? [],
    timers: prev?.timers ?? [],
  };
  previewSessions.set(minionId, sess);
  const status = statusFromSession(minionId, sess);
  emitBrowserUiEvent({ kind: 'status', minionId, status, step: null });
  return status;
}

export async function closeMinionBrowser(
  { emitBrowserUiEvent }: BrowserRuntime,
  minionId: string,
): Promise<MinionBrowserStatus> {
  const prev = previewSessions.get(minionId);
  if (prev) {
    for (const t of prev.timers) clearTimeout(t);
    prev.running = false;
    prev.recording = false;
    prev.timers = [];
  }
  const status = statusFromSession(minionId, prev);
  emitBrowserUiEvent({ kind: 'status', minionId, status, step: null });
  return status;
}

export async function clearMinionBrowserSession(
  { emitBrowserUiEvent }: BrowserRuntime,
  minionId: string,
): Promise<MinionBrowserStatus> {
  const prev = previewSessions.get(minionId);
  if (prev) {
    for (const t of prev.timers) clearTimeout(t);
  }
  previewSessions.delete(minionId);
  const status = statusFromSession(minionId, undefined);
  emitBrowserUiEvent({ kind: 'status', minionId, status, step: null });
  return status;
}

export async function startShowMeRecording(
  { randomHexId, emitBrowserUiEvent }: BrowserRuntime,
  minionId: string,
  startUrl?: string | null,
): Promise<MinionBrowserStatus> {
  const targetUrl = normalizeStartUrl(startUrl) || 'https://portal.northstar-supply.example/orders';
  const prev = previewSessions.get(minionId);
  if (prev) {
    for (const t of prev.timers) clearTimeout(t);
  }
  const host = new URL(targetUrl).hostname;
  const sess: PreviewBrowserSession = {
    running: true,
    headless: false,
    recording: true,
    currentUrl: targetUrl,
    currentTitle: `${host} — Live Session`,
    profileExists: true,
    recordedSteps: [],
    timers: [],
  };
  previewSessions.set(minionId, sess);
  const status = statusFromSession(minionId, sess);
  emitBrowserUiEvent({ kind: 'status', minionId, status, step: null });

  const demoSteps: BrowserWorkflowStep[] = [
    {
      id: randomHexId(),
      kind: 'navigate',
      label: `Go to ${host}/orders`,
      url: targetUrl,
      sensitive: false,
    },
    {
      id: randomHexId(),
      kind: 'fill',
      label: 'Type "Pending" into "Order status"',
      selector: '#order-status',
      role: 'textbox',
      targetName: 'Order status',
      value: 'Pending',
      sensitive: false,
    },
    {
      id: randomHexId(),
      kind: 'fill',
      label: 'Enter private value into "Portal password" (not saved)',
      selector: '#portal-password',
      role: 'textbox',
      targetName: 'Portal password',
      value: null,
      sensitive: true,
    },
    {
      id: randomHexId(),
      kind: 'click',
      label: 'Click "Export weekly summary"',
      selector: 'button[data-testid="export-summary"]',
      role: 'button',
      targetName: 'Export weekly summary',
      sensitive: false,
    },
  ];

  demoSteps.forEach((step, idx) => {
    const timer = setTimeout(() => {
      if (!sess.recording) return;
      sess.recordedSteps.push(step);
      emitBrowserUiEvent({ kind: 'show_me_step', minionId, status: null, step });
    }, 35 + idx * 45);
    sess.timers.push(timer);
  });

  return status;
}

export async function stopShowMeRecording(
  { emitBrowserUiEvent }: BrowserRuntime,
  minionId: string,
): Promise<BrowserWorkflowStep[]> {
  const sess = previewSessions.get(minionId);
  if (!sess) return [];
  for (const t of sess.timers) clearTimeout(t);
  sess.timers = [];
  sess.recording = false;
  const steps = [...sess.recordedSteps];
  emitBrowserUiEvent({
    kind: 'show_me_stopped',
    minionId,
    status: statusFromSession(minionId, sess),
    step: null,
  });
  return steps;
}

export async function listBrowserWorkflows(
  { readBrowserDb }: BrowserRuntime,
  minionId: string,
): Promise<BrowserWorkflow[]> {
  return readBrowserDb()
    .browserWorkflows.filter((w) => w.minionId === minionId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listAllBrowserWorkflows({
  readBrowserDb,
}: BrowserRuntime): Promise<BrowserWorkflow[]> {
  return [...readBrowserDb().browserWorkflows].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveBrowserWorkflow(
  { readBrowserDb, writeBrowserDb, randomHexId }: BrowserRuntime,
  input: SaveWorkflowInput,
): Promise<BrowserWorkflow> {
  const name = input.name.trim();
  if (!name) throw new Error('Workflow name is required.');
  if (input.steps.length === 0) {
    throw new Error('Record or add at least one step before saving this workflow.');
  }
  const db = readBrowserDb();
  const now = Date.now();
  const startUrl = normalizeStartUrl(input.startUrl);
  const cleanSteps = input.steps.map((s) => scrubStep(s, randomHexId));

  if (input.id) {
    const existing = db.browserWorkflows.find((w) => w.id === input.id);
    if (!existing) throw new Error('Saved workflow was not found.');
    const updated: BrowserWorkflow = {
      ...existing,
      name,
      description: (input.description ?? '').trim(),
      startUrl,
      steps: cleanSteps,
      updatedAt: now,
    };
    writeBrowserDb({
      ...db,
      browserWorkflows: db.browserWorkflows.map((w) => (w.id === updated.id ? updated : w)),
    });
    return updated;
  }

  const created: BrowserWorkflow = {
    id: randomHexId(),
    minionId: input.minionId,
    name,
    description: (input.description ?? '').trim(),
    startUrl,
    steps: cleanSteps,
    lastRunAt: null,
    createdAt: now,
    updatedAt: now,
  };
  writeBrowserDb({
    ...db,
    browserWorkflows: [created, ...db.browserWorkflows],
  });
  return created;
}

export async function deleteBrowserWorkflow(
  { readBrowserDb, writeBrowserDb }: BrowserRuntime,
  id: string,
): Promise<void> {
  const db = readBrowserDb();
  writeBrowserDb({
    ...db,
    browserWorkflows: db.browserWorkflows.filter((w) => w.id !== id),
  });
}

export async function runBrowserWorkflow(
  { readBrowserDb, writeBrowserDb, emitBrowserUiEvent }: BrowserRuntime,
  workflowId: string,
): Promise<WorkflowReplayResult> {
  const db = readBrowserDb();
  const wf = db.browserWorkflows.find((w) => w.id === workflowId);
  if (!wf) throw new Error('Saved workflow was not found.');
  const now = Date.now();
  const skipped = wf.steps.filter((s) => s.sensitive).length;
  const executed = wf.steps.length - skipped;
  const finalUrl = wf.startUrl || 'https://portal.northstar-supply.example/orders';
  const finalTitle = `${new URL(finalUrl).hostname} — Updated`;

  const sess: PreviewBrowserSession = {
    running: true,
    headless: false,
    recording: false,
    currentUrl: finalUrl,
    currentTitle: finalTitle,
    profileExists: true,
    recordedSteps: [],
    timers: [],
  };
  previewSessions.set(wf.minionId, sess);
  emitBrowserUiEvent({
    kind: 'status',
    minionId: wf.minionId,
    status: statusFromSession(wf.minionId, sess),
    step: null,
  });

  writeBrowserDb({
    ...db,
    browserWorkflows: db.browserWorkflows.map((w) =>
      w.id === wf.id ? { ...w, lastRunAt: now } : w,
    ),
  });

  return {
    workflowId: wf.id,
    workflowName: wf.name,
    stepsExecuted: executed,
    skippedSensitiveSteps: skipped,
    finalUrl,
    finalTitle,
    summary:
      skipped > 0
        ? `Completed ${executed} step(s) on '${finalTitle}'. Skipped ${skipped} private field(s) safely.`
        : `Completed ${executed} step(s) on '${finalTitle}'.`,
    screenshotDataUrl: null,
  };
}
