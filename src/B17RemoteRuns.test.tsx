import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  browserRuntime,
  createMinion,
  listThreads,
  resetBrowserApiState,
  setBrowserMockProviders,
  setMinionAssignedComputer,
} from './lib/api';
import {
  browserListRemoteJobs,
  resetBrowserComputersState,
  seedPairedRemoteComputerWithAccounts,
  simulateRemoteJobDisconnect,
} from './lib/browserComputers';
import { BROWSER_LIBRARY_STORAGE_KEY } from './lib/browserLibrary';
import { recordBrowserRemoteUsage } from './lib/browserUsage';
import { getUsageDashboard } from './lib/usageApi';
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

const STUDIO_DEVICE_ID = 'dev-studio-linux-01';
const SHARED_CLAUDE_FP = `sha256:${'c'.repeat(64)}`;

function seedLocalProviders() {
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
    {
      id: 'claude',
      name: 'Claude Code',
      binaryPath: '/usr/local/bin/claude',
      installed: true,
      signedIn: true,
      ready: true,
      version: '2.1',
      statusNote: 'Signed in',
      models: ['sonnet', 'opus'],
      installHint: '',
      loginCommand: 'claude auth login',
    },
  ]);
}

function seedStudioLinuxPeer() {
  seedPairedRemoteComputerWithAccounts(
    {
      deviceId: STUDIO_DEVICE_ID,
      relation: 'peer_client',
      displayName: 'Studio Linux',
      platform: 'linux',
      fingerprint: 'E7C4-88A1-3F20-9B55',
      scope: 'workspace_read_write',
      routeKind: 'lan',
      lastEndpoint: '192.168.1.50:48160',
      status: 'paired',
      online: true,
    },
    [
      {
        computerId: STUDIO_DEVICE_ID,
        accountId: 'claude-studio-pro',
        providerId: 'claude',
        name: 'Claude · Studio Pro',
        state: 'ready',
        defaultModel: 'sonnet',
        models: ['sonnet', 'opus'],
        accountFingerprint: SHARED_CLAUDE_FP,
        supportsIsolation: true,
        autoEligible: true,
        syncedAt: Date.now(),
      },
      {
        computerId: STUDIO_DEVICE_ID,
        accountId: 'codex-studio',
        providerId: 'codex',
        name: 'Codex · Studio',
        state: 'ready',
        defaultModel: 'gpt-5',
        models: ['gpt-5'],
        accountFingerprint: null,
        supportsIsolation: false,
        autoEligible: true,
        syncedAt: Date.now(),
      },
    ],
  );
}

