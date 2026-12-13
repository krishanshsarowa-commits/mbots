import { beforeEach, describe, expect, it } from 'vitest';
import { resetBrowserApiState } from '../lib/api';
import { useBrowserStore } from './browserStore';

describe('browserStore', () => {
  beforeEach(() => {
    resetBrowserApiState();
    useBrowserStore.getState().reset();
  });

  it('persists browser settings, scrubs passwords on workflow save, and updates live steps', async () => {
    await useBrowserStore.getState().loadBrowserData();
    expect(useBrowserStore.getState().detectedBrowsers.length).toBeGreaterThan(0);

    const saved = await useBrowserStore.getState().updateSettings({
      minionId: 'm1',
      accessMode: 'interactive',
      headless: true,
      startUrl: 'portal.example.com',
    });
    expect(saved.accessMode).toBe('interactive');
    expect(saved.headless).toBe(true);
    expect(saved.startUrl).toBe('https://portal.example.com');

    const wf = await useBrowserStore.getState().saveWorkflow({
      minionId: 'm1',
      name: 'Weekly check',
      startUrl: 'https://portal.example.com/orders',
      steps: [
        {
          id: 's1',
          kind: 'fill',
          label: 'Type secret password',
          targetName: 'Account Password',
          value: 'NeverSaveMe123!',
          sensitive: false,
        },
        {
          id: 's2',
          kind: 'click',
          label: 'Click "Export"',
          targetName: 'Export',
          sensitive: false,
        },
      ],
    });

    expect(wf.steps[0]?.sensitive).toBe(true);
    expect(wf.steps[0]?.value).toBeNull();
    expect(wf.steps[0]?.label).not.toContain('NeverSaveMe123!');
    expect(useBrowserStore.getState().workflowsByMinionId['m1']?.length).toBe(1);

    await useBrowserStore.getState().removeWorkflow('m1', wf.id);
    expect(useBrowserStore.getState().workflowsByMinionId['m1']?.length).toBe(0);
  });

  it('keeps reviewed steps isolated and clears stale replay results after editing', async () => {
    const store = useBrowserStore.getState();
    const input = {
      minionId: 'm1', name: 'Portal',
      steps: [{ id: 's1', kind: 'select' as const, label: 'Choose 1234', selector: '#cc-csc', targetName: '1234', value: '1234', sensitive: false }],
    };
    const saved = await store.saveWorkflow(input);
    expect(JSON.stringify(saved.steps)).not.toContain('1234');
    await expect(store.saveWorkflow({ ...input, minionId: 'm2', id: saved.id })).rejects.toThrow();
    await store.replayWorkflow('m1', saved.id);
    expect(useBrowserStore.getState().lastReplayByWorkflowId[saved.id]).toBeDefined();
    await store.saveWorkflow({ ...input, id: saved.id, name: 'Edited' });
    expect(useBrowserStore.getState().lastReplayByWorkflowId[saved.id]).toBeUndefined();
  });

  it('keeps steps on external close and clears them for a new recording', async () => {
    const store = useBrowserStore.getState();
    await store.startShowMe('m1');
    const step = { id: 'step', kind: 'click' as const, label: 'Filter', sensitive: false };
    store.applyBrowserEvent({ minionId: 'm1', kind: 'show_me_step', status: null, step });
    store.applyBrowserEvent({ minionId: 'm1', kind: 'show_me_stopped', status: null, step: null });
    expect(useBrowserStore.getState().statusByMinionId.m1?.recording).toBe(false);
    expect(useBrowserStore.getState().liveStepsByMinionId.m1).toContainEqual(step);
    await store.startShowMe('m1');
    expect(useBrowserStore.getState().liveStepsByMinionId.m1).toEqual([]);
    await store.stopShowMe('m1');
    await store.clearSession('m1');
    expect(useBrowserStore.getState().statusByMinionId.m1?.profileExists).toBe(false);
  });
});
