import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import museV1Schema from '../shared/mobile-protocol/muse-v1.json';
import {
  MOBILE_PROTOCOL_VERSION,
  MUSE_MOBILE_EVENTS,
  MUSE_MOBILE_NAMESPACE_VERSION,
  MUSE_MOBILE_RPC_METHODS,
} from '../shared/mobile-protocol';
import App from './App';
import {
  createMinion,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import { resetBrowserMobileGateway } from './lib/browserMobileGateway';
import { resetBrowserMuseState } from './lib/browserMuse';
import { useAppsStore } from './stores/appsStore';
import { useAutomationsStore } from './stores/automationsStore';
import { useCalendarStore } from './stores/calendarStore';
import { useChatStore } from './stores/chatStore';
import { useComputersStore } from './stores/computersStore';
import { useCrmStore } from './stores/crmStore';
import { useLibraryStore } from './stores/libraryStore';
import { useMinionsStore } from './stores/minionsStore';
import { useMobileGatewayStore } from './stores/mobileGatewayStore';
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

describe('MU.05 M Bots Mobile Companion API (muse.* over mbots-mobile-v1)', () => {
  beforeEach(() => {
    resetBrowserApiState();
    resetBrowserMuseState();
    resetBrowserMobileGateway();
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
    useMobileGatewayStore.getState().reset();
    useMuseStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('exports_consistent_muse_v1_schema_matching_shared_typescript_contract', () => {
    expect(museV1Schema.protocol).toBe(MOBILE_PROTOCOL_VERSION);
    expect(museV1Schema.namespace).toBe(MUSE_MOBILE_NAMESPACE_VERSION);
    expect(museV1Schema.transport.defaultEnabled).toBe(false);
    expect(museV1Schema.transport.defaultPort).toBe(48164);

    const schemaMethods = Object.keys(museV1Schema.methods);
    expect(schemaMethods).toEqual([...MUSE_MOBILE_RPC_METHODS]);
    expect(schemaMethods).toHaveLength(14);

    const schemaEvents = Object.keys(museV1Schema.events);
    expect(schemaEvents).toEqual([...MUSE_MOBILE_EVENTS]);
    expect(schemaEvents).toHaveLength(4);

    expect(museV1Schema.scopes.read_only).toHaveLength(7);
    expect(museV1Schema.scopes.full_control).toEqual([...MUSE_MOBILE_RPC_METHODS]);
    for (const m of museV1Schema.scopes.read_only) {
      expect(museV1Schema.methods[m as keyof typeof museV1Schema.methods].scope).toBe('read_only');
    }
    expect(museV1Schema.methods['muse.approvals.resolve'].params.properties.targetKind.enum).toContain(
      'messenger_high_risk',
    );
  });

  it('jumps_from_muse_to_phone_access_shows_muse_v1_companion_card_and_generates_qr', async () => {
    seedProviders();
    await createMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);

    // 1. Open M Muse and click the 1-click "Mobile App · Phone Access" button
    fireEvent.click(await screen.findByTestId('switch-to-muse-rail'));
    await screen.findByTestId('muse-workspace');
    fireEvent.click(screen.getByTestId('muse-open-phone-access'));

    // 2. Arrives in Phone Access (default OFF) showing the M Muse Companion API (`muse-v1`) card
    const region = await screen.findByRole('region', { name: 'Phone Access' });
    expect(region).toHaveTextContent('Off by default');

    const card = await screen.findByTestId('phone-muse-companion-card');
    expect(screen.getByTestId('phone-muse-namespace-badge')).toHaveTextContent('muse-v1');
    expect(card).toHaveTextContent('14 calls · 4 live events');

    // 3. Expand "Inspect calls" drawer -> lists all 14 muse.* methods and 4 live push events
    fireEvent.click(screen.getByTestId('phone-muse-methods-toggle'));
    const drawer = await screen.findByTestId('phone-muse-methods-drawer');
    for (const method of ['muse.overview', 'muse.send', 'muse.spaces.create', 'muse.approvals.resolve']) {
      expect(drawer).toHaveTextContent(method);
    }
    for (const ev of ['muse.delta', 'muse.task.updated', 'muse.heartbeat', 'muse.approval.requested']) {
      expect(drawer).toHaveTextContent(ev);
    }

    // 4. Generate QR & Pairing Code works cleanly and turns Phone Access on
    fireEvent.click(screen.getByRole('button', { name: /Generate QR & Code/i }));
    const codeEl = await screen.findByTestId('mobile-pairing-code');
    expect((codeEl.textContent ?? '').trim()).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await waitFor(() => {
      expect(region).toHaveTextContent(/Listening · Port 48164/i);
    });

    // 5. Plain-English copy audit on the M Muse Companion API card
    const cardText = card.textContent ?? '';
    for (const forbidden of ['CLI', 'JSON', 'SQL', 'sqlite', 'AGENTS.md', 'MCP']) {
      expect(cardText).not.toContain(forbidden);
    }
  });
});