describe('Bucket B.17 — Assign a Bot to a Computer and Run Remotely', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetBrowserApiState();
    resetBrowserComputersState();
    try {
      window.localStorage.removeItem(BROWSER_LIBRARY_STORAGE_KEY);
    } catch {
      // ignore
    }
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    useAutomationsStore.getState().reset();
    useCalendarStore.getState().reset();
    useCrmStore.getState().reset();
    useLibraryStore.getState().reset();
    useAppsStore.getState().reset();
    useComputersStore.getState().reset();
    seedLocalProviders();
  });

  it('keeps remote run acceptance off by default and shows read-only synced accounts in AI Providers', async () => {
    seedStudioLinuxPeer();
    render(<App />);

    // Open Settings -> Paired Computers
    const settingsBtn = await screen.findByRole('button', {
      name: /Settings — Open profile and theme menu/i,
    });
    fireEvent.click(settingsBtn);
    const computersItem = await screen.findByRole('menuitem', { name: /paired computers/i });
    fireEvent.click(computersItem);

    const remoteRunsToggle = await screen.findByTestId('computers-allow-remote-runs-toggle');
    expect(remoteRunsToggle).toHaveAttribute('aria-pressed', 'false');
    expect(remoteRunsToggle).toHaveTextContent(/off/i);

    fireEvent.click(remoteRunsToggle);
    await waitFor(() => {
      expect(screen.getByTestId('computers-allow-remote-runs-toggle')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    // Paired card displays ready AI accounts count
    expect(screen.getByText(/2 AI accounts ready/i)).toBeInTheDocument();

    // Open Settings -> AI Providers and switch to Studio Linux in the Computer sidebar
    fireEvent.click(
      screen.getByRole('button', { name: /Settings — Open profile and theme menu/i }),
    );
    const providersItem = await screen.findByRole('menuitem', { name: /ai providers/i });
    fireEvent.click(providersItem);

    const studioComputerBtn = await screen.findByTestId(
      `providers-computer-${STUDIO_DEVICE_ID}`,
    );
    fireEvent.click(studioComputerBtn);

    const remotePanel = await screen.findByTestId('providers-remote-accounts-panel');
    expect(within(remotePanel).getByText(/Claude · Studio Pro/i)).toBeInTheDocument();
    expect(within(remotePanel).getByText(/Codex · Studio/i)).toBeInTheDocument();
    expect(
      within(remotePanel).getByText(/Sign-in and credentials stay strictly on Studio Linux/i),
    ).toBeInTheDocument();
    expect(within(remotePanel).getByText(/Isolated knowledge/i)).toBeInTheDocument();
    expect(within(remotePanel).getByText(/Blocked on restricted files/i)).toBeInTheDocument();
  });

  it('assigns a bot to Studio Linux, shows its account and live progress in Chat, and stops it cleanly', async () => {
    seedStudioLinuxPeer();
    const bot = await createMinion({
      name: 'Bramble',
      roleId: 'ops',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);

    // Bramble is auto-selected on load; wait for chat, then open Profile
    await screen.findByLabelText(/Message Bramble/i);

    const profileBtn = await screen.findByRole('button', { name: /Open Bramble profile/i });
    fireEvent.click(profileBtn);

    const computerSelect = await screen.findByTestId('profile-assigned-computer');
    await waitFor(() => {
      expect(computerSelect.textContent).toContain('Studio Linux');
    });
    fireEvent.change(computerSelect, { target: { value: STUDIO_DEVICE_ID } });

    const remoteAcctSelect = await screen.findByTestId('profile-remote-account');
    await waitFor(() => {
      expect((remoteAcctSelect as HTMLSelectElement).value).toBe('claude-studio-pro');
    });

    // Return to Chat and verify remote badge + composer target
    fireEvent.click(screen.getByRole('button', { name: /Back to chat/i }));

    const headerBadge = await screen.findByTestId('chat-remote-computer-badge');
    expect(headerBadge).toHaveTextContent(/Studio Linux/i);
    expect(headerBadge).toHaveTextContent(/Claude · Studio Pro/i);
    expect(screen.getByTestId('chat-composer-target')).toHaveTextContent(
      /Studio Linux · Claude · Studio Pro · sonnet/i,
    );

    // Send work to Studio Linux
    const composer = screen.getByLabelText(/Message Bramble/i);
    fireEvent.change(composer, {
      target: { value: 'Audit the Linux build pipeline logs' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    // Live remote progress card appears with Studio Linux + account + Stop button
    const jobCard = await screen.findByTestId('remote-job-card');
    expect(within(jobCard).getByTestId('remote-job-computer')).toHaveTextContent('Studio Linux');
    expect(within(jobCard).getByTestId('remote-job-account')).toHaveTextContent(
      'Claude · Studio Pro · sonnet',
    );
    expect(within(jobCard).getByTestId('remote-job-status')).toHaveTextContent(/Running remotely/i);

    // Stop the remote run cleanly
    fireEvent.click(within(jobCard).getByTestId('remote-job-stop-btn'));
    await waitFor(() => {
      expect(within(jobCard).getByTestId('remote-job-status')).toHaveTextContent(/Stopped/i);
    });
    expect(within(jobCard).getByText(/Stopped on Studio Linux by owner/i)).toBeInTheDocument();

    // Ensure assigned computer persists on minion state
    const updated = useMinionsStore.getState().minions.find((m) => m.id === bot.id);
    expect(updated?.assignedComputerId).toBe(STUDIO_DEVICE_ID);
    expect(updated?.remoteAccountId).toBe('claude-studio-pro');
  });

  it('disconnects during remote approval, checks authoritative outcome on return, handles Needs review, and reconciles per-computer Usage + shared quota', async () => {
    seedStudioLinuxPeer();
    const bot = await createMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await setMinionAssignedComputer(bot.id, STUDIO_DEVICE_ID, 'claude-studio-pro');
    const threads = await listThreads(bot.id);
    const mainThread = threads[0]!;

    // Seed one local usage record on This computer with the SAME Claude vendor fingerprint
    const now = Date.now();
    await recordBrowserRemoteUsage(
      browserRuntime,
      {
        source: 'mbots',
        dedupKey: 'local-seed-1',
        computerId: 'local',
        providerId: 'claude',
        accountId: 'sys-claude',
        accountNameSnapshot: 'Claude Code',
        modelId: 'sonnet',
        attemptKind: 'chat',
        attemptNumber: 1,
        status: 'completed',
        minionId: bot.id,
        minionNameSnapshot: bot.name,
        threadId: mainThread.id,
        channelId: null,
        automationRunId: null,
        externalSessionId: null,
        uncachedInputTokens: 1000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 400,
        reasoningTokens: 0,
        usageCoverage: 'measured',
        reportedCostUsd: 0.01,
        estimatedCostUsd: 0.01,
        estimatedCacheSavingsUsd: null,
        pricingVersion: '2026-12-v1',
        durationMs: 900,
        startedAt: now - 60_000,
        completedAt: now - 59_100,
      },
      {
        computerId: 'local',
        accountId: 'sys-claude',
        providerId: 'claude',
        vendorAccountFingerprint: SHARED_CLAUDE_FP,
        planLabel: 'Shared Pro',
        windowLabel: '5-hour window',
        usedPercent: 28,
        resetsAt: now + 3 * 3_600_000,
        status: 'available',
        note: 'Reported locally',
        capturedAt: now - 30_000,
      },
    );

    render(<App />);

    // Bramble is auto-selected; wait for chat composer and send an external-action task requiring approval
    const composer = await screen.findByLabelText(/Message Bramble/i);
    fireEvent.change(composer, {
      target: { value: 'Send Q4 pricing update email to Northstar stakeholders' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    // Wait for remote approval card
    const approvalBox = await screen.findByTestId('remote-job-approval-box');
    expect(within(approvalBox).getByText(/Approval needed on Studio Linux/i)).toBeInTheDocument();

    // Simulate LAN disconnect during approval (worker actually executed the approved action)
    const activeJob = browserListRemoteJobs(bot.id, mainThread.id)[0]!;
    simulateRemoteJobDisconnect(
      activeJob.id,
      'approved_executed',
      'Verified on reconnect: Q4 pricing email was sent via Studio Linux.',
    );

    const disconnectedBox = await screen.findByTestId('remote-job-disconnected-box');
    expect(within(disconnectedBox).getByText(/Disconnected during approval/i)).toBeInTheDocument();

    // Reconnect and check authoritative outcome on return
    fireEvent.click(within(disconnectedBox).getByTestId('remote-job-reconcile-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('remote-job-reconciled-badge')).toHaveTextContent(
        /Verified on return · Approved & executed/i,
      );
    });
    expect(screen.getByTestId('remote-job-status')).toHaveTextContent(/Completed/i);

    // Now test uncertain outcome -> explicit Needs review (never auto-re-runs!)
    fireEvent.change(screen.getByLabelText(/Message Bramble/i), {
      target: { value: 'Publish revised invoice schedule to client portal' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    await waitFor(() => {
      const jobs = browserListRemoteJobs(bot.id, mainThread.id);
      expect(jobs.some((j) => j.id !== activeJob.id && j.status === 'awaiting_approval')).toBe(
        true,
      );
    });
    const secondJob = browserListRemoteJobs(bot.id, mainThread.id).find(
      (j) => j.id !== activeJob.id,
    )!;
    simulateRemoteJobDisconnect(secondJob.id, 'uncertain');

    const secondCard = document.querySelector(
      `[data-remote-job-id="${secondJob.id}"]`,
    ) as HTMLElement;
    expect(secondCard).toBeTruthy();
    fireEvent.click(await within(secondCard).findByTestId('remote-job-reconcile-btn'));

    await waitFor(() => {
      expect(within(secondCard).getByTestId('remote-job-needs-review-box')).toBeInTheDocument();
    });
    fireEvent.click(within(secondCard).getByTestId('remote-job-resolve-stopped'));
    await waitFor(() => {
      expect(within(secondCard).getByTestId('remote-job-status')).toHaveTextContent(/Stopped/i);
    });

    // Reconcile per-computer Usage with combined total + shared quota collapse
    const dashboard = await getUsageDashboard({
      range: '7d',
      groupBy: 'computer',
      filters: {
        providerIds: [],
        accountIds: [],
        modelIds: [],
        minionIds: [],
        computerIds: [],
        sources: [],
      },
    });
    expect(dashboard.groups).toHaveLength(2);
    const localRow = dashboard.groups.find((g) => g.computerId === 'local');
    const studioRow = dashboard.groups.find((g) => g.computerId === STUDIO_DEVICE_ID);
    expect(localRow?.label).toBe('This computer');
    expect(studioRow?.label).toBe('Studio Linux');
    expect(
      (localRow?.totals.attempts ?? 0) + (studioRow?.totals.attempts ?? 0),
    ).toBe(dashboard.totals.attempts);
    expect(
      (localRow?.totals.totalTokens.value ?? 0) + (studioRow?.totals.totalTokens.value ?? 0),
    ).toBe(dashboard.totals.totalTokens.value);
    expect(dashboard.totals.totalTokens.value).toBe(1400 + 2240);

    // Shared Claude Pro fingerprint collapses both computers into ONE subscription limit card
    const sharedQuota = dashboard.limits.filter((q) => q.sharedVerified);
    expect(sharedQuota).toHaveLength(1);
    expect(sharedQuota[0]!.members.map((m) => m.computerLabel).sort()).toEqual([
      'Studio Linux',
      'This computer',
    ]);
  });

  it('blocks unrestricted remote providers when protected Library knowledge is active', async () => {
    seedStudioLinuxPeer();
    // Seed a restricted Library item in browser storage
    window.localStorage.setItem(
      BROWSER_LIBRARY_STORAGE_KEY,
      JSON.stringify({
        items: [
          {
            id: 'lib-secret-price',
            title: 'Northstar Confidential Price Sheet',
            accessScope: 'selected',
            requiresIsolation: true,
            deletedAt: null,
          },
        ],
      }),
    );

    const bot = await createMinion({
      name: 'Mochi',
      roleId: 'sales',
      characterId: 'mochi',
      paletteId: 'amber',
    });
    await setMinionAssignedComputer(bot.id, STUDIO_DEVICE_ID, 'codex-studio');

    render(<App />);
    const composer = await screen.findByLabelText(/Message Mochi/i);
    fireEvent.change(composer, { target: { value: 'Check confidential pricing tiers' } });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    const blockBanner = await screen.findByTestId('chat-isolation-blocked-banner');
    expect(blockBanner).toHaveTextContent(/Protected Library knowledge is active/i);
    expect(blockBanner).toHaveTextContent(/Codex · Studio/i);
    expect(browserListRemoteJobs(bot.id, null)).toHaveLength(0);
  });
});
