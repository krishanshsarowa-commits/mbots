import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { resetBrowserApiState } from './lib/api';
import { runAutomationNow, saveAutomation } from './lib/automationApi';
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

describe('B.06 Local usage records and optional provider history', () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records chat, delegation, schedule and failover, imports overlapping history twice without duplicates, and removes imported data cleanly', async () => {
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();

    // Create a manager (Cobalt) with direct report (Mochi) for delegation + a backup account for schedule failover.
    const ceo = await useMinionsStore.getState().hireMinion({
      name: 'Cobalt',
      roleId: 'ceo',
      characterId: 'cobalt',
      paletteId: 'indigo',
    });
    const cfo = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    await useMinionsStore.getState().setManager(cfo.id, ceo.id);
    await useMinionsStore.getState().setBackupProviderAccount(cfo.id, 'sys-opencode', null);
    useMinionsStore.getState().selectMinion(ceo.id);

    render(<App />);
    const composer = await screen.findByRole('textbox', { name: /message cobalt/i });

    // 1. Run a delegating chat (records initial chat + Mochi delegation + Cobalt synthesis).
    const secretPrompt = 'PRIVATE_PROMPT_TOKEN_XYZ prepare Q4 launch budget';
    fireEvent.change(composer, { target: { value: secretPrompt } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));
    await waitFor(
      () => {
        const msgs = Object.values(useChatStore.getState().messagesByThreadId).flat();
        expect(msgs.some((m) => m.role === 'assistant' && m.status === 'completed')).toBe(true);
      },
      { timeout: 4000 },
    );

    // 2. Run a scheduled automation that triggers backup failover (records failed primary + backup failover).
    const auto = await saveAutomation({
      minionId: cfo.id,
      name: 'Morning cash backup digest',
      prompt: 'Check overdue invoices and cash position using backup failover if needed.',
      scheduleKind: 'daily',
      scheduleTime: '08:00',
      deliveryMode: 'briefing_only',
    });
    await runAutomationNow(auto.id, 'codex');
    await waitFor(
      () => {
        const raw = window.localStorage.getItem('mbots:browser-db:v2') ?? '';
        expect(raw).toContain('schedule_failover');
      },
      { timeout: 4000 },
    );

    // 3. Keep an unsent draft in Cobalt's composer, then open Usage from the left rail.
    const unsentDraft = 'Keep this Q4 memo while reviewing usage.';
    fireEvent.change(composer, { target: { value: unsentDraft } });
    const usageRailBtn = screen.getByRole('button', { name: /usage — open usage and history/i });
    usageRailBtn.focus();
    fireEvent.click(usageRailBtn);

    const usageMain = await screen.findByRole('main', { name: 'Usage' });
    // Expand Activity ledger disclosure to inspect recorded attempts
    fireEvent.click(await within(usageMain).findByRole('button', { name: /activity ledger/i }));
    await waitFor(() => {
      expect(within(usageMain).getByText('Delegation')).toBeInTheDocument();
      expect(within(usageMain).getByText('Synthesis')).toBeInTheDocument();
      expect(within(usageMain).getByText('Backup failover')).toBeInTheDocument();
    });

    // Zero private prompt text or internal filenames may appear anywhere in Usage.
    expect(usageMain.textContent).not.toContain('PRIVATE_PROMPT_TOKEN_XYZ');
    expect(usageMain.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|mbots\.db/);

    // 4. Expand Outside history disclosure, enable for Codex (System), and import overlapping history twice.
    fireEvent.click(within(usageMain).getByRole('button', { name: /outside history/i }));
    fireEvent.click(
      within(usageMain).getByRole('button', { name: /allow outside history for codex \(system\)/i }),
    );
    const importBtn = await within(usageMain).findByRole('button', {
      name: /import outside history for codex \(system\)/i,
    });
    fireEvent.click(importBtn);
    await waitFor(() => {
      expect(within(usageMain).getByText(/imported 2 · skipped \d+ already in m bots · skipped 0 duplicates/i)).toBeInTheDocument();
    });

    // Second import -> 0 added, 2 duplicates skipped!
    fireEvent.click(importBtn);
    await waitFor(() => {
      expect(within(usageMain).getByText(/imported 0 · skipped \d+ already in m bots · skipped 2 duplicates/i)).toBeInTheDocument();
    });

    // Antigravity clearly reports no local history file and supports quota refresh (visible in toast & Limits tab).
    expect(within(usageMain).getByText(/no local history file/i)).toBeInTheDocument();
    fireEvent.click(
      within(usageMain).getByRole('button', { name: /check quota for antigravity \(system\)/i }),
    );
    const usageTabs = within(usageMain).getByRole('tablist', { name: /usage sections/i });
    fireEvent.click(within(usageTabs).getByRole('tab', { name: 'Limits' }));
    await waitFor(() => {
      expect(within(usageMain).getByText(/sign in to antigravity/i)).toBeInTheDocument();
    });
    fireEvent.click(within(usageTabs).getByRole('tab', { name: 'Tokens' }));

    // 5. Disable outside history access and remove imported data -> M Bots records survive intact!
    fireEvent.click(
      within(usageMain).getByRole('button', {
        name: /turn off outside history for codex \(system\)/i,
      }),
    );
    const removeBtn = await within(usageMain).findByRole('button', {
      name: /remove imported history for codex \(system\)/i,
    });
    fireEvent.click(removeBtn);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/2 imported outside records/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/remain untouched/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /remove imported records/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(
        within(usageMain).queryByRole('button', {
          name: /remove imported history for codex \(system\)/i,
        }),
      ).not.toBeInTheDocument();
    });
    // M Bots records (Delegation, Synthesis, Backup failover) are still right there!
    expect(within(usageMain).getByText('Backup failover')).toBeInTheDocument();

    // 6. Press Escape -> returns cleanly to Cobalt's chat with unsent draft intact!
    fireEvent.keyDown(window, { key: 'Escape' });
    const restoredComposer = await screen.findByRole('textbox', { name: /message cobalt/i });
    expect(restoredComposer).toHaveValue(unsentDraft);
  });
});
