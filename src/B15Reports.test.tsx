import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import {
  linkCrmFile,
  moveCrmDealStage,
  saveCrmCompany,
  saveCrmContact,
  saveCrmDeal,
  saveCrmResearchNote,
  setCrmDealScoreOverride,
} from './lib/crmApi';
import { resetBrowserCrmState } from './lib/browserCrm';
import { listLibraryItems, uploadLibraryFile } from './lib/libraryApi';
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

describe('B.15 AI research, lead scoring, forecasts and sales reports', () => {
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

  it('inspects_sources_corrects_risk_input_overrides_score_separately_from_stage_probability_and_persists_after_restart', async () => {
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
      contentBase64: btoa('Tier,Price\nEnterprise,$36500\n'),
    });

    const co = await saveCrmCompany({
      name: 'Northstar Studio',
      domain: 'northstar.studio',
      industry: 'Design Systems',
      location: 'San Francisco, CA',
      summary: '50-seat product design team upgrading from pilot.',
    });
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
      manualProbability: 65,
      expectedCloseDate: '2027-03-31',
      ownerMinionId: bramble.id,
      nextStep: 'Review enterprise security addendum',
      summary: '50 seats annual expansion.',
    });
    await linkCrmFile({
      companyId: co.id,
      contactId: sarah.id,
      dealId: deal.id,
      libraryItemId: sheet.id,
      note: 'Pricing deck shared with founder.',
    });
    const initialIntel = await saveCrmResearchNote({
      dealId: deal.id,
      category: 'risk',
      confidence: 'high',
      factTitle: 'Budget timing delay risk',
      factSummary: 'Unverified note suggesting finance might push approval to next quarter.',
      sourceKind: 'crm_activity',
      sourceLabel: 'Discovery call summary',
      sourceRef: `company:${co.id}`,
      verifiedByOwner: false,
    });
    const riskNote = initialIntel.researchNotes.find(
      (n) => n.factTitle === 'Budget timing delay risk',
    )!;
    expect(riskNote).toBeTruthy();

    const { unmount } = render(<App />);

    // Open CRM -> Deals -> inspect Northstar deal
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Deals$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Northstar 50-Seat Expansion$/i }));

    const intelPanel = await screen.findByTestId('crm-deal-intelligence');
    await waitFor(() => {
      expect(within(intelPanel).getByTestId('crm-lead-score-value')).toBeInTheDocument();
    });

    // Refresh from CRM & Library to pull verified source-backed facts
    fireEvent.click(within(intelPanel).getByTestId('crm-refresh-research'));
    await waitFor(() => {
      expect(within(intelPanel).getAllByText(/Northstar Price Sheet/i).length).toBeGreaterThan(0);
    });

    // Inspect non-Library source inline to verify provenance details
    fireEvent.click(within(intelPanel).getByTestId(`crm-inspect-source-${riskNote.id}`));
    const sourceDetails = await within(intelPanel).findByTestId(`crm-source-details-${riskNote.id}`);
    expect(sourceDetails).toHaveTextContent(/Discovery call summary/i);
    expect(sourceDetails).toHaveTextContent(/CRM record/i);

    const scoreBeforeCorrection = Number(
      within(intelPanel).getByTestId('crm-lead-score-value').textContent?.trim(),
    );
    expect(Number.isFinite(scoreBeforeCorrection)).toBe(true);

    // Stage probability card is strictly separate from lead score
    const stageCard = within(intelPanel).getByTestId('crm-stage-prob-card');
    expect(stageCard).toHaveTextContent('65%');
    expect(stageCard).toHaveTextContent('Manual');
    expect(stageCard).toHaveTextContent('$23,725');

    // Correct the inaccurate risk input -> verified high-confidence budget signal
    fireEvent.click(within(intelPanel).getByTestId(`crm-correct-research-${riskNote.id}`));
    const editForm = await within(intelPanel).findByTestId('crm-edit-research-form');
    fireEvent.change(within(editForm).getByLabelText('Research category'), {
      target: { value: 'budget_signal' },
    });
    fireEvent.change(within(editForm).getByLabelText('Research confidence'), {
      target: { value: 'high' },
    });
    fireEvent.change(within(editForm).getByLabelText('Fact title'), {
      target: { value: 'Q1 budget confirmed by CFO' },
    });
    fireEvent.change(within(editForm).getByLabelText('Fact summary'), {
      target: { value: 'CFO signed off on Q1 software allocation for all 50 seats.' },
    });
    fireEvent.change(within(editForm).getByLabelText('Correction note'), {
      target: { value: 'Confirmed on live sponsor call' },
    });
    fireEvent.click(within(editForm).getByTestId('crm-save-research-correction'));

    await waitFor(() => {
      expect(within(intelPanel).getByText('Q1 budget confirmed by CFO')).toBeInTheDocument();
    });

    const scoreAfterCorrection = Number(
      within(intelPanel).getByTestId('crm-lead-score-value').textContent?.trim(),
    );
    expect(scoreAfterCorrection).toBeGreaterThan(scoreBeforeCorrection);
    expect(within(intelPanel).getByTestId('crm-score-audit-list')).toHaveTextContent(
      /Input corrected/i,
    );

    // Override suggested lead score to 92 while proving stage probability remains 65% manual!
    fireEvent.click(within(intelPanel).getByTestId('crm-open-score-override'));
    const overrideForm = await within(intelPanel).findByTestId('crm-score-override-form');
    fireEvent.change(within(overrideForm).getByLabelText('Override lead score'), {
      target: { value: '92' },
    });
    fireEvent.change(within(overrideForm).getByLabelText('Override score reason'), {
      target: { value: 'Founder committed on call' },
    });
    fireEvent.click(within(overrideForm).getByTestId('crm-save-score-override'));

    await waitFor(() => {
      expect(within(intelPanel).getByTestId('crm-lead-score-value')).toHaveTextContent('92');
      expect(within(intelPanel).getByTestId('crm-lead-score-override-badge')).toHaveTextContent(
        `Overridden · Suggested ${scoreAfterCorrection}`,
      );
    });
    // Stage probability MUST remain 65% manual & weighted $23,725!
    expect(within(intelPanel).getByTestId('crm-stage-prob-card')).toHaveTextContent('65%');
    expect(within(intelPanel).getByTestId('crm-stage-prob-card')).toHaveTextContent('$23,725');

    // Simulate full app restart and confirm corrected input + override + stage probability persist
    unmount();
    useCrmStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Deals$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Northstar 50-Seat Expansion$/i }));

    const reloadedIntel = await screen.findByTestId('crm-deal-intelligence');
    await waitFor(() => {
      expect(within(reloadedIntel).getByTestId('crm-lead-score-value')).toHaveTextContent('92');
      expect(within(reloadedIntel).getByText('Q1 budget confirmed by CFO')).toBeInTheDocument();
      expect(within(reloadedIntel).getByTestId('crm-stage-prob-card')).toHaveTextContent('65%');
      expect(within(reloadedIntel).getByTestId('crm-stage-prob-card')).toHaveTextContent('$23,725');
    });
  });

  it('traces_multicurrency_stage_totals_weighted_pipeline_and_separate_won_revenue_to_underlying_deals_and_renders_plain_empty_state', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    // 1. Verify plain-English empty Reports state with zero developer jargon
    const { unmount } = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    fireEvent.click(await screen.findByTestId('crm-tab-reports'));

    const emptyBox = await screen.findByTestId('crm-reports-empty');
    expect(emptyBox).toHaveTextContent(/No pipeline or revenue figures yet/i);
    expect(emptyBox.textContent ?? '').not.toMatch(/\b(CLI|JSON|SQL|sqlite|slug|AGENTS\.md)\b/);
    unmount();

    // 2. Seed multi-currency pipeline + separate actual won & lost deals
    const northstar = await saveCrmCompany({
      name: 'Northstar Studio',
      domain: 'northstar.studio',
    });
    const berlin = await saveCrmCompany({
      name: 'Berlin Retail GmbH',
      domain: 'berlinretail.de',
    });

    const dUsdProposal = await saveCrmDeal({
      title: 'Northstar 50-Seat Expansion',
      companyId: northstar.id,
      stageId: 'stage-proposal',
      amountMinor: 3_650_000, // $36,500 @ 65% manual => $23,725
      currency: 'USD',
      manualProbability: 65,
      expectedCloseDate: '2027-03-31',
      ownerMinionId: bramble.id,
    });
    // Set an extreme lead score override (95) to guarantee forecast ignores lead score!
    await setCrmDealScoreOverride({
      dealId: dUsdProposal.id,
      overrideScore: 95,
      reason: 'Executive priority',
    });

    const dUsdUnscheduled = await saveCrmDeal({
      title: 'Northstar Unscheduled Add-on',
      companyId: northstar.id,
      stageId: 'stage-lead', // default 10% => $1,000
      amountMinor: 1_000_000, // $10,000
      currency: 'USD',
      expectedCloseDate: null,
      ownerMinionId: bramble.id,
    });

    const dEur = await saveCrmDeal({
      title: 'Berlin Retail Rollout',
      companyId: berlin.id,
      stageId: 'stage-qualified', // default 25% => €2,125
      amountMinor: 850_000, // €8,500
      currency: 'EUR',
      expectedCloseDate: '2027-04-15',
      ownerMinionId: bramble.id,
    });

    const dWon = await saveCrmDeal({
      title: 'Northstar Pilot Onboarding',
      companyId: northstar.id,
      stageId: 'stage-proposal',
      amountMinor: 1_200_000, // $12,000 actual won
      currency: 'USD',
      expectedCloseDate: '2027-02-10',
      ownerMinionId: bramble.id,
    });
    await moveCrmDealStage({
      dealId: dWon.id,
      stageId: 'stage-won',
      closeReason: 'Signed annual order form',
    });

    const dLost = await saveCrmDeal({
      title: 'Legacy Migration Package',
      companyId: northstar.id,
      stageId: 'stage-qualified',
      amountMinor: 500_000, // $5,000 lost
      currency: 'USD',
      ownerMinionId: bramble.id,
    });
    await moveCrmDealStage({
      dealId: dLost.id,
      stageId: 'stage-lost',
      closeReason: 'Deferred internally',
    });

    useCrmStore.getState().reset();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    fireEvent.click(await screen.findByTestId('crm-tab-reports'));

    // USD section: Open $46,500, Weighted $24,725 ($23,725 + $1,000), Actual Won $12,000, Win rate 50%
    const usdCard = await screen.findByTestId('crm-currency-report-USD');
    expect(within(usdCard).getByTestId('crm-report-open-kpi-USD')).toHaveTextContent('$46,500');
    expect(within(usdCard).getByTestId('crm-report-weighted-kpi-USD')).toHaveTextContent('$24,725');
    expect(within(usdCard).getByTestId('crm-report-won-kpi-USD')).toHaveTextContent('$12,000');
    expect(within(usdCard).getByTestId('crm-report-lost-kpi-USD')).toHaveTextContent('50%');

    // EUR section strictly separate: Open €8,500, Weighted €2,125
    const eurCard = await screen.findByTestId('crm-currency-report-EUR');
    expect(within(eurCard).getByTestId('crm-report-open-kpi-EUR')).toHaveTextContent('€8,500');
    expect(within(eurCard).getByTestId('crm-report-weighted-kpi-EUR')).toHaveTextContent('€2,125');

    // Trace Proposal stage row -> exact deal & formula ($36,500 × 65% = $23,725) + separate Lead score 95
    fireEvent.click(within(usdCard).getByTestId('crm-report-stage-row-USD-stage-proposal'));
    const stageTrace = await screen.findByTestId('crm-report-trace-panel');
    expect(stageTrace).toHaveTextContent('Northstar 50-Seat Expansion');
    expect(stageTrace).toHaveTextContent('$36,500 × 65% =');
    expect(stageTrace).toHaveTextContent('$23,725');
    expect(stageTrace).toHaveTextContent('Lead score 95/100 (overridden)');
    expect(within(stageTrace).getByTestId('crm-report-trace-footer')).toHaveTextContent(
      'Gross $36,500 · Weighted $23,725',
    );

    // Switch to Quarterly granularity & trace Q1 2027 + Unscheduled bucket + EUR Q2 2027
    fireEvent.click(screen.getByTestId('crm-report-granularity-quarter'));
    const q1Row = await screen.findByTestId('crm-report-period-row-USD-2027-Q1');
    fireEvent.click(q1Row);
    const q1Trace = await screen.findByTestId('crm-report-trace-panel');
    expect(q1Trace).toHaveTextContent('Northstar 50-Seat Expansion');
    expect(q1Trace).toHaveTextContent('$23,725');

    const unschedRow = await screen.findByTestId('crm-report-period-row-USD-unscheduled');
    fireEvent.click(unschedRow);
    const unschedTrace = await screen.findByTestId('crm-report-trace-panel');
    expect(unschedTrace).toHaveTextContent(dUsdUnscheduled.title);
    expect(unschedTrace).toHaveTextContent('$10,000 × 10% =');
    expect(unschedTrace).toHaveTextContent('$1,000');

    // Trace EUR Q2 2027
    const eurQ2Row = await screen.findByTestId('crm-report-period-row-EUR-2027-Q2');
    fireEvent.click(eurQ2Row);
    const eurTrace = await screen.findByTestId('crm-report-trace-panel');
    expect(eurTrace).toHaveTextContent(dEur.title);
    expect(eurTrace).toHaveTextContent('€8,500 × 25% =');
    expect(eurTrace).toHaveTextContent('€2,125');

    // Save report snapshot to Library
    fireEvent.click(screen.getByTestId('crm-save-report-library'));
    await waitFor(async () => {
      const lib = await listLibraryItems({ limit: 20, offset: 0 });
      expect(lib.items.some((i) => /Sales Forecast Report/i.test(i.title))).toBe(true);
    });

    // Trace Actual Won Revenue (separate from open forecast) -> Inspect deal jumps straight into Deal Inspector!
    fireEvent.click(within(usdCard).getByTestId('crm-report-won-kpi-USD'));
    const wonTrace = await screen.findByTestId('crm-report-trace-panel');
    expect(wonTrace).toHaveTextContent('Northstar Pilot Onboarding');
    expect(wonTrace).toHaveTextContent('$12,000');
    expect(wonTrace).not.toHaveTextContent('Northstar 50-Seat Expansion');

    fireEvent.click(within(wonTrace).getByTestId(`crm-trace-inspect-${dWon.id}`));
    const inspector = await screen.findByTestId('crm-deal-inspector');
    await waitFor(() => {
      expect(inspector).toHaveTextContent(/Won/i);
      expect(screen.getByDisplayValue('Northstar Pilot Onboarding')).toBeInTheDocument();
    });
  });
});
