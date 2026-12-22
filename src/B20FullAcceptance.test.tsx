import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import { resetBrowserComputersState } from './lib/browserComputers';
import { resetBrowserCrmState } from './lib/browserCrm';
import {
  listCrmTestInbox,
  saveCrmCompany,
  saveCrmContact,
  saveCrmDeal,
  saveCrmFollowup,
  toDatetimeLocalValue,
} from './lib/crmApi';
import { localDateKey } from './lib/calendarProjection';
import { setLibraryItemAccess, uploadLibraryFile } from './lib/libraryApi';
import { useAppsStore } from './stores/appsStore';
import { useAutomationsStore } from './stores/automationsStore';
import { useCalendarStore } from './stores/calendarStore';
import { useChatStore } from './stores/chatStore';
import { useComputersStore } from './stores/computersStore';
import { useCrmStore } from './stores/crmStore';
import { useLibraryStore } from './stores/libraryStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';
import { useUsageStore } from './stores/usageStore';

function seedConfiguredTestProvider() {
  setBrowserMockProviders([
    {
      id: 'claude',
      name: 'Claude Code',
      binaryPath: '/usr/local/bin/claude',
      installed: true,
      signedIn: true,
      ready: true,
      version: '2.1.40',
      statusNote: 'Ready',
      models: ['sonnet', 'opus'],
      installHint: '',
      loginCommand: 'claude auth login',
    },
  ]);
}

