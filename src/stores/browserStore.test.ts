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
});
