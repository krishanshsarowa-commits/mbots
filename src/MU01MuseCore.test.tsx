import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  browserRuntime,
  createMinion,
  listAutomations,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import {
  BROWSER_MUSE_STORAGE_KEY,
  resetBrowserMuseState,
} from './lib/browserMuse';
import { stopMuseTask } from './lib/museApi';
import { getBrowserSettingSync } from './lib/tauri';
import { useAppsStore } from './stores/appsStore';
import { useAutomationsStore } from './stores/automationsStore';
import { useCalendarStore } from './stores/calendarStore';
import { useChatStore } from './stores/chatStore';
import { useComputersStore } from './stores/computersStore';
import { useCrmStore } from './stores/crmStore';
import { useLibraryStore } from './stores/libraryStore';
import { useMinionsStore } from './stores/minionsStore';
import { useMuseStore } from './stores/museStore';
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

function seedCrmAndLibrary() {
  const now = Date.now();
  window.localStorage.setItem(
    'mbots-v2-crm-preview-v1',
    JSON.stringify({
      stages: [
        { id: 'stg-proposal', name: 'Proposal', outcome: 'open', sortOrder: 1 },
      ],
      deals: [
        {
          id: 'deal-northstar',
          title: 'Northstar Studio Renewal',
          amountMinor: 1850000,
          stageId: 'stg-proposal',
          archived: false,
          updatedAt: now,
        },
      ],
      followups: [
        { id: 'fu-1', status: 'scheduled' },
      ],
    }),
  );
  window.localStorage.setItem(
    'mbots-v2-library-preview-v1',
    JSON.stringify({
      items: [
        {
          id: 'lib-q1',
          title: 'Q1 Pricing Deck',
          filename: 'q1-pricing.pdf',
          archived: false,
          updatedAt: now,
        },
      ],
    }),
  );
}