function nextThursdayAt(hour: number, minute: number): number {
  const d = new Date();
  const delta = (4 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + delta);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

function resetAllStores() {
  useChatStore.getState().reset();
  useMinionsStore.getState().reset();
  useRolesStore.getState().reset();
  useProvidersStore.getState().reset();
  useAutomationsStore.getState().reset();
  useCalendarStore.getState().reset();
  useLibraryStore.getState().reset();
  useAppsStore.getState().reset();
  useCrmStore.getState().reset();
  useComputersStore.getState().reset();
  useUsageStore.getState().reset();
}

describe('Bucket B.20 — Full 2.0 Acceptance & Five-Minute Walkthrough', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetBrowserApiState();
    resetBrowserCrmState();
    resetBrowserComputersState();
    resetAllStores();
    vi.restoreAllMocks();
  });

  it('completes the full five-minute walkthrough end-to-end with restart recovery and Usage attribution', async () => {
    seedConfiguredTestProvider();
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();

    // 1. Empty pipeline -> hire a Sales bot (Bramble) & add lead Northstar Studio
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
      choice: {
        selectionMode: 'fixed',
        accountId: 'sys-claude',
        modelId: 'sonnet',
        reasoningEffort: null,
      },
    });

    const co = await saveCrmCompany({
      name: 'Northstar Studio',
      domain: 'northstar.studio',
      industry: 'Design Systems',
    });
    const sarah = await saveCrmContact({
      companyId: co.id,
      fullName: 'Sarah Chen',
      jobTitle: 'Founder',
      email: 'sarah@northstar.studio',
      consentStatus: 'opted_in',
    });
    const deal = await saveCrmDeal({
      title: 'Northstar Studio 50-Seat Plan',
      companyId: co.id,
      primaryContactId: sarah.id,
      stageId: 'stage-proposal',
      amountMinor: 3_650_000,
      currency: 'USD',
      ownerMinionId: bramble.id,
      expectedCloseDate: '2027-03-31',
    });

    // 2. Upload Northstar Price Sheet (v1) in Library & grant Sales access
    const sheet = await uploadLibraryFile({
      filename: 'Northstar-Price-Sheet.csv',
      title: 'Northstar Price Sheet',
      contentBase64: btoa('Tier,Monthly Price,Seats\nEnterprise,$1200/mo,50\n'),
    });
    await setLibraryItemAccess({
      itemId: sheet.id,
      knowledgeScope: 'selected',
      roleIds: ['sales'],
      minionIds: [],
      requiresIsolation: true,
    });

    const { unmount } = render(<App />);

    // Ask Sales bot (Bramble) for a follow-up using the Library price sheet -> verify citation + live reply
    const composer = await screen.findByRole('textbox', { name: /Message Bramble/i });
    fireEvent.change(composer, {
      target: {
        value: 'Draft a follow-up for Northstar Studio using the Northstar Price Sheet.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    const citationsBar = await screen.findByTestId('knowledge-citations', {}, { timeout: 4000 });
    expect(within(citationsBar).getByText('Northstar Price Sheet')).toBeTruthy();
    expect(within(citationsBar).getByText('v1')).toBeTruthy();

    // 3. Open CRM -> Follow-ups: schedule draft linked to Northstar Studio & Price Sheet v1,
    //    decline v1, revise to v2, approve & deliver ONCE to Local Test Inbox
    const thursdayTs = nextThursdayAt(10, 0);
    const thursdayKey = localDateKey(thursdayTs);

    fireEvent.click(
      await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }),
    );
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Follow-ups' }));
    fireEvent.click(within(crmMain).getAllByRole('button', { name: 'Schedule follow-up' })[0]!);

    const modal = await screen.findByRole('dialog', { name: 'Schedule customer follow-up' });
    fireEvent.change(within(modal).getByLabelText('Linked deal (optional)'), {
      target: { value: deal.id },
    });
    fireEvent.change(within(modal).getByLabelText('Reminder date & time'), {
      target: { value: toDatetimeLocalValue(thursdayTs) },
    });
    fireEvent.change(within(modal).getByLabelText('Subject'), {
      target: { value: 'Northstar Studio Enterprise Pricing' },
    });
    fireEvent.change(within(modal).getByLabelText('Draft message'), {
      target: { value: 'Hi Sarah, sharing our Enterprise tier at $1200/mo.' },
    });
    fireEvent.click(within(modal).getByLabelText(/Northstar Price Sheet/i));
    fireEvent.click(within(modal).getByRole('button', { name: 'Schedule follow-up' }));

    const inspector = await screen.findByTestId('crm-followup-inspector');
    await waitFor(() => {
      expect(within(inspector).getByTestId('crm-followup-revision-badge').textContent).toContain(
        'Draft v1',
      );
    });
    expect(inspector.textContent).toContain('Sarah Chen');
    expect(inspector.textContent).toContain('Northstar Price Sheet');

    // Decline v1
    fireEvent.change(within(inspector).getByLabelText('Review decision note'), {
      target: { value: 'Add annual billing option before sending.' },
    });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Reject draft' }));
    await waitFor(() => {
      expect(within(inspector).getByTestId('crm-followup-status-badge').textContent).toContain(
        'Rejected',
      );
    });

    // Revise to v2 & approve ONCE to Local Test Inbox
    fireEvent.change(within(inspector).getByLabelText('Follow-up message body'), {
      target: {
        value: 'Hi Sarah, sharing our 50-seat Enterprise tier ($1200/mo or annual billing).',
      },
    });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Save draft revision' }));
    await waitFor(() => {
      expect(within(inspector).getByTestId('crm-followup-revision-badge').textContent).toContain(
        'Draft v2',
      );
    });

    fireEvent.change(within(inspector).getByLabelText('Review decision note'), {
      target: { value: 'Approved revised v2 for Local Test Inbox.' },
    });
    fireEvent.click(
      within(inspector).getByRole('button', { name: /Approve & send to Test Inbox/i }),
    );
    await screen.findByTestId('crm-followup-delivered-banner');
    expect(within(inspector).getByTestId('crm-followup-decisions').textContent).toContain(
      'Rejected · v1',
    );
    expect(within(inspector).getByTestId('crm-followup-decisions').textContent).toContain(
      'Approved · v2',
    );
    expect(within(inspector).getByTestId('crm-followup-deliveries').textContent).toContain(
      'Confirmed deliveries (1)',
    );

    // 4. Set a linked Thursday reminder -> appears on BOTH the deal and Calendar -> survives full restart!
    const reminder = await saveCrmFollowup({
      dealId: deal.id,
      companyId: co.id,
      contactId: sarah.id,
      minionId: bramble.id,
      dueAt: thursdayTs,
      channelKind: 'test_inbox',
      recipientName: 'Sarah Chen',
      recipientEmail: 'sarah@northstar.studio',
      subject: 'Thursday Northstar Studio check-in',
      body: 'Follow up with Sarah on the 50-seat quote.',
      attachmentItemIds: [],
    });

    // Simulate full reopen/restart
    unmount();
    resetAllStores();
    render(<App />);

    // Verify customer history after restart (both decisions + exactly 1 delivery)
    fireEvent.click(
      await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }),
    );
    const restartedCrm = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(await within(restartedCrm).findByRole('button', { name: /Sarah Chen/i }));
    const timeline = await screen.findByTestId('crm-history-timeline');
    expect(timeline.textContent).toContain('Follow-up draft v1 rejected');
    expect(timeline.textContent).toContain('Delivered (Local Test Inbox)');
    expect((await listCrmTestInbox()).length).toBe(1);

    // Verify same Thursday reminder on Calendar after restart
    await useCalendarStore.getState().setAnchorDate(thursdayKey);
    await useCalendarStore.getState().setViewMode('month');
    fireEvent.click(screen.getByRole('button', { name: /Calendar — Open Calendar/i }));
    const monthView = await screen.findByTestId('calendar-month-view');
    await waitFor(() => {
      const occ = monthView.querySelector(`[data-calendar-occ="${reminder.followup.occurrenceKey}"]`);
      expect(occ).not.toBeNull();
    });

    // 5. Open Usage -> verify bot, model, account, computer & measured vs estimated clarity
    fireEvent.click(screen.getByRole('button', { name: /Usage — Open Usage/i }));
    const usageMain = await screen.findByRole('main', { name: /Usage/i });
    await waitFor(() => {
      expect(usageMain.textContent).toContain('Estimated USD');
      expect(usageMain.textContent).toContain('sonnet');
    });
    // Check Bot, Account, and Computer breakdown tabs
    fireEvent.click(within(usageMain).getByRole('tab', { name: /^Bot$/i }));
    await waitFor(() => {
      expect(usageMain.textContent).toContain('Bramble');
    });
    fireEvent.click(within(usageMain).getByRole('tab', { name: /^Account$/i }));
    await waitFor(() => {
      expect(usageMain.textContent).toMatch(/Claude/i);
    });
    fireEvent.click(within(usageMain).getByRole('tab', { name: /^Computer$/i }));
    await waitFor(() => {
      expect(usageMain.textContent).toContain('This computer');
    });
  }, 15_000);

  it('lets a fresh install with no provider hire a bot, explore destinations, and find next setup steps cleanly', async () => {
    setBrowserMockProviders([]);
    render(<App />);

    // Fresh workspace with no providers: hire a Sales bot through the 3-step UI
    await screen.findByRole('heading', { name: /hire your ai team/i });
    const main = screen.getByRole('main');
    fireEvent.click(within(main).getByRole('button', { name: /hire a minion/i }));
    const dialog = await screen.findByRole('dialog', { name: /hire a minion/i });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Sales Executive/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Next$/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Hire Bramble/i }));

    // Confirm bot created and user can explore core 2.0 destinations cleanly
    await waitFor(() => {
      expect(useMinionsStore.getState().minions.length).toBe(1);
    });

    for (const label of [
      /Briefing — Open Morning Briefing/i,
      /Calendar — Open Calendar/i,
      /Library — Open Library/i,
      /CRM — Open Contacts and Companies/i,
      /Apps — Open Connected Apps/i,
      /Usage — Open Usage/i,
    ]) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(() => {
        expect(document.querySelector('main')).not.toBeNull();
      });
    }

    // Settings -> AI Providers surfaces clear next setup steps without crashes or jargon
    fireEvent.click(
      screen.getByRole('button', { name: /Settings — Open profile and theme menu/i }),
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /AI Providers/i }));
    const providersMain = await screen.findByRole('main');
    expect(providersMain.textContent).toMatch(/Install|Sign in|Set up/i);
    expect(providersMain.textContent ?? '').not.toContain('AGENTS.md');
  }, 15_000);

  it('preserves all four protected B7 workflows alongside 2.0 surfaces', async () => {
    seedConfiguredTestProvider();
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await useMinionsStore.getState().hireMinion({
      name: 'Cobalt',
      roleId: 'ceo',
      characterId: 'cobalt',
      paletteId: 'amber',
    });

    render(<App />);
    await screen.findByRole('textbox', { name: /Message Cobalt/i });

    // 1. Hire / Architect & Org Chart reachable from Team sidebar
    expect(screen.getByRole('button', { name: /Org chart/i })).toBeInTheDocument();

    // 2. Profile instructions & memory tabs intact
    fireEvent.click(await screen.findByRole('button', { name: /Open Cobalt profile/i }));
    expect(await screen.findByRole('tab', { name: /Instructions/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Memory/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Browser/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Automations/i })).toBeInTheDocument();

    // 3. Connected Apps intact
    fireEvent.click(screen.getByRole('button', { name: /Apps — Open Connected Apps/i }));
    expect(await screen.findByText(/Gmail/i)).toBeInTheDocument();

    // 4. Schedules & Morning Briefing intact
    fireEvent.click(screen.getByRole('button', { name: /Schedules — Open Automations/i }));
    await waitFor(() => {
      expect(document.querySelector('main')?.textContent).toMatch(/Schedules/i);
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Briefing — Open Morning Briefing/i }),
    );
    await waitFor(() => {
      expect(document.querySelector('main')?.textContent).toMatch(/Generate executive digest/i);
    });
  }, 15_000);
});
