import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import {
  moveCrmDealStage,
  saveCrmCompany,
  saveCrmContact,
  saveCrmDeal,
  saveCrmFollowup,
  listCrmFollowups,
  listCrmTestInbox,
  toDatetimeLocalValue,
} from './lib/crmApi';
import { resetBrowserCrmState } from './lib/browserCrm';
import {
  replaceLibraryFile,
  setLibraryItemAccess,
  uploadLibraryFile,
} from './lib/libraryApi';
import { localDateKey } from './lib/calendarProjection';
import { useAppsStore } from './stores/appsStore';
import { useAutomationsStore } from './stores/automationsStore';
import { useCalendarStore } from './stores/calendarStore';
import { useChatStore } from './stores/chatStore';
import { useCrmStore } from './stores/crmStore';
import { useLibraryStore } from './stores/libraryStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';

function seedProviders() {
  setBrowserMockProviders([
    {
      id: 'codex',
      name: 'Codex',
      binaryPath: '/usr/local/bin/codex',
      installed: true,
      signedIn: true,
      ready: true,
      version: '0.118.0',
      statusNote: 'Ready',
      models: ['gpt-5', 'gpt-5.4-mini'],
      installHint: '',
      loginCommand: 'codex login',
    },
  ]);
}

function futureLocalTimestamp(daysAhead: number, hour: number, minute: number): number {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

describe('B.14 Automated customer follow-ups', () => {
  beforeEach(() => {
    resetBrowserApiState();
    resetBrowserCrmState();
    window.localStorage.clear();
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    useAutomationsStore.getState().reset();
    useCalendarStore.getState().reset();
    useLibraryStore.getState().reset();
    useAppsStore.getState().reset();
    useCrmStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('schedules_reschedules_checks_one_calendar_occurrence_rejects_revises_invalidates_approves_and_delivers_once_across_restart', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    const sheet = await uploadLibraryFile({
      filename: 'northstar-price-sheet.csv',
      title: 'Northstar Price Sheet',
      contentBase64: btoa('Tier,Price\nStandard,$1200\n'),
    });
    await setLibraryItemAccess({
      itemId: sheet.id,
      knowledgeScope: 'selected',
      roleIds: ['sales'],
      minionIds: [],
      requiresIsolation: true,
    });

    const co = await saveCrmCompany({ name: 'Northstar Studio', domain: 'northstar.studio' });
    const sarah = await saveCrmContact({
      companyId: co.id,
      fullName: 'Sarah Chen',
      jobTitle: 'Founder',
      email: 'sarah@northstar.studio',
      consentStatus: 'opted_in',
    });
    const deal = await saveCrmDeal({
      title: 'Northstar 50-Seat Expansion',
      companyId: co.id,
      primaryContactId: sarah.id,
      stageId: 'stage-proposal',
      amountMinor: 3_650_000,
      currency: 'USD',
      ownerMinionId: bramble.id,
      expectedCloseDate: '2027-03-31',
    });

    const firstTs = futureLocalTimestamp(2, 10, 0);
    const movedTs = futureLocalTimestamp(4, 14, 30);
    const firstDateKey = localDateKey(firstTs);
    const movedDateKey = localDateKey(movedTs);

    const { unmount } = render(<App />);
    await screen.findAllByText('Bramble');

    // Open CRM -> Follow-ups tab
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Follow-ups' }));

    // 1. Schedule a follow-up draft linked to deal, Sarah, and Northstar Price Sheet v1
    fireEvent.click(within(crmMain).getAllByRole('button', { name: 'Schedule follow-up' })[0]!);
    const modal = await screen.findByRole('dialog', { name: 'Schedule customer follow-up' });
    fireEvent.change(within(modal).getByLabelText('Linked deal (optional)'), {
      target: { value: deal.id },
    });
    fireEvent.change(within(modal).getByLabelText('Reminder date & time'), {
      target: { value: toDatetimeLocalValue(firstTs) },
    });
    fireEvent.change(within(modal).getByLabelText('Subject'), {
      target: { value: 'Northstar Studio Pricing Follow-up' },
    });
    fireEvent.change(within(modal).getByLabelText('Draft message'), {
      target: { value: 'Hi Sarah, sharing our standard tier pricing sheet.' },
    });
    fireEvent.click(within(modal).getByLabelText(/Northstar Price Sheet/i));
    fireEvent.click(within(modal).getByRole('button', { name: 'Schedule follow-up' }));

    const inspector = await screen.findByTestId('crm-followup-inspector');
    await waitFor(() => {
      expect(within(inspector).getByTestId('crm-followup-revision-badge').textContent).toContain(
        'Draft v1',
      );
    });

    // 2. Reschedule the date ONCE in place
    fireEvent.change(within(inspector).getByLabelText('Follow-up reminder date and time'), {
      target: { value: toDatetimeLocalValue(movedTs) },
    });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Change date' }));

    await waitFor(async () => {
      const page = await listCrmFollowups({});
      expect(page.items.length).toBe(1);
      expect(localDateKey(page.items[0]!.dueAt)).toBe(movedDateKey);
    });

    // 3. Check Calendar: EXACTLY ONE occurrence on the new date and ZERO on the old date
    await useCalendarStore.getState().setAnchorDate(movedDateKey);
    await useCalendarStore.getState().setViewMode('month');
    fireEvent.click(within(inspector).getByRole('button', { name: 'View on Calendar' }));
    const monthView = await screen.findByTestId('calendar-month-view');

    await waitFor(() => {
      const followupBtns = Array.from(
        monthView.querySelectorAll<HTMLElement>('[data-calendar-occ^="followup:"]'),
      );
      expect(followupBtns.length).toBe(1);
    });
    const oldCell = monthView.querySelector<HTMLElement>(`[data-calendar-day="${firstDateKey}"]`);
    if (oldCell) {
      expect(oldCell.querySelectorAll('[data-calendar-occ^="followup:"]').length).toBe(0);
    }
    const newCell = monthView.querySelector<HTMLElement>(`[data-calendar-day="${movedDateKey}"]`);
    expect(newCell?.querySelectorAll('[data-calendar-occ^="followup:"]').length).toBe(1);

    // Click the occurrence on Calendar -> jump straight back to CRM review inspector!
    const calOccBtn = newCell!.querySelector<HTMLButtonElement>('[data-calendar-occ^="followup:"]')!;
    fireEvent.click(calOccBtn);
    const calInspector = await screen.findByTestId('calendar-occurrence-inspector');
    fireEvent.click(within(calInspector).getByRole('button', { name: 'Review follow-up in CRM' }));

    const reviewInspector = await screen.findByTestId('crm-followup-inspector');
    await waitFor(() => {
      expect(within(reviewInspector).getByTestId('crm-followup-revision-badge').textContent).toContain(
        'Draft v1',
      );
    });

    // 4. Reject draft v1 with note -> verify Decisions (1) & Deliveries (0)
    fireEvent.change(within(reviewInspector).getByLabelText('Review decision note'), {
      target: { value: 'Include the 50-seat volume discount before sending.' },
    });
    fireEvent.click(within(reviewInspector).getByRole('button', { name: 'Reject draft' }));

    await waitFor(() => {
      expect(within(reviewInspector).getByTestId('crm-followup-status-badge').textContent).toContain(
        'Rejected',
      );
      expect(within(reviewInspector).getByTestId('crm-followup-decisions').textContent).toContain(
        'Rejected · v1',
      );
      expect(within(reviewInspector).getByTestId('crm-followup-deliveries').textContent).toContain(
        'Confirmed deliveries (0)',
      );
    });

    // 5. Revise draft to v2 -> approve only -> edit to v3 and confirm prior approval is cleared!
    fireEvent.change(within(reviewInspector).getByLabelText('Follow-up message body'), {
      target: { value: 'Hi Sarah, updated with 50-seat volume discount.' },
    });
    fireEvent.click(within(reviewInspector).getByRole('button', { name: 'Save draft revision' }));

    await waitFor(() => {
      expect(within(reviewInspector).getByTestId('crm-followup-revision-badge').textContent).toContain(
        'Draft v2',
      );
    });

    fireEvent.click(within(reviewInspector).getByRole('button', { name: 'Approve only' }));
    await waitFor(() => {
      expect(within(reviewInspector).getByTestId('crm-followup-status-badge').textContent).toContain(
        'Approved',
      );
    });

    fireEvent.change(within(reviewInspector).getByLabelText('Follow-up message body'), {
      target: { value: 'Hi Sarah, final 50-seat pricing summary attached.' },
    });
    fireEvent.click(within(reviewInspector).getByRole('button', { name: 'Save draft revision' }));

    await waitFor(() => {
      expect(within(reviewInspector).getByTestId('crm-followup-revision-badge').textContent).toContain(
        'Draft v3',
      );
      expect(within(reviewInspector).getByTestId('crm-followup-decisions').textContent).toContain(
        'Approval cleared · v3',
      );
    });

    // 6. Replace Library file to v2 -> stale attachment banner blocks send until refreshed!
    await replaceLibraryFile({
      itemId: sheet.id,
      filename: 'northstar-price-sheet.csv',
      contentBase64: btoa('Tier,Price\nEnterprise,$1050\n'),
      changeNote: '50-seat volume tier',
    });
    await useCrmStore.getState().refreshAll();

    await screen.findByTestId('crm-followup-stale-banner');
    const sendBtnBlocked = within(reviewInspector).getByRole('button', {
      name: /Approve & send to Test Inbox/i,
    }) as HTMLButtonElement;
    expect(sendBtnBlocked.disabled).toBe(true);

    // Refresh to v2 (Draft v4) -> approve & deliver ONCE to Local Test Inbox!
    fireEvent.click(
      within(reviewInspector).getByRole('button', { name: 'Refresh to latest version' }),
    );
    await waitFor(() => {
      expect(within(reviewInspector).getByTestId('crm-followup-revision-badge').textContent).toContain(
        'Draft v4',
      );
      expect(screen.queryByTestId('crm-followup-stale-banner')).toBeNull();
    });

    fireEvent.change(within(reviewInspector).getByLabelText('Review decision note'), {
      target: { value: 'Approved v2 price sheet for Test Inbox delivery.' },
    });
    fireEvent.click(
      within(reviewInspector).getByRole('button', { name: /Approve & send to Test Inbox/i }),
    );

    await screen.findByTestId('crm-followup-delivered-banner');
    expect(within(reviewInspector).getByTestId('crm-followup-deliveries').textContent).toContain(
      'Confirmed deliveries (1)',
    );
    expect(within(reviewInspector).getByTestId('crm-followup-deliveries').textContent).toContain(
      'Northstar Price Sheet (v2)',
    );

    // Open Local Test Inbox modal -> verify exactly 1 delivery recorded
    fireEvent.click(within(reviewInspector).getByRole('button', { name: 'View in Test Inbox' }));
    const inboxModal = await screen.findByTestId('crm-test-inbox-modal');
    expect(inboxModal.querySelectorAll('[data-test-inbox-delivery]').length).toBe(1);
    expect(inboxModal.textContent).toContain('Northstar Studio Pricing Follow-up');
    expect(inboxModal.textContent).toContain('Northstar Price Sheet');
    fireEvent.click(within(inboxModal).getByRole('button', { name: 'Close' }));

    // 7. Simulated full restart -> verify persistence across follow-ups, Test Inbox & Customer History!
    unmount();
    useCrmStore.getState().reset();
    useCalendarStore.getState().reset();

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const restartedMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });

    // Open Sarah's Contact Profile -> check separate Decisions & 1 Delivery in Customer History
    fireEvent.click(await within(restartedMain).findByRole('button', { name: /Sarah Chen/i }));
    const timeline = await screen.findByTestId('crm-history-timeline');
    expect(timeline.textContent).toContain('Follow-up draft v1 rejected');
    expect(timeline.textContent).toContain('Approval invalidated after draft edit');
    expect(timeline.textContent).toContain('Delivered (Local Test Inbox)');

    const inboxAfterRestart = await listCrmTestInbox();
    expect(inboxAfterRestart.length).toBe(1);
    expect(inboxAfterRestart[0]!.draftRevision).toBe(4);
  });

  it('stops_future_followups_when_lead_opts_out_or_deal_closes_and_renders_plain_english_empty_state', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    // Check plain-English empty state first
    const { unmount } = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Follow-ups' }));
    const emptyBox = await screen.findByTestId('crm-followups-empty');
    expect(emptyBox.textContent).toContain('No follow-ups scheduled yet');
    expect(crmMain.textContent ?? '').not.toMatch(/\b(CLI|JSON|SQL|sqlite|slug|AGENTS\.md)\b/i);
    unmount();

    const co = await saveCrmCompany({ name: 'Acme Labs', domain: 'acmelabs.io' });
    const sarah = await saveCrmContact({
      companyId: co.id,
      fullName: 'Sarah Optout',
      email: 'sarah@acmelabs.io',
      consentStatus: 'opted_in',
    });
    const marcus = await saveCrmContact({
      companyId: co.id,
      fullName: 'Marcus Dealclose',
      email: 'marcus@acmelabs.io',
      consentStatus: 'opted_in',
    });
    const dealA = await saveCrmDeal({
      title: 'Acme Starter',
      companyId: co.id,
      primaryContactId: sarah.id,
      stageId: 'stage-qualified',
      amountMinor: 1_200_000,
      currency: 'USD',
      ownerMinionId: bramble.id,
    });
    const dealB = await saveCrmDeal({
      title: 'Acme Enterprise',
      companyId: co.id,
      primaryContactId: marcus.id,
      stageId: 'stage-negotiation',
      amountMinor: 4_800_000,
      currency: 'USD',
      ownerMinionId: bramble.id,
    });

    const f1 = await saveCrmFollowup({
      dealId: dealA.id,
      contactId: sarah.id,
      dueAt: futureLocalTimestamp(3, 9, 0),
      recipientName: sarah.fullName,
      recipientEmail: sarah.email!,
      subject: 'Checking in on Acme Starter',
      body: 'Hi Sarah, wanted to check in.',
    });
    const f2 = await saveCrmFollowup({
      dealId: dealB.id,
      contactId: marcus.id,
      dueAt: futureLocalTimestamp(3, 11, 0),
      recipientName: marcus.fullName,
      recipientEmail: marcus.email!,
      subject: 'Final contract review',
      body: 'Hi Marcus, ready to sign.',
    });

    // 1. Lead opts out -> active follow-up stops immediately!
    await saveCrmContact({
      id: sarah.id,
      companyId: co.id,
      fullName: sarah.fullName,
      email: sarah.email,
      consentStatus: 'opted_out',
    });
    // 2. Deal closes (Won) -> active follow-up stops immediately!
    await moveCrmDealStage({ dealId: dealB.id, stageId: 'stage-won', closeReason: 'Signed' });

    const all = await listCrmFollowups({ includeTerminal: true });
    const afterF1 = all.items.find((x) => x.id === f1.followup.id)!;
    const afterF2 = all.items.find((x) => x.id === f2.followup.id)!;
    expect(afterF1.status).toBe('stopped');
    expect(afterF1.stoppedReason.toLowerCase()).toContain('opted out');
    expect(afterF2.status).toBe('stopped');
    expect(afterF2.stoppedReason.toLowerCase()).toContain('closed');

    // Scheduling a brand new follow-up for opted-out Sarah or closed dealB is rejected!
    await expect(
      saveCrmFollowup({
        contactId: sarah.id,
        dueAt: futureLocalTimestamp(5, 9, 0),
        recipientEmail: sarah.email!,
        subject: 'Blocked outreach',
        body: 'Should fail.',
      }),
    ).rejects.toThrow(/opted out/i);
    await expect(
      saveCrmFollowup({
        dealId: dealB.id,
        contactId: marcus.id,
        dueAt: futureLocalTimestamp(5, 9, 0),
        recipientEmail: marcus.email!,
        subject: 'Blocked closed deal outreach',
        body: 'Should fail.',
      }),
    ).rejects.toThrow(/closed deal/i);
  });
});
