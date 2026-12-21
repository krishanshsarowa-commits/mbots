import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from './App';
import { resetBrowserApiState, setBrowserMockProviders } from './lib/api';
import {
  resetBrowserComputersState,
  seedSimulatedLanHome,
  seedSimulatedRouteHome,
  setSimulatedRouteAuth,
  setSimulatedRouteHomeOnline,
  type SimulatedLanHomeFixture,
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

function makeSimulatedHome(
  deviceId: string,
  displayName: string,
  platform: 'linux' | 'windows',
  fingerprint: string,
  host: string,
  port: number,
  inviteId: string,
  secret: string,
): SimulatedLanHomeFixture {
  const now = Date.now();
  return {
    deviceId,
    displayName,
    platform,
    fingerprint,
    host,
    port,
    online: true,
    revokedLocalDevice: false,
    validInvites: [
      {
        id: inviteId,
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
        id: `m-${deviceId}`,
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
        lastMessagePreview: `Latest update from ${displayName}`,
        lastMessageAt: now - 30_000,
        createdAt: now - 90_000,
        updatedAt: now - 30_000,
      },
    ],
    threadsByMinion: {
      [`m-${deviceId}`]: [
        {
          id: `thr-${deviceId}`,
          minionId: `m-${deviceId}`,
          title: 'Main chat',
          isMain: true,
          cliProvider: null,
          cliAccountId: null,
          cliSessionId: null,
          messageCount: 1,
          createdAt: now - 90_000,
          updatedAt: now - 30_000,
        },
      ],
    },
    messagesByThread: {
      [`thr-${deviceId}`]: [
        {
          id: `msg-${deviceId}-1`,
          threadId: `thr-${deviceId}`,
          role: 'assistant',
          content: `Connected to ${displayName} workspace cleanly.`,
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
  };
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

describe('Bucket B.18: Optional Tailscale and Cloudflare connections', () => {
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

  it('keeps Tailscale and Cloudflare OFF by default and requires Cloudflare Access policy confirmation before enabling', async () => {
    render(<App />);
    await openComputersView();

    const routesSection = screen.getByTestId('computers-routes-section');
    expect(within(routesSection).getByTestId('route-tab-tailscale')).toHaveTextContent(/Off/i);
    expect(within(routesSection).getByTestId('route-tab-cloudflare')).toHaveTextContent(/Off/i);

    // Switch to Cloudflare tab and try turning it ON without hostname / Access confirmation
    fireEvent.click(screen.getByTestId('route-tab-cloudflare'));
    await screen.findByTestId('route-panel-cloudflare');
    expect(screen.getByTestId('route-badge-cloudflare')).toHaveTextContent(/^Off$/i);

    fireEvent.change(screen.getByTestId('route-cf-hostname'), {
      target: { value: 'mbots.studio.example.com' },
    });
    fireEvent.click(screen.getByTestId('route-toggle-cloudflare'));

    // Still OFF because Cloudflare Access policy checkbox was not confirmed
    await waitFor(() => {
      expect(screen.getByTestId('computers-error-banner')).toHaveTextContent(
        /Cloudflare Access policy/i,
      );
    });
    expect(screen.getByTestId('route-badge-cloudflare')).toHaveTextContent(/^Off$/i);

    // Confirm Cloudflare Access policy -> now enables cleanly
    fireEvent.click(screen.getByTestId('route-cf-access-confirm'));
    fireEvent.click(screen.getByTestId('route-toggle-cloudflare'));
    await waitFor(() => {
      expect(screen.getByTestId('route-badge-cloudflare')).toHaveTextContent(/^On$/i);
    });
  });

  it('gives clear recovery next steps on missing/expired Tailscale and Cloudflare logins while LAN still works independently', async () => {
    setSimulatedRouteAuth('tailscale', {
      status: 'login_expired',
      detectedHost: 'studio-home.founder.ts.net',
      detectedTailnet: 'founder.ts.net',
    });
    setSimulatedRouteAuth('cloudflare', {
      status: 'login_expired',
      detectedHost: 'mbots.studio.example.com',
      detectedTailnet: null,
    });
    seedSimulatedLanHome(
      makeSimulatedHome(
        'dev-lan-home',
        'Office LAN Home',
        'linux',
        'E7C4-88A1-3F20-9B55',
        '192.168.1.50',
        48160,
        'inv-lan-1',
        'lan-secret-256bit-token',
      ),
    );

    render(<App />);
    await openComputersView();

    // 1. Expired Tailscale login shows useful recovery steps + tailscale login command
    fireEvent.click(screen.getByTestId('route-tab-tailscale'));
    fireEvent.click(screen.getByTestId('route-check-tailscale'));
    const tsStatus = await screen.findByTestId('route-status-tailscale');
    expect(tsStatus).toHaveTextContent(/Tailscale login expired/i);
    expect(tsStatus).toHaveTextContent(/tailscale login/i);
    expect(tsStatus).toHaveTextContent(/Local network \(LAN\) continues working independently/i);

    // 2. Expired Cloudflare Access login shows useful recovery steps + cloudflared access login command
    fireEvent.click(screen.getByTestId('route-tab-cloudflare'));
    fireEvent.change(screen.getByTestId('route-cf-hostname'), {
      target: { value: 'mbots.studio.example.com' },
    });
    fireEvent.click(screen.getByTestId('route-cf-access-confirm'));
    fireEvent.click(screen.getByTestId('route-toggle-cloudflare'));
    await waitFor(() => {
      expect(screen.getByTestId('route-badge-cloudflare')).toHaveTextContent(/^On$/i);
    });
    fireEvent.click(screen.getByTestId('route-check-cloudflare'));
    const cfStatus = await screen.findByTestId('route-status-cloudflare');
    expect(cfStatus).toHaveTextContent(/Cloudflare Access login for mbots\.studio\.example\.com expired/i);
    expect(cfStatus).toHaveTextContent(
      /cloudflared access login https:\/\/mbots\.studio\.example\.com/i,
    );

    // 3. Even while BOTH Tailscale & Cloudflare logins are expired, LAN pairs and connects cleanly!
    fireEvent.change(screen.getByTestId('computers-invite-input'), {
      target: {
        value:
          'mbots-lan://1/192.168.1.50:48160/inv-lan-1/lan-secret-256bit-token/E7C4-88A1',
      },
    });
    fireEvent.click(screen.getByTestId('computers-pair-submit'));

    const banner = await screen.findByTestId('computers-active-home');
    expect(banner).toHaveTextContent(/Office LAN Home/i);
    expect(banner).toHaveTextContent(/Connected · Encrypted LAN/i);
  });

  it('pairs, disconnects, reconnects, and revokes separately over Tailscale and Cloudflare while LAN stays independent', async () => {
    setSimulatedRouteAuth('tailscale', {
      status: 'ready',
      detectedHost: 'studio-home.founder.ts.net',
      detectedTailnet: 'founder.ts.net',
    });
    setSimulatedRouteAuth('cloudflare', {
      status: 'ready',
      detectedHost: 'mbots.studio.example.com',
      detectedTailnet: null,
    });

    seedSimulatedLanHome(
      makeSimulatedHome(
        'dev-lan-home',
        'Office LAN Home',
        'linux',
        'E7C4-88A1-3F20-9B55',
        '192.168.1.50',
        48160,
        'inv-lan-1',
        'lan-secret-token',
      ),
    );
    seedSimulatedRouteHome(
      'tailscale',
      makeSimulatedHome(
        'dev-ts-home',
        'Studio Tailscale Home',
        'linux',
        'B19A-44C2-77E0-19DF',
        '100.64.0.10',
        48162,
        'inv-ts-1',
        'ts-secret-token',
      ),
    );
    seedSimulatedRouteHome(
      'cloudflare',
      makeSimulatedHome(
        'dev-cf-home',
        'Studio Cloudflare Home',
        'windows',
        'C44F-21B9-88D3-601A',
        'mbots.studio.example.com',
        48163,
        'inv-cf-1',
        'cf-secret-token',
      ),
    );

    render(<App />);
    await openComputersView();

    // 1. Pair over LAN
    fireEvent.change(screen.getByTestId('computers-invite-input'), {
      target: {
        value: 'mbots-lan://1/192.168.1.50:48160/inv-lan-1/lan-secret-token/E7C4-88A1',
      },
    });
    fireEvent.click(screen.getByTestId('computers-pair-submit'));
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home')).toHaveTextContent(
        /Office LAN Home/i,
      );
      expect(screen.getByTestId('computers-active-home-status')).toHaveTextContent(
        /Connected · Encrypted LAN/i,
      );
    });

    // 2. Pair over Tailscale (mbots-ts://1/...) -> disconnect -> reconnect
    fireEvent.change(screen.getByTestId('computers-invite-input'), {
      target: {
        value: 'mbots-ts://1/100.64.0.10:48162/inv-ts-1/ts-secret-token/B19A-44C2',
      },
    });
    fireEvent.click(screen.getByTestId('computers-pair-submit'));
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home')).toHaveTextContent(
        /Studio Tailscale Home/i,
      );
      expect(screen.getByTestId('computers-active-home-status')).toHaveTextContent(
        /Connected · Encrypted Tailscale/i,
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /^Disconnect$/i }));
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home-status')).toHaveTextContent(/Offline/i);
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reconnect$/i }));
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home')).toHaveTextContent(
        /Studio Tailscale Home/i,
      );
      expect(screen.getByTestId('computers-active-home-status')).toHaveTextContent(
        /Connected · Encrypted Tailscale/i,
      );
    });

    // 3. Pair over Cloudflare (mbots-cf://1/...) -> offline -> reconnect
    fireEvent.change(screen.getByTestId('computers-invite-input'), {
      target: {
        value: 'mbots-cf://1/mbots.studio.example.com/inv-cf-1/cf-secret-token/C44F-21B9',
      },
    });
    fireEvent.click(screen.getByTestId('computers-pair-submit'));
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home')).toHaveTextContent(
        /Studio Cloudflare Home/i,
      );
      expect(screen.getByTestId('computers-active-home-status')).toHaveTextContent(
        /Connected · Encrypted Cloudflare/i,
      );
    });
    setSimulatedRouteHomeOnline('cloudflare', false);
    fireEvent.click(screen.getByRole('button', { name: /^Disconnect$/i }));
    const cfReconnectBtn = await screen.findByRole('button', { name: /^Reconnect$/i });
    setSimulatedRouteHomeOnline('cloudflare', true);
    fireEvent.click(cfReconnectBtn);
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home')).toHaveTextContent(
        /Studio Cloudflare Home/i,
      );
      expect(screen.getByTestId('computers-active-home-status')).toHaveTextContent(
        /Connected · Encrypted Cloudflare/i,
      );
    });

    // 4. Revoke Tailscale peer and Cloudflare peer separately; LAN remains paired & reconnectable!
    fireEvent.click(screen.getByTestId('computers-revoke-dev-ts-home'));
    fireEvent.click(screen.getByTestId('computers-confirm-revoke-dev-ts-home'));
    await waitFor(() => {
      const pairedList = screen.getByTestId('computers-paired-list');
      expect(pairedList).toHaveTextContent(/Studio Tailscale Home/i);
      expect(pairedList).toHaveTextContent(/Revoked/i);
    });

    fireEvent.click(screen.getByTestId('computers-revoke-dev-cf-home'));
    fireEvent.click(screen.getByTestId('computers-confirm-revoke-dev-cf-home'));
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home')).toHaveTextContent(/Access revoked/i);
    });

    // Reconnect LAN Home cleanly after both remote routes are revoked
    fireEvent.click(screen.getByTestId('computers-connect-dev-lan-home'));
    await waitFor(() => {
      expect(screen.getByTestId('computers-active-home')).toHaveTextContent(
        /Office LAN Home/i,
      );
      expect(screen.getByTestId('computers-active-home-status')).toHaveTextContent(
        /Connected · Encrypted LAN/i,
      );
    });

    // 5. Verify route filter in Network activity log isolates each route cleanly
    fireEvent.click(screen.getByTestId('activity-route-filter-tailscale'));
    const activityLog = screen.getByTestId('computers-activity-log');
    expect(activityLog).toHaveTextContent(/Studio Tailscale Home/i);
    expect(activityLog).not.toHaveTextContent(/Studio Cloudflare Home/i);

    fireEvent.click(screen.getByTestId('activity-route-filter-cloudflare'));
    expect(activityLog).toHaveTextContent(/Studio Cloudflare Home/i);
    expect(activityLog).not.toHaveTextContent(/Studio Tailscale Home/i);

    fireEvent.click(screen.getByTestId('activity-route-filter-lan'));
    expect(activityLog).toHaveTextContent(/Office LAN Home/i);

    // 6. Share (Home) mode lets owner generate route-bound Tailscale and Cloudflare invites
    fireEvent.click(screen.getByTestId('computers-mode-share'));
    fireEvent.click(screen.getByTestId('route-tab-tailscale'));
    fireEvent.change(screen.getByTestId('route-ts-host'), {
      target: { value: '100.64.0.10' },
    });
    fireEvent.click(screen.getByTestId('route-toggle-tailscale'));
    await waitFor(() => {
      expect(screen.getByTestId('route-badge-tailscale')).toHaveTextContent(/^On$/i);
    });
    fireEvent.change(screen.getByTestId('computers-invite-route'), {
      target: { value: 'tailscale' },
    });
    fireEvent.click(screen.getByTestId('computers-generate-invite'));
    const inviteCode = await screen.findByTestId('computers-invite-code');
    expect(inviteCode.textContent).toMatch(/^mbots-ts:\/\/1\/100\.64\.0\.10:/);
  });
});
