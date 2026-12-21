import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { resetBrowserApiState, setBrowserMockProviders } from './lib/api';
import {
  appendSimulatedHomeMessage,
  BROWSER_COMPUTERS_STORAGE_KEY,
  resetBrowserComputersState,
  revokeLocalPeerFromSimulatedHome,
  seedSimulatedLanHome,
  setSimulatedLanHomeOnline,
  simulateUnpairedAccessAttempt,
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

function seedStudioLinuxHome() {
  const now = Date.now();
  const secret = 'studio-linux-secret-256bit-token';
  seedSimulatedLanHome({
    deviceId: 'dev-home-linux-01',
    displayName: 'Studio Linux',
    platform: 'linux',
    fingerprint: 'E7C4-88A1-3F20-9B55',
    host: '192.168.1.50',
    port: 48160,
    online: true,
    revokedLocalDevice: false,
    validInvites: [
      {
        id: 'inv-linux-1',
        secret,
        scope: 'workspace_read_write',
        expiresAt: now + 10 * 60_000,
        consumed: false,
        revoked: false,
      },
    ],
    roles: [
      {
        id: 'sales',
        name: 'Sales Executive',
        purpose: 'Follow up with customers',
        instructions: 'Keep replies concise.',
        tone: 'sky',
        builtin: true,
        isModified: false,
        sort: 0,
        createdAt: now - 100_000,
        updatedAt: now - 100_000,
      },
    ],
    minions: [
      {
        id: 'm-home-bramble',
        name: 'Bramble',
        roleId: 'sales',
        characterId: 'bramble',
        paletteId: 'sky',
        folder: 'bramble',
        permissionLevel: 'ask',
        modelSelectionMode: 'auto',
        providerId: null,
        providerAccountId: null,
        modelId: null,
        reasoningEffort: null,
        backupProviderId: null,
        backupProviderAccountId: null,
        backupModelId: null,
        pinnedAt: now - 80_000,
        managerId: null,
        lastMessagePreview: 'Draft Q1 proposal for Northstar Studio',
        lastMessageAt: now - 30_000,
        createdAt: now - 90_000,
        updatedAt: now - 30_000,
      },
    ],
    threadsByMinion: {
      'm-home-bramble': [
        {
          id: 'thr-home-bramble-main',
          minionId: 'm-home-bramble',
          title: 'Main chat',
          isMain: true,
          cliProvider: null,
          cliAccountId: null,
          cliSessionId: null,
          messageCount: 2,
          createdAt: now - 90_000,
          updatedAt: now - 30_000,
        },
      ],
    },
    messagesByThread: {
      'thr-home-bramble-main': [
        {
          id: 'msg-home-1',
          threadId: 'thr-home-bramble-main',
          role: 'user',
          content: 'Draft Q1 proposal for Northstar Studio',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: null,
          modelId: null,
          errorText: null,
          createdAt: now - 40_000,
          completedAt: now - 40_000,
        },
        {
          id: 'msg-home-2',
          threadId: 'thr-home-bramble-main',
          role: 'assistant',
          content: 'Prepared the 50-seat Northstar Studio proposal for review.',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: 'claude',
          modelId: 'sonnet',
          errorText: null,
          createdAt: now - 30_000,
          completedAt: now - 30_000,
        },
      ],
    },
    channels: [],
    channelMessagesByChannel: {},
  });
  return {
    validInviteCode: `mbots-lan://1/192.168.1.50:48160/inv-linux-1/${secret}/E7C4-88A1`,
    wrongInviteCode: 'mbots-lan://1/192.168.1.50:48160/inv-linux-1/wrong-secret-xyz/E7C4-88A1',
  };
}

describe('B.16 Pair computers on the local network', () => {
  beforeEach(() => {
    resetBrowserApiState();
    resetBrowserComputersState();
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
    vi.restoreAllMocks();
  });

  it('pairs_windows_with_linux_opens_same_bot_and_conversation_preserves_draft_across_disconnect_reconciles_on_reconnect_and_locks_out_on_revoke', async () => {
    seedProviders();
    const { validInviteCode, wrongInviteCode } = seedStudioLinuxHome();

    render(<App />);

    // Open Settings -> Paired Computers
    fireEvent.click(
      await screen.findByRole('button', { name: /Settings — Open profile and theme menu/i }),
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /Paired Computers/i }));

    const workspace = await screen.findByTestId('computers-workspace');
    // LAN hosting MUST be OFF by default and copy must be plain English
    const lanToggle = await within(workspace).findByTestId('computers-lan-toggle');
    expect(lanToggle).toHaveAttribute('aria-pressed', 'false');
    expect(workspace.textContent ?? '').not.toMatch(/\b(CLI|JSON|SQL|sqlite|slug|AGENTS\.md)\b/);

    // Scan local network -> discovers Studio Linux (Linux) with fingerprint
    fireEvent.click(within(workspace).getByTestId('computers-scan-lan'));
    const discovered = await within(workspace).findByTestId('computers-discovered-list');
    expect(discovered).toHaveTextContent('Studio Linux');
    expect(discovered).toHaveTextContent('Linux');
    expect(discovered).toHaveTextContent('E7C4-88A1-3F20-9B55');

    // Tampered invite secret is rejected and recorded in Network activity log
    fireEvent.change(within(workspace).getByTestId('computers-invite-input'), {
      target: { value: wrongInviteCode },
    });
    fireEvent.click(within(workspace).getByTestId('computers-pair-submit'));
    await waitFor(() => {
      expect(within(workspace).getByTestId('computers-activity-log')).toHaveTextContent(
        /Pairing denied/i,
      );
    });

    // Valid invite pairs & connects over encrypted LAN
    fireEvent.change(within(workspace).getByTestId('computers-invite-input'), {
      target: { value: validInviteCode },
    });
    fireEvent.click(within(workspace).getByTestId('computers-pair-submit'));

    const activeHomeCard = await within(workspace).findByTestId('computers-active-home');
    expect(activeHomeCard).toHaveTextContent('Studio Linux');
    expect(activeHomeCard).toHaveTextContent('Connected · Encrypted LAN');

    // Open shared workspace -> exact same bot (Bramble) & conversation!
    fireEvent.click(within(activeHomeCard).getByTestId('computers-open-shared-btn'));
    const remotePane = await screen.findByTestId('remote-workspace-view');
    await waitFor(() => {
      expect(within(remotePane).getByTestId('remote-message-list')).toHaveTextContent(
        'Prepared the 50-seat Northstar Studio proposal for review.',
      );
    });

    // Type an unsent draft before disconnecting
    const composer = within(remotePane).getByTestId('remote-composer-input');
    fireEvent.change(composer, {
      target: { value: 'Confirm 50-seat volume discount on Friday' },
    });

    // Disconnect while Home goes offline and receives a new update
    fireEvent.click(within(remotePane).getByTestId('remote-disconnect-btn'));
    setSimulatedLanHomeOnline(false);
    appendSimulatedHomeMessage(
      'thr-home-bramble-main',
      'Revised Q1 quote uploaded on Studio Linux',
      'assistant',
    );

    await waitFor(() => {
      expect(within(remotePane).getByTestId('remote-offline-notice')).toBeInTheDocument();
    });
    // Unsent draft MUST remain 100% preserved while offline!
    expect(within(remotePane).getByTestId('remote-composer-input')).toHaveValue(
      'Confirm 50-seat volume discount on Friday',
    );

    // Home returns online -> Reconnect reconciles new Home message AND keeps unsent draft ready!
    setSimulatedLanHomeOnline(true);
    fireEvent.click(within(remotePane).getByTestId('remote-reconnect-btn'));
    await waitFor(() => {
      expect(within(remotePane).getByTestId('remote-message-list')).toHaveTextContent(
        'Revised Q1 quote uploaded on Studio Linux',
      );
    });
    expect(within(remotePane).getByTestId('remote-composer-input')).toHaveValue(
      'Confirm 50-seat volume discount on Friday',
    );

    // Send synced message to Home conversation
    fireEvent.click(within(remotePane).getByTestId('remote-send-btn'));
    await waitFor(() => {
      expect(within(remotePane).getByTestId('remote-message-list')).toHaveTextContent(
        'Confirm 50-seat volume discount on Friday',
      );
      expect(within(remotePane).getByTestId('remote-composer-input')).toHaveValue('');
    });

    // Revoke this device from Home -> immediate lock-out & denied reconnect
    revokeLocalPeerFromSimulatedHome('Laptop revoked during security review');
    await useComputersStore.getState().loadOverview();
    await waitFor(() => {
      expect(within(remotePane).getByTestId('remote-revoked-lock')).toBeInTheDocument();
    });
  });

  it('home_mode_generates_single_use_invite_records_unpaired_rejection_and_revokes_paired_peer', async () => {
    seedProviders();
    // Seed a paired Linux peer on Home + an unpaired attempt
    const now = Date.now();
    window.localStorage.setItem(
      BROWSER_COMPUTERS_STORAGE_KEY,
      JSON.stringify({
        identity: {
          deviceId: 'dev-home-win-01',
          displayName: 'Home Workstation',
          platform: 'windows',
          fingerprint: 'A4F1-9C20-7E8B-11D4',
          role: 'home',
          lanEnabled: true,
          lanPort: 48160,
          discoveryEnabled: true,
          createdAt: now - 50_000,
          updatedAt: now - 50_000,
        },
        lanAdvertisedHost: '192.168.1.42',
        invites: [],
        pairedComputers: [
          {
            deviceId: 'dev-peer-linux-02',
            relation: 'peer_client',
            displayName: 'ThinkPad Linux',
            platform: 'linux',
            fingerprint: '9F12-44C0-BB81-02AA',
            scope: 'workspace_read_write',
            routeKind: 'lan',
            lastEndpoint: '192.168.1.77:51022',
            status: 'paired',
            pairedAt: now - 20_000,
            lastSeenAt: now - 5_000,
            revokedAt: null,
            revokedReason: '',
            online: true,
          },
        ],
        activeHome: null,
        activity: [],
        simulatedHome: null,
      }),
    );
    const denied = simulateUnpairedAccessAttempt('Unpaired Guest Laptop', '192.168.1.99:54120');
    expect(denied.denied).toBe(true);
    expect(denied.code).toBe('PAIRING_REQUIRED');

    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Settings — Open profile and theme menu/i }),
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /Paired Computers/i }));

    const workspace = await screen.findByTestId('computers-workspace');
    // Unpaired denial is visible in Network Activity Log
    const log = await within(workspace).findByTestId('computers-activity-log');
    expect(log).toHaveTextContent('Unpaired blocked');
    expect(log).toHaveTextContent('Unpaired Guest Laptop');

    // Generate single-use 10-minute invite
    fireEvent.click(within(workspace).getByTestId('computers-mode-share'));
    fireEvent.click(within(workspace).getByTestId('computers-generate-invite'));
    const codeEl = await within(workspace).findByTestId('computers-invite-code');
    expect(codeEl.textContent).toMatch(/^mbots-lan:\/\/1\/192\.168\.1\.42:48160\//);

    // Revoke ThinkPad Linux with explicit confirmation
    fireEvent.click(within(workspace).getByTestId('computers-revoke-dev-peer-linux-02'));
    fireEvent.click(within(workspace).getByTestId('computers-confirm-revoke-dev-peer-linux-02'));
    await waitFor(() => {
      expect(within(workspace).getByTestId('computers-paired-list')).toHaveTextContent('Revoked');
      expect(within(workspace).getByTestId('computers-activity-log')).toHaveTextContent(
        'Access revoked',
      );
    });
  });
});
