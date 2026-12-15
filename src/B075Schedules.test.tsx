import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { resetBrowserApiState } from './lib/api';
import { listStarterAutomationTemplates } from './lib/browserAutomations';
import { useAppsStore } from './stores/appsStore';
import {
  teardownAutomationEventSubscription,
  useAutomationsStore,
} from './stores/automationsStore';
import { useBotActivityStore } from './stores/botActivityStore';
import { useBrowserStore } from './stores/browserStore';
import { useChannelsStore } from './stores/channelsStore';
import { useChatStore } from './stores/chatStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';
import { useToastStore } from './stores/toastStore';
import { useUsageStore } from './stores/usageStore';

const EXPECTED_STARTERS = [
  {
    id: 'morning-cash-check',
    name: 'Morning cash & invoice check',
    roleHint: 'cfo',
    scheduleKind: 'weekdays',
    scheduleTime: '07:30',
    scheduleDays: [],
    requiredTerms: ['cash', 'invoice', 'priorities'],
  },
  {
    id: 'daily-sales-followup',
    name: 'Daily sales pipeline digest',
    roleHint: 'sales',
    scheduleKind: 'weekdays',
    scheduleTime: '08:00',
    scheduleDays: [],
    requiredTerms: ['lead', 'follow', 'next'],
  },
  {
    id: 'weekly-portal-check',
    name: 'Weekly supplier portal check',
    roleHint: 'ops',
    scheduleKind: 'weekly',
    scheduleTime: '08:30',
    scheduleDays: [1],
    requiredTerms: ['status', 'action'],
  },
  {
    id: 'friday-exec-recap',
    name: 'Weekly executive summary',
    roleHint: 'ceo',
    scheduleKind: 'weekly',
    scheduleTime: '17:00',
    scheduleDays: [5],
    requiredTerms: ['wins', 'risk', 'next week'],
  },
  {
    id: 'support-inbox-triage',
    name: 'Support inbox triage',
    roleHint: 'support',
    scheduleKind: 'weekdays',
    scheduleTime: '09:00',
    scheduleDays: [],
    requiredTerms: ['priority', 'draft'],
    prompt:
      'Group available support requests by priority and draft replies for review. Flag missing information. Do not send replies.',
    checkInstructions: 'Identify urgent items and separate drafts from actions.',
  },
  {
    id: 'weekly-content-draft',
    name: 'Weekly content draft',
    roleHint: 'marketing',
    scheduleKind: 'weekly',
    scheduleTime: '10:00',
    scheduleDays: [1],
    requiredTerms: ['audience', 'draft'],
    prompt:
      'Review available ideas and prepare one post draft for the intended audience. Flag missing sources. Do not publish.',
    checkInstructions: 'Name the audience and provide one draft for review.',
  },
] as const;

function resetAll() {
  teardownAutomationEventSubscription();
  resetBrowserApiState();
  window.localStorage.clear();
  useBotActivityStore.getState().reset();
  useRolesStore.getState().reset();
  useMinionsStore.getState().reset();
  useChatStore.getState().reset();
  useChannelsStore.getState().reset();
  useAppsStore.getState().reset();
  useBrowserStore.getState().reset();
  useAutomationsStore.getState().reset();
  useProvidersStore.getState().reset();
  useUsageStore.getState().reset();
  useToastStore.setState({ toasts: [] });
}