describe('MU.01 M Muse Simple Mode, M-World Orchestrator & Live Task Cards', () => {
  beforeEach(() => {
    resetBrowserApiState();
    resetBrowserMuseState();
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
    useComputersStore.getState().reset();
    useMuseStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('defaults_to_full_mode_switches_to_muse_in_1_click_and_runs_direct_orchestration_and_proposals', async () => {
    seedProviders();
    seedCrmAndLibrary();

    // Seed two specialist bots in M-world first
    const bramble = await createMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await createMinion({
      name: 'Penny',
      roleId: 'cfo',
      characterId: 'kip',
      paletteId: 'mint',
    });

    // Seed a pending external approval in browser DB
    const db = browserRuntime.readBrowserDb();
    db.actionApprovals = [
      {
        id: 'appr-muse-1',
        threadId: null,
        channelId: null,
        messageId: null,
        minionId: bramble.id,
        minionName: bramble.name,
        minionRoleName: 'Sales Executive',
        minionCharacterId: bramble.characterId,
        minionPaletteId: bramble.paletteId,
        appId: 'app-gmail',
        appName: 'Gmail',
        appIconKey: 'mail',
        toolName: 'gmail_send_email',
        actionTitle: 'Send Q1 renewal proposal to Northstar Studio',
        riskLevel: 'send',
        summaryFields: [
          { label: 'To', value: 'ops@northstar.studio' },
          { label: 'Subject', value: 'Northstar Studio Q1 Renewal Proposal' },
        ],
        argumentsJson: '{"to":"ops@northstar.studio"}',
        status: 'pending',
        decisionNote: null,
        resultSummary: null,
        createdAt: Date.now(),
        decidedAt: null,
        completedAt: null,
      },
    ];
    browserRuntime.writeBrowserDb(db);

    render(<App />);

    // 1. Existing workspace starts in Full M Bots mode by default
    const switchToMuseBtn = await screen.findByTestId('switch-to-muse-rail');
    expect(screen.queryByTestId('muse-workspace')).not.toBeInTheDocument();
    expect(getBrowserSettingSync('ui_mode')).not.toBe('muse');

    // 2. 1-click switch to M Muse (Simple Mode)
    fireEvent.click(switchToMuseBtn);
    const museRoot = await screen.findByTestId('muse-workspace');
    expect(museRoot).toBeInTheDocument();
    expect(getBrowserSettingSync('ui_mode')).toBe('muse');

    // Pending Connected App approval surfaces inline inside M Muse
    const pendingBox = await screen.findByTestId('muse-pending-approvals');
    expect(pendingBox).toHaveTextContent(/Northstar Studio/i);

    // 3. Direct live workspace summary grounded in CRM + Library
    const starterSnapshot = await screen.findByTestId('muse-starter-snapshot');
    fireEvent.click(starterSnapshot);

    await waitFor(() => {
      expect(screen.getByTestId('muse-message-list')).toHaveTextContent(/Northstar Studio Renewal/i);
    });
    expect(screen.getByTestId('muse-message-list')).toHaveTextContent(/Q1 Pricing Deck/i);

    // 4. Multi-bot M-world orchestration produces a live Task Card with delegate steps
    const composer = screen.getByTestId('muse-composer-input');
    fireEvent.change(composer, {
      target: { value: 'Coordinate Bramble and Penny to review Northstar Studio pricing.' },
    });
    fireEvent.click(screen.getByTestId('muse-send-button'));

    await waitFor(() => {
      const cards = screen.getAllByTestId('muse-task-card');
      expect(cards.length).toBeGreaterThanOrEqual(1);
      expect(cards[cards.length - 1]).toHaveTextContent(/Delegated to Bramble/i);
      expect(cards[cards.length - 1]).toHaveTextContent(/Delegated to Penny/i);
    });

    // 5. Hire Bot proposal: decline leaves team count unchanged
    const teamBefore = useMinionsStore.getState().minions.length;
    fireEvent.change(composer, {
      target: { value: 'Hire a new Support bot to triage incoming tickets.' },
    });
    fireEvent.click(screen.getByTestId('muse-send-button'));

    const declineProposalBtn = await screen.findByTestId('muse-decline-proposal');
    expect(useMinionsStore.getState().minions.length).toBe(teamBefore);
    fireEvent.click(declineProposalBtn);
    await waitFor(() => {
      const proposals = screen.getAllByTestId('muse-proposal-card');
      expect(proposals[proposals.length - 1]).toHaveAttribute('data-proposal-status', 'declined');
    });
    expect(useMinionsStore.getState().minions.length).toBe(teamBefore);

    // 6. Hire Bot proposal: approve hires a real bot into M Bots
    fireEvent.change(composer, {
      target: { value: 'Hire a new Marketing bot to draft our weekly customer updates.' },
    });
    fireEvent.click(screen.getByTestId('muse-send-button'));

    const approveHireBtn = await screen.findByTestId('muse-approve-proposal');
    fireEvent.click(approveHireBtn);
    await waitFor(() => {
      expect(useMinionsStore.getState().minions.length).toBe(teamBefore + 1);
    });
    expect(useMinionsStore.getState().minions.some((m) => m.name === 'Clover')).toBe(true);

    // 7. Create Schedule proposal: approve saves a real automation
    const autosBefore = (await listAutomations()).length;
    fireEvent.change(composer, {
      target: { value: 'Schedule a weekday 9:00 AM pipeline digest for my team.' },
    });
    fireEvent.click(screen.getByTestId('muse-send-button'));

    const approveSchedBtn = await screen.findByTestId('muse-approve-proposal');
    fireEvent.click(approveSchedBtn);
    await waitFor(async () => {
      const autosAfter = await listAutomations();
      expect(autosAfter.length).toBe(autosBefore + 1);
      expect(autosAfter.some((a) => a.name === 'Pipeline Digest')).toBe(true);
    });

    // 8. Plain-English copy audit inside M Muse
    const textContent = museRoot.textContent ?? '';
    for (const forbidden of ['CLI', 'JSON', 'SQL', 'sqlite', 'AGENTS.md', 'MCP']) {
      expect(textContent).not.toContain(forbidden);
    }

    // 9. 1-click switch back to Full M Bots shows the newly hired bot
    fireEvent.click(screen.getByTestId('switch-to-full-mode'));
    await screen.findByTestId('switch-to-muse-rail');
    expect(getBrowserSettingSync('ui_mode')).toBe('full');
    expect(await screen.findByText('Clover')).toBeInTheDocument();
  });

  it('offers_simple_mode_from_empty_state_and_enforces_stop_task_side_effect_fence', async () => {
    seedProviders();
    render(<App />);

    // Empty state retains classic actions and adds M Muse option
    const main = await screen.findByRole('main');
    expect(within(main).getByRole('button', { name: /Hire a minion/i })).toBeInTheDocument();
    expect(
      within(main).getByRole('button', { name: /Build my team with the Architect/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('empty-open-muse'));
    await screen.findByTestId('muse-workspace');

    // Verify stop safety fence on an active side-effecting task
    const now = Date.now();
    window.localStorage.setItem(
      BROWSER_MUSE_STORAGE_KEY,
      JSON.stringify({
        threads: [],
        messagesByThread: {},
        tasks: [
          {
            id: 'mtask-risky-1',
            threadId: 'mth-1',
            messageId: null,
            title: 'Send invoice reminder',
            goalText: 'Send invoice email',
            executionMode: 'orchestrated',
            status: 'running',
            hasSideEffectRisk: true,
            summaryText: 'Running external action',
            proposalKind: null,
            proposalPayload: {},
            proposalStatus: null,
            steps: [
              {
                id: 'mstep-1',
                taskId: 'mtask-risky-1',
                stepOrder: 1,
                kind: 'delegate',
                title: 'Sending via Gmail',
                detail: 'In flight',
                minionId: null,
                minionName: 'Bramble',
                computerName: 'This computer',
                status: 'running',
                startedAt: now,
                completedAt: null,
              },
            ],
            createdAt: now,
            updatedAt: now,
            completedAt: null,
          },
        ],
      }),
    );

    const stopped = await stopMuseTask('mtask-risky-1');
    expect(stopped.status).toBe('needs_review');
    expect(stopped.steps[0]?.status).toBe('stopped');
    expect(stopped.summaryText.toLowerCase()).toContain('verify outcome');
  });
});
