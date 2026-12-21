import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from './App';
import {
  createMinion,
  resetBrowserApiState,
  setBrowserMockProviders,
  setMinionAssignedComputer,
} from './lib/api';
import {
  browserEnqueueWorkloadTask,
  browserSetAutoDistributeEnabled,
  resetBrowserComputersState,
  seedPairedRemoteComputerWithAccounts,
  setPairedComputerOnline,
  setSimulatedComputerBudgetBlock,
} from './lib/browserComputers';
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

function seedProviders() {
  setBrowserMockProviders([
    {
      id: 'claude',
      name: 'Claude Code',
      binaryPath: '/usr/local/bin/claude',
      installed: true,
      signedIn: true,
      ready: true,
      version: '2.1.0',
      statusNote: 'Ready',
      models: ['sonnet', 'opus'],
      installHint: '',
      loginCommand: 'claude login',
    },
  ]);
}

function seedPeer(
  deviceId: string,
  displayName: string,
  fingerprint: string,
  providerId: 'claude' | 'codex',
  accountId: string,
  accountName: string,
  defaultModel: string,
  supportsIsolation: boolean,
) {
  seedPairedRemoteComputerWithAccounts(
    {
      deviceId,
      relation: 'peer_client',
      displayName,
      platform: 'linux',
      fingerprint,
      scope: 'workspace_read_write',
      routeKind: 'lan',
      lastEndpoint: '192.168.1.50:48160',
      status: 'paired',
      online: true,
      autoEligible: true,
      maxConcurrentJobs: 2,
    },
    [
      {
        computerId: deviceId,
        accountId,
        providerId,
        name: accountName,
        state: 'ready',
        defaultModel,
        models: [defaultModel],
        accountFingerprint: null,
        supportsIsolation,
        autoEligible: true,
        syncedAt: Date.now(),
      },
    ],
  );
}

async function openComputersView() {
  const settingsBtn = await screen.findByRole('button', {
    name: /Settings — Open profile and theme menu/i,
  });
  fireEvent.click(settingsBtn);
  const computersItem = await screen.findByRole('menuitem', { name: /Paired Computers/i });
  fireEvent.click(computersItem);
  await screen.findByTestId('computers-workspace');
}

