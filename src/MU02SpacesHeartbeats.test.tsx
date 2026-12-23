import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  browserRuntime,
  createMinion,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import { resetBrowserMuseState } from './lib/browserMuse';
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
      stages: [{ id: 'stg-prop', name: 'Proposal', outcome: 'open', sortOrder: 1 }],
      deals: [
        {
          id: 'deal-northstar',
          title: 'Northstar Studio Renewal',
          amountMinor: 1850000,
          stageId: 'stg-prop',
          archived: false,
          updatedAt: now,
        },
      ],
      followups: [{ id: 'fu-1', status: 'scheduled' }],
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
          category: 'proposal',
          archived: false,
          updatedAt: now,
        },
      ],
    }),
  );
}

describe('MU.02 Dynamic Spaces & Proactive Background Heartbeats', () => {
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

  it('builds_declarative_live_spaces_persists_checklists_and_runs_quiet_vs_attention_heartbeats', async () => {
    seedProviders();
    seedCrmAndLibrary();

    const bramble = await createMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    const db = browserRuntime.readBrowserDb();
    db.actionApprovals = [
      {
        id: 'appr-mu02-1',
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
        summaryFields: [{ label: 'To', value: 'ops@northstar.studio' }],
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

    // 1. Open M Muse in 1 click
    fireEvent.click(await screen.findByTestId('switch-to-muse-rail'));
    const museRoot = await screen.findByTestId('muse-workspace');

    // 2. Build a live pinned Space from sidebar "+ New"
    fireEvent.click(await screen.findByTestId('muse-new-space-btn'));
    fireEvent.change(screen.getByTestId('muse-space-prompt-input'), {
      target: { value: 'Sales deals and approvals' },
    });
    fireEvent.click(screen.getByTestId('muse-space-create-submit'));

    const spaceView = await screen.findByTestId('muse-space-view');
    expect(spaceView).toHaveTextContent(/Sales & Approvals Tracker/i);
    expect(spaceView).toHaveTextContent(/Northstar Studio Renewal/i);
    expect(spaceView).toHaveTextContent(/\$18,500/);
    expect(spaceView).toHaveTextContent(/Send Q1 renewal proposal/i);

    // 3. Toggle interactive checklist item inside Space
    const checkItems = screen.getAllByTestId('muse-checklist-item');
    expect(checkItems[0]).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(checkItems[0]!);
    await waitFor(() => {
      expect(screen.getAllByTestId('muse-checklist-item')[0]).toHaveAttribute(
        'aria-checked',
        'true',
      );
    });

    // 4. Back to chat & build a second Space directly from plain-English chat
    fireEvent.click(screen.getByTestId('muse-space-back'));
    const composer = screen.getByTestId('muse-composer-input');
    fireEvent.change(composer, {
      target: { value: 'Build a Space to track our Library files and team.' },
    });
    fireEvent.click(screen.getByTestId('muse-send-button'));

    await waitFor(() => {
      expect(screen.getAllByTestId('muse-space-item').length).toBe(2);
    });

    // 5. Open Heartbeats drawer -> test quiet_when_calm on Budget watch (0 budget alerts -> stays calm & silent!)
    fireEvent.click(screen.getByTestId('muse-open-heartbeats'));
    await screen.findByTestId('muse-heartbeats-panel');

    fireEvent.click(screen.getByTestId('muse-add-hb-budget_watch'));
    await waitFor(() => {
      expect(screen.getAllByTestId('muse-heartbeat-card').length).toBe(1);
    });
    fireEvent.click(screen.getAllByTestId('muse-hb-run-now')[0]!);
    await waitFor(() => {
      expect(screen.getAllByTestId('muse-heartbeat-card')[0]).toHaveAttribute(
        'data-heartbeat-status',
        'calm',
      );
    });
    expect(screen.queryByTestId('muse-heartbeat-alerts')).not.toBeInTheDocument();

    // 6. Add & run Sales pipeline watch (open $18,500 deal -> triggers proactive Heartbeat alert!)
    fireEvent.click(screen.getByTestId('muse-add-hb-stale_deals'));
    await waitFor(() => {
      expect(screen.getAllByTestId('muse-heartbeat-card').length).toBe(2);
    });
    const staleCard = screen
      .getAllByTestId('muse-heartbeat-card')
      .find((el) => el.getAttribute('data-heartbeat-kind') === 'stale_deals');
    expect(staleCard).toBeDefined();
    const runButtons = screen.getAllByTestId('muse-hb-run-now');
    const staleIndex = screen
      .getAllByTestId('muse-heartbeat-card')
      .findIndex((el) => el.getAttribute('data-heartbeat-kind') === 'stale_deals');
    fireEvent.click(runButtons[staleIndex]!);

    const alertBanner = await screen.findByTestId('muse-heartbeat-alerts');
    expect(alertBanner).toHaveTextContent(/\$18,500/);

    // 7. Dismiss Heartbeat alert clears unread banner cleanly
    fireEvent.click(screen.getByTestId('muse-hb-dismiss'));
    await waitFor(() => {
      expect(screen.queryByTestId('muse-heartbeat-alerts')).not.toBeInTheDocument();
    });

    // 8. Plain-English copy audit across M Muse (Spaces + Heartbeats)
    const textContent = museRoot.textContent ?? '';
    for (const forbidden of ['CLI', 'JSON', 'SQL', 'sqlite', 'AGENTS.md', 'MCP']) {
      expect(textContent).not.toContain(forbidden);
    }
  });
});
