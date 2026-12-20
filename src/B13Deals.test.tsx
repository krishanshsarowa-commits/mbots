import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  browserRuntime,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import {
  saveCrmCompany,
  saveCrmContact,
  saveCrmDeal,
} from './lib/crmApi';
import { resetBrowserCrmState } from './lib/browserCrm';
import { useAppsStore } from './stores/appsStore';
import { useAutomationsStore } from './stores/automationsStore';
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

describe('B.13 Leads, deals, stages and bot ownership', () => {
  beforeEach(() => {
    resetBrowserApiState();
    resetBrowserCrmState();
    window.localStorage.clear();
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    useAutomationsStore.getState().reset();
    useLibraryStore.getState().reset();
    useAppsStore.getState().reset();
    useCrmStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('assigns_sales_moves_deal_via_keyboard_edits_value_and_close_date_and_recovers_in_list_view_after_restart', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'lilac',
    });

    const co = await saveCrmCompany({ name: 'Northstar Robotics', domain: 'northstar.io' });
    const sarah = await saveCrmContact({
      companyId: co.id,
      fullName: 'Sarah Chen',
      jobTitle: 'VP Operations',
      email: 'sarah@northstar.io',
      consentStatus: 'opted_in',
    });

    const { unmount } = render(<App />);
    await screen.findAllByText('Bramble');

    // Open CRM and switch to Deals pipeline
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Deals' }));

    // 1. Create a deal assigned to Sales bot (Bramble) in Lead stage
    fireEvent.click(within(crmMain).getAllByRole('button', { name: 'New deal' })[0]!);
    const dealModal = await screen.findByTestId('crm-deal-modal');
    fireEvent.change(within(dealModal).getByLabelText('Deal title'), {
      target: { value: 'Northstar 50-Seat Expansion' },
    });
    fireEvent.change(within(dealModal).getByLabelText('Assigned bot'), {
      target: { value: bramble.id },
    });
    fireEvent.change(within(dealModal).getByLabelText('Company'), {
      target: { value: co.id },
    });
    fireEvent.change(within(dealModal).getByLabelText('Primary contact'), {
      target: { value: sarah.id },
    });
    fireEvent.change(within(dealModal).getByLabelText('Deal value'), {
      target: { value: '24000' },
    });
    fireEvent.change(within(dealModal).getByLabelText('Expected close date'), {
      target: { value: '2027-02-15' },
    });
    fireEvent.click(within(dealModal).getByRole('button', { name: 'Create deal' }));

    // Close inspector to operate directly on the Kanban board
    const inspector = await screen.findByTestId('crm-deal-inspector');
    fireEvent.click(within(inspector).getByRole('button', { name: 'Close deal inspector' }));

    const board = await screen.findByTestId('crm-deals-board');
    const leadCol = board.querySelector<HTMLElement>('[data-crm-stage-column="stage-lead"]')!;
    const dealCard = await within(leadCol).findByRole('group', {
      name: /Northstar 50-Seat Expansion/i,
    });
    const dealId = dealCard.getAttribute('data-crm-deal-card')!;
    expect(dealId).toBeTruthy();

    // 2. Move deal via keyboard (Alt+ArrowRight: Lead -> Qualified), then Move-right button (Qualified -> Proposal)
    dealCard.focus();
    fireEvent.keyDown(dealCard, { key: 'ArrowRight', altKey: true });

    await waitFor(() => {
      const qualCol = board.querySelector<HTMLElement>('[data-crm-stage-column="stage-qualified"]')!;
      expect(qualCol.querySelector(`[data-crm-deal-card="${dealId}"]`)).not.toBeNull();
    });

    const moveRightBtn = within(board).getByRole('button', {
      name: /Move Northstar 50-Seat Expansion right to Proposal/i,
    });
    fireEvent.click(moveRightBtn);

    await waitFor(() => {
      const propCol = board.querySelector<HTMLElement>('[data-crm-stage-column="stage-proposal"]')!;
      expect(propCol.querySelector(`[data-crm-deal-card="${dealId}"]`)).not.toBeNull();
    });

    // 3. Open Deal Inspector, change value ($36,500), close date (2027-03-31), and manual probability (65%)
    fireEvent.click(within(board).getByRole('button', { name: 'Northstar 50-Seat Expansion' }));
    const openInspector = await screen.findByTestId('crm-deal-inspector');
    fireEvent.change(within(openInspector).getByLabelText('Deal value'), {
      target: { value: '36500' },
    });
    fireEvent.change(within(openInspector).getByLabelText('Expected close date'), {
      target: { value: '2027-03-31' },
    });
    fireEvent.change(within(openInspector).getByLabelText('Manual probability (%)'), {
      target: { value: '65' },
    });
    fireEvent.click(within(openInspector).getByRole('button', { name: 'Save deal changes' }));

    await waitFor(() => {
      expect(
        within(screen.getByTestId('crm-deal-inspector')).getByTestId('crm-deal-inspector-stage-badge')
          .textContent,
      ).toContain('Proposal · 65%');
    });

    // Close inspector and switch to List view — verify identical state
    fireEvent.click(
      within(screen.getByTestId('crm-deal-inspector')).getByRole('button', {
        name: 'Close deal inspector',
      }),
    );
    fireEvent.click(within(crmMain).getByTestId('crm-deals-view-list'));

    const listView = await screen.findByTestId('crm-deals-list');
    const stageSelect = within(listView).getByLabelText(
      'Stage for Northstar 50-Seat Expansion',
    ) as HTMLSelectElement;
    expect(stageSelect.value).toBe('stage-proposal');
    expect(within(listView).getByTestId(`crm-deal-list-value-${dealId}`).textContent).toContain(
      '36,500',
    );
    expect(within(listView).getByTestId(`crm-deal-list-owner-${dealId}`).textContent).toContain(
      'Bramble',
    );
    expect(within(listView).getByText('65% manual')).toBeTruthy();

    // 4. Full restart simulation: unmount + reset in-memory Zustand store while preserving localStorage
    unmount();
    useCrmStore.getState().reset();

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const restartedMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(within(restartedMain).getByRole('button', { name: 'Deals' }));

    // Persisted List view recovers automatically with exact stage, value, close date, owner, and stage history!
    const recoveredList = await screen.findByTestId('crm-deals-list');
    expect(
      within(restartedMain).getByTestId('crm-deals-view-list').getAttribute('aria-pressed'),
    ).toBe('true');
    const recoveredStage = within(recoveredList).getByLabelText(
      'Stage for Northstar 50-Seat Expansion',
    ) as HTMLSelectElement;
    expect(recoveredStage.value).toBe('stage-proposal');
    expect(
      within(recoveredList).getByTestId(`crm-deal-list-value-${dealId}`).textContent,
    ).toContain('36,500');
    expect(
      within(recoveredList).getByTestId(`crm-deal-list-owner-${dealId}`).textContent,
    ).toContain('Bramble');

    // Inspect recovered deal and verify stage-move timeline persisted
    fireEvent.click(within(recoveredList).getByRole('button', { name: 'Inspect' }));
    const recoveredTimeline = await screen.findByTestId('crm-deal-timeline');
    expect(recoveredTimeline.textContent).toContain('Moved from Lead to Qualified');
    expect(recoveredTimeline.textContent).toContain('Moved from Qualified to Proposal');
  });

  it('keeps_currencies_and_won_totals_separate_manages_stages_and_preserves_archived_bot_owner', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    await saveCrmDeal({
      title: 'US Enterprise Deal',
      stageId: 'stage-proposal',
      amountMinor: 3_650_000,
      currency: 'USD',
      ownerMinionId: bramble.id,
      expectedCloseDate: '2027-04-01',
    });
    await saveCrmDeal({
      title: 'EU Pilot Deal',
      stageId: 'stage-qualified',
      amountMinor: 850_000,
      currency: 'EUR',
      ownerMinionId: bramble.id,
      expectedCloseDate: '2027-04-15',
    });
    await saveCrmDeal({
      title: 'Closed Won Deal',
      stageId: 'stage-won',
      amountMinor: 1_200_000,
      currency: 'USD',
      ownerMinionId: bramble.id,
      expectedCloseDate: '2027-01-10',
    });

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Deals' }));

    const totals = await screen.findByTestId('crm-pipeline-totals');
    expect(totals.textContent).toContain('Open (2):');
    expect(totals.textContent).toContain('Won (1):');
    expect(totals.textContent).toContain('36,500');
    expect(totals.textContent).toContain('8,500');
    expect(totals.textContent).toContain('12,000');

    // Open Stage manager, add custom stage "Security Review"
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Stages' }));
    const stageModal = await screen.findByTestId('crm-stage-manager-modal');
    fireEvent.change(within(stageModal).getByLabelText('New stage name'), {
      target: { value: 'Security Review' },
    });
    fireEvent.click(within(stageModal).getByRole('button', { name: 'Add' }));
    await within(stageModal).findByText('Security Review');
    fireEvent.click(within(stageModal).getByRole('button', { name: 'Done' }));

    // Simulate letting go Bramble -> archived snapshot remains visible cleanly on deal cards!
    const db = browserRuntime.readBrowserDb();
    db.minions = db.minions.filter((m) => m.id !== bramble.id);
    browserRuntime.writeBrowserDb(db);
    await useCrmStore.getState().loadPipeline(false);

    await waitFor(() => {
      expect(screen.getByTestId('crm-deals-board').textContent).toContain('Bramble (Archived)');
    });
  });

  it('renders_plain_english_empty_deals_state_without_jargon', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Deals' }));

    await within(crmMain).findByText('No deals in the pipeline yet');
    expect(crmMain.textContent ?? '').not.toMatch(/\b(CLI|JSON|SQL|sqlite|slug|AGENTS\.md)\b/i);
  });
});