describe('B.07.5 Six mini-flow starters in Schedules (Task 8)', () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('matches all six starter IDs, schedules, prompts, and finish checks verbatim', async () => {
    const templates = await listStarterAutomationTemplates();
    expect(templates).toHaveLength(6);
    for (let i = 0; i < EXPECTED_STARTERS.length; i += 1) {
      const exp = EXPECTED_STARTERS[i]!;
      const got = templates[i]!;
      expect(got.id).toBe(exp.id);
      expect(got.name).toBe(exp.name);
      expect(got.roleHint).toBe(exp.roleHint);
      expect(got.scheduleKind).toBe(exp.scheduleKind);
      expect(got.scheduleTime).toBe(exp.scheduleTime);
      expect(got.scheduleDays).toEqual(exp.scheduleDays);
      expect(got.requiredTerms).toEqual(exp.requiredTerms);
      if ('prompt' in exp) {
        expect(got.prompt).toBe(exp.prompt);
      }
      if ('checkInstructions' in exp) {
        expect(got.checkInstructions).toBe(exp.checkInstructions);
      }
    }
  });

  it('opens all six starter cards into prefilled editor, restores focus on Escape without saving, opens blank on New automation, and filters All/Active/Paused', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();
    const supportBot = await useMinionsStore.getState().hireMinion({
      name: 'Pip',
      roleId: 'support',
      characterId: 'mochi',
      paletteId: 'sky',
    });
    const salesBot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'mint',
    });
    useMinionsStore.getState().selectMinion(salesBot.id);

    render(<App />);
    await screen.findByRole('textbox', { name: /message bramble/i });

    fireEvent.click(screen.getByRole('button', { name: /schedules — open automations/i }));
    const schedMain = await screen.findByRole('main', { name: /scheduled automations/i });

    // All 6 starters render as single button cards; open every one, check prefilled fields, Escape restores focus and saves nothing
    for (const exp of EXPECTED_STARTERS) {
      const cardBtn = await within(schedMain).findByRole('button', {
        name: new RegExp(exp.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      });
      cardBtn.focus();
      fireEvent.click(cardBtn);

      const modal = await screen.findByRole('dialog', { name: /schedule an automation/i });
      expect((within(modal).getByLabelText(/name/i) as HTMLInputElement).value).toBe(exp.name);
      expect((within(modal).getByLabelText(/local time/i) as HTMLInputElement).value).toBe(
        exp.scheduleTime,
      );
      expect(
        (within(modal).getByLabelText(/must cover these topics/i) as HTMLInputElement).value,
      ).toBe(exp.requiredTerms.join(', '));
      if ('checkInstructions' in exp) {
        expect(
          (within(modal).getByLabelText(/quality check note/i) as HTMLInputElement).value,
        ).toBe(exp.checkInstructions);
      }
      // Support role hint picks supportBot automatically; missing role hint falls back cleanly
      if (exp.roleHint === 'support') {
        expect((within(modal).getByLabelText(/teammate/i) as HTMLSelectElement).value).toBe(
          supportBot.id,
        );
      }

      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /schedule an automation/i })).toBeNull();
      });
      expect(document.activeElement).toBe(cardBtn);
      expect(useAutomationsStore.getState().automations).toHaveLength(0);
    }

    // New automation opens completely blank (zero stale template state!)
    fireEvent.click(within(schedMain).getByRole('button', { name: /^New automation$/i }));
    const blankModal = await screen.findByRole('dialog', { name: /schedule an automation/i });
    expect((within(blankModal).getByLabelText(/name/i) as HTMLInputElement).value).toBe('');
    expect((within(blankModal).getByLabelText(/what should they do/i) as HTMLTextAreaElement).value).toBe('');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Deliberately save Support inbox triage -> Pause it -> verify All/Active/Paused KPI counts & filter pills!
    fireEvent.click(within(schedMain).getByRole('button', { name: /support inbox triage/i }));
    const saveModal = await screen.findByRole('dialog', { name: /schedule an automation/i });
    fireEvent.click(within(saveModal).getByRole('button', { name: /save schedule/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(useAutomationsStore.getState().automations).toHaveLength(1);

    const filterGroup = within(schedMain).getByRole('group', { name: /filter schedules/i });
    expect(within(filterGroup).getByRole('button', { name: /all\s*1/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(filterGroup).getByRole('button', { name: /active\s*1/i })).toBeTruthy();
    expect(within(filterGroup).getByRole('button', { name: /paused\s*0/i })).toBeTruthy();

    // Pause the schedule -> filter Paused shows it, filter Active hides it!
    fireEvent.click(within(schedMain).getByRole('button', { name: /^Pause$/i }));
    await waitFor(() => {
      expect(within(filterGroup).getByRole('button', { name: /paused\s*1/i })).toBeTruthy();
    });
    fireEvent.click(within(filterGroup).getByRole('button', { name: /active\s*0/i }));
    expect(within(schedMain).getByText(/no active schedules/i)).toBeTruthy();
    fireEvent.click(within(filterGroup).getByRole('button', { name: /paused\s*1/i }));
    expect(within(schedMain).getByRole('button', { name: /^Resume$/i })).toBeTruthy();
    expect(within(schedMain).getAllByText('Support inbox triage').length).toBeGreaterThanOrEqual(2);
  });
});