describe('Bucket B.19: Automatic workload distribution', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetBrowserApiState();
    resetBrowserComputersState();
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
    seedProviders();
  });

  it('defaults to OFF opt-in and keeps existing bots pinned until switched to Auto in Bot Profile', async () => {
    seedPeer(
      'dev-linux-b',
      'Studio Linux',
      'B19A-44C2-77E0-19DF',
      'claude',
      'linux-claude-1',
      'Claude Work (Linux)',
      'sonnet',
      true,
    );
    await createMinion({
      name: 'Bramble',
      roleId: 'ops',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    await screen.findByLabelText(/Message Bramble/i);

    // Open Bramble's Bot Profile and check default pinned state
    const profileBtn = await screen.findByRole('button', {
      name: /Open Bramble profile/i,
    });
    fireEvent.click(profileBtn);
    const select = (await screen.findByTestId(
      'profile-assigned-computer',
    )) as HTMLSelectElement;
    expect(select.value).toBe('');

    // Switch Bramble to Auto computer placement
    fireEvent.change(select, { target: { value: 'auto' } });
    await waitFor(() => {
      expect(select.value).toBe('auto');
    });

    // Open Paired Computers and verify Automatic workload distribution starts OFF
    await openComputersView();
    const workloadSection = await screen.findByTestId('computers-workload-section');
    expect(within(workloadSection).getByTestId('workload-auto-toggle')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(workloadSection).toHaveTextContent(/Off \(opt-in\)/i);
  });

  it('distributes independent tasks across two machines, handles offline safely without repeating side-effecting actions, and preserves pinned bots', async () => {
    seedPeer(
      'dev-linux-b',
      'Studio Linux',
      'B19A-44C2-77E0-19DF',
      'claude',
      'linux-claude-1',
      'Claude Work (Linux)',
      'sonnet',
      true,
    );

    const firstBot = await createMinion({
      name: 'Bramble',
      roleId: 'ops',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await setMinionAssignedComputer(firstBot.id, 'auto', null);
    const pinnedBot = await createMinion({
      name: 'Clover',
      roleId: 'sales',
      characterId: 'clover',
      paletteId: 'mint',
    });
    await setMinionAssignedComputer(pinnedBot.id, 'dev-linux-b', 'linux-claude-1');

    render(<App />);
    await openComputersView();

    // Raise both machines' capacity to 3 and turn on Automatic workload distribution
    await act(async () => {
      await useComputersStore.getState().loadWorkloadOverview();
    });
    fireEvent.change(await screen.findByTestId('workload-cap-local'), {
      target: { value: '3' },
    });
    fireEvent.change(await screen.findByTestId('workload-cap-dev-linux-b'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByTestId('workload-auto-toggle'));
    await waitFor(() => {
      expect(screen.getByTestId('workload-auto-toggle')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    // Enqueue 4 Auto tasks across 2 eligible machines + 1 Pinned task on Studio Linux
    const store = useComputersStore.getState();
    let t1!: Awaited<ReturnType<typeof store.enqueueWorkloadTask>>;
    let t2SideEffect!: Awaited<ReturnType<typeof store.enqueueWorkloadTask>>;
    let t3!: Awaited<ReturnType<typeof store.enqueueWorkloadTask>>;
    let t4ReadOnlyRemote!: Awaited<ReturnType<typeof store.enqueueWorkloadTask>>;
    let t5Pinned!: Awaited<ReturnType<typeof store.enqueueWorkloadTask>>;
    let t2Dup!: Awaited<ReturnType<typeof store.enqueueWorkloadTask>>;
    await act(async () => {
      t1 = await store.enqueueWorkloadTask({
        minionId: firstBot.id,
        promptText: 'Summarize weekly Q4 pipeline metrics',
        idempotencyKey: 'b19-t1',
      });
      t2SideEffect = await store.enqueueWorkloadTask({
        minionId: firstBot.id,
        promptText: 'Send approved Q4 customer renewal invoice',
        hasSideEffectRisk: true,
        idempotencyKey: 'b19-t2-side',
      });
      t3 = await store.enqueueWorkloadTask({
        minionId: firstBot.id,
        promptText: 'Draft competitor feature matrix',
        idempotencyKey: 'b19-t3',
      });
      t4ReadOnlyRemote = await store.enqueueWorkloadTask({
        minionId: firstBot.id,
        promptText: 'Compile monthly regional revenue notes',
        idempotencyKey: 'b19-t4-ro',
      });
      t5Pinned = await store.enqueueWorkloadTask({
        minionId: pinnedBot.id,
        promptText: 'Run Studio Linux nightly folder inventory',
        idempotencyKey: 'b19-t5-pin',
      });
      t2Dup = await store.enqueueWorkloadTask({
        minionId: firstBot.id,
        promptText: 'Send approved Q4 customer renewal invoice',
        hasSideEffectRisk: true,
        idempotencyKey: 'b19-t2-side',
      });
    });

    // Balanced distribution across This computer (local) and Studio Linux (dev-linux-b)
    expect(t1.selectedComputerId).toBe('local');
    expect(t2SideEffect.selectedComputerId).toBe('dev-linux-b');
    expect(t3.selectedComputerId).toBe('local');
    expect(t4ReadOnlyRemote.selectedComputerId).toBe('dev-linux-b');
    expect(t5Pinned.selectedComputerId).toBe('dev-linux-b');
    expect(t5Pinned.placementMode).toBe('pinned');

    // Idempotency key prevents duplicate placement
    expect(t2Dup.id).toBe(t2SideEffect.id);

    // Take Studio Linux offline via the UI button
    fireEvent.click(await screen.findByTestId('workload-mark-offline-dev-linux-b'));

    await waitFor(() => {
      const queue = screen.getByTestId('workload-queue-panel');
      // 1. In-flight side-effecting task moves to Needs review — NEVER repeated or reassigned
      const sideEffectRow = queue.querySelector(
        `[data-workload-item="${t2SideEffect.id}"]`,
      ) as HTMLElement;
      expect(sideEffectRow).not.toBeNull();
      expect(sideEffectRow.getAttribute('data-workload-status')).toBe('needs_review');
      expect(sideEffectRow).toHaveTextContent(/Needs review — will not repeat/i);
      expect(sideEffectRow).toHaveTextContent(/Studio Linux/i);

      // 2. Read-only Auto task on Studio Linux safely reassigns to This computer (3/3 active)
      const reassignedRow = queue.querySelector(
        `[data-workload-item="${t4ReadOnlyRemote.id}"]`,
      ) as HTMLElement;
      expect(reassignedRow).not.toBeNull();
      expect(reassignedRow.getAttribute('data-workload-status')).toBe('running');
      expect(reassignedRow).toHaveTextContent(/Reassigned after offline/i);

      // 3. Pinned task stays paused on Studio Linux — NEVER moves to This computer
      const pinnedRow = queue.querySelector(
        `[data-workload-item="${t5Pinned.id}"]`,
      ) as HTMLElement;
      expect(pinnedRow).not.toBeNull();
      expect(pinnedRow.getAttribute('data-workload-status')).toBe('paused_offline');
      expect(pinnedRow).toHaveTextContent(/Paused · pinned offline/i);
    });

    // Verify explicit owner reconciliation closes uncertain outcome cleanly without retrying
    const reviewBox = await screen.findByTestId(
      `workload-review-actions-${t2SideEffect.id}`,
    );
    fireEvent.click(within(reviewBox).getByRole('button', { name: /Confirm completed/i }));
    await waitFor(() => {
      const row = document.querySelector(`[data-workload-item="${t2SideEffect.id}"]`);
      expect(row?.getAttribute('data-workload-status')).toBe('completed');
    });

    // Verify plain-English copy — zero leaked internal jargon
    const mainText = document.querySelector('main')?.textContent ?? '';
    expect(mainText).not.toMatch(/\b(CLI|JSON|SQL|sqlite|slug)\b/);
    expect(mainText).not.toContain('AGENTS.md');
  });

  it('respects host-bound browser/Connected App permissions, B.10 protected-knowledge isolation, and budget limits', async () => {
    seedPeer(
      'dev-codex-peer',
      'Codex Runner',
      'C21F-88A0-33E4-9012',
      'codex',
      'peer-codex-1',
      'Codex Peer',
      'gpt-5',
      false,
    );
    seedPeer(
      'dev-claude-peer',
      'Studio Linux',
      'B19A-44C2-77E0-19DF',
      'claude',
      'peer-claude-1',
      'Claude Peer',
      'sonnet',
      true,
    );
    setPairedComputerOnline('dev-codex-peer', true);
    setPairedComputerOnline('dev-claude-peer', true);

    const bot = await createMinion({
      name: 'Bramble',
      roleId: 'ops',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await setMinionAssignedComputer(bot.id, 'auto', null);
    browserSetAutoDistributeEnabled(true);

    // 1. Browser automation stays strictly on host computer (local)
    const browserTask = browserEnqueueWorkloadTask({
      minionId: bot.id,
      promptText: 'Check live vendor dashboard in Minion Browser',
      requiresBrowser: true,
    });
    expect(browserTask.selectedComputerId).toBe('local');
    expect(
      browserTask.excludedCandidates.some(
        (e) =>
          e.computerId === 'dev-claude-peer' &&
          /Browser automation stays strictly/i.test(e.reason),
      ),
    ).toBe(true);

    // 2. Connected App credentials stay strictly on host computer (local)
    const appTask = browserEnqueueWorkloadTask({
      minionId: bot.id,
      promptText: 'Read unread inbox threads in Gmail',
      requiresConnectedAppId: 'gmail',
    });
    expect(appTask.selectedComputerId).toBe('local');
    expect(
      appTask.excludedCandidates.some(
        (e) =>
          e.computerId === 'dev-claude-peer' &&
          /Connected App credentials/i.test(e.reason),
      ),
    ).toBe(true);

    // 3. Budget block on local + B.10 protected knowledge excludes BOTH local (budget)
    // AND Codex Runner (unisolated) -> routes to Studio Linux (Claude isolated)
    setSimulatedComputerBudgetBlock('local', 'Monthly account budget reached (100%).');
    const protectedBudgetTask = browserEnqueueWorkloadTask({
      minionId: bot.id,
      promptText: 'Review private board memo from Library',
      requiresProtectedKnowledge: true,
    });
    expect(protectedBudgetTask.selectedComputerId).toBe('dev-claude-peer');
    expect(
      protectedBudgetTask.excludedCandidates.some(
        (e) => e.computerId === 'local' && /budget/i.test(e.reason),
      ),
    ).toBe(true);
    expect(
      protectedBudgetTask.excludedCandidates.some(
        (e) =>
          e.computerId === 'dev-codex-peer' &&
          /isolated Claude Code or OpenCode/i.test(e.reason),
      ),
    ).toBe(true);
  });
});
