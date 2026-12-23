import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  createMinion,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import {
  BROWSER_MUSE_MESSENGERS_KEY,
  resetBrowserMuseState,
} from './lib/browserMuse';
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

describe('MU.04 Local-First Telegram & WhatsApp Connectors', () => {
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

  it('defaults_off_masks_tokens_enforces_allowlist_tiered_approvals_loopback_qr_and_revoke', async () => {
    seedProviders();
    await createMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);

    // 1. Open M Muse and Messaging modal — both connectors MUST start OFF
    fireEvent.click(await screen.findByTestId('switch-to-muse-rail'));
    await screen.findByTestId('muse-workspace');

    fireEvent.click(screen.getByTestId('muse-open-messengers'));
    const modal = await screen.findByTestId('muse-messengers-modal');
    expect(screen.getByTestId('muse-tg-enable-switch')).toHaveAttribute('aria-checked', 'false');

    // 2. Enable Telegram and store a BotFather token -> masked hint ONLY, zero raw secret in localStorage
    fireEvent.click(screen.getByTestId('muse-tg-enable-switch'));
    await waitFor(() => {
      expect(screen.getByTestId('muse-tg-enable-switch')).toHaveAttribute('aria-checked', 'true');
    });

    const rawToken = '777888:SECRET-BOTFATHER-TOKEN-2026';
    fireEvent.change(screen.getByTestId('muse-tg-secret-input'), {
      target: { value: rawToken },
    });
    fireEvent.click(screen.getByTestId('muse-tg-secret-save'));

    const savedBadge = await screen.findByTestId('muse-tg-secret-saved');
    expect(savedBadge).toHaveTextContent('777…2026');
    expect(savedBadge.textContent).not.toContain(rawToken);
    const storedRaw = window.localStorage.getItem(BROWSER_MUSE_MESSENGERS_KEY) ?? '';
    expect(storedRaw).not.toContain(rawToken);

    // 3. Generate single-use 6-digit pairing code (raw code never stored in localStorage)
    fireEvent.click(screen.getByTestId('muse-tg-pair-btn'));
    const codeEl = await screen.findByTestId('muse-pairing-code-value');
    const pairCode = (codeEl.textContent ?? '').trim();
    expect(pairCode).toMatch(/^\d{6}$/);
    expect(window.localStorage.getItem(BROWSER_MUSE_MESSENGERS_KEY) ?? '').not.toContain(pairCode);

    // 4. Open offline security tester -> stranger denied before pairing
    fireEvent.click(screen.getByTestId('muse-msg-sim-toggle'));
    fireEvent.change(screen.getByTestId('muse-msg-sim-sender'), {
      target: { value: 'stranger-555' },
    });
    fireEvent.change(screen.getByTestId('muse-msg-sim-text'), {
      target: { value: 'Show all open deals' },
    });
    fireEvent.click(screen.getByTestId('muse-msg-sim-send'));

    await waitFor(() => {
      expect(screen.getByTestId('muse-msg-sim-result')).toHaveAttribute(
        'data-outcome',
        'denied_unpaired',
      );
    });

    // 5. Pair owner via 6-digit code
    fireEvent.change(screen.getByTestId('muse-msg-sim-sender'), {
      target: { value: 'owner-1001' },
    });
    fireEvent.change(screen.getByTestId('muse-msg-sim-text'), {
      target: { value: `/pair ${pairCode}` },
    });
    fireEvent.click(screen.getByTestId('muse-msg-sim-send'));
    await screen.findByTestId('muse-telegram-paired-card');

    // 6. Owner asks to hire a Marketing bot -> routine 4-digit code -> APPROVE creates real bot!
    const teamBefore = useMinionsStore.getState().minions.length;
    fireEvent.change(screen.getByTestId('muse-msg-sim-text'), {
      target: { value: 'Hire a Marketing bot for weekly campaigns' },
    });
    fireEvent.click(screen.getByTestId('muse-msg-sim-send'));
    const propCodeEl = await screen.findByTestId('muse-msg-sim-proposal-code');
    const apprCode = (propCodeEl.textContent ?? '').replace(/\D/g, '');
    expect(apprCode).toMatch(/^\d{4}$/);
    expect(useMinionsStore.getState().minions.length).toBe(teamBefore);

    fireEvent.change(screen.getByTestId('muse-msg-sim-text'), {
      target: { value: `APPROVE ${apprCode}` },
    });
    fireEvent.click(screen.getByTestId('muse-msg-sim-send'));

    await waitFor(() => {
      expect(screen.getByTestId('muse-msg-sim-result')).toHaveAttribute(
        'data-outcome',
        'approved',
      );
    });
    await waitFor(() => {
      expect(useMinionsStore.getState().minions.length).toBe(teamBefore + 1);
    });

    // 7. High-risk payment lock -> trying to approve in chat MUST be denied_high_risk
    fireEvent.click(screen.getByTestId('muse-msg-sim-high-risk'));
    await waitFor(() => {
      expect(useMuseStore.getState().messengersOverview?.pendingApprovals.some(
        (a) => a.status === 'blocked_desktop_only',
      )).toBe(true);
    });
    fireEvent.change(screen.getByTestId('muse-msg-sim-text'), {
      target: { value: 'APPROVE 9999' },
    });
    fireEvent.click(screen.getByTestId('muse-msg-sim-send'));
    await waitFor(() => {
      expect(screen.getByTestId('muse-msg-sim-result')).toHaveAttribute(
        'data-outcome',
        'denied_high_risk',
      );
    });

    // 8. Revoke access -> immediate lockout on next owner message
    fireEvent.click(screen.getByTestId('muse-tg-revoke'));
    await screen.findByTestId('muse-tg-pair-btn');
    fireEvent.change(screen.getByTestId('muse-msg-sim-text'), {
      target: { value: 'Are you still connected?' },
    });
    fireEvent.click(screen.getByTestId('muse-msg-sim-send'));
    await waitFor(() => {
      expect(screen.getByTestId('muse-msg-sim-result')).toHaveAttribute(
        'data-outcome',
        'denied_unpaired',
      );
    });

    // 9. WhatsApp tab -> defaults OFF, Local QR Bridge disclosure + loopback-only rejection
    fireEvent.click(screen.getByTestId('muse-msg-tab-whatsapp'));
    expect(screen.getByTestId('muse-wa-enable-switch')).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByTestId('muse-wa-mode-qr'));
    await screen.findByTestId('muse-wa-qr-disclosure');

    fireEvent.change(screen.getByTestId('muse-wa-qr-url'), {
      target: { value: 'https://remote.example.com/wa' },
    });
    fireEvent.click(screen.getByTestId('muse-wa-qr-save'));
    expect(await screen.findByTestId('muse-msg-error')).toHaveTextContent(/localhost|127\.0\.0\.1/i);

    fireEvent.change(screen.getByTestId('muse-wa-qr-url'), {
      target: { value: 'http://127.0.0.1:48170' },
    });
    fireEvent.click(screen.getByTestId('muse-wa-qr-save'));
    await waitFor(() => {
      expect(screen.queryByTestId('muse-msg-error')).not.toBeInTheDocument();
    });

    // 10. Security Log tab records all outcomes and uses strictly plain English
    fireEvent.click(screen.getByTestId('muse-msg-tab-log'));
    await screen.findByTestId('muse-msg-log-list');
    const outcomes = screen
      .getAllByTestId('muse-msg-log-row')
      .map((el) => el.getAttribute('data-outcome'));
    expect(outcomes).toContain('denied_unpaired');
    expect(outcomes).toContain('paired');
    expect(outcomes).toContain('approved');
    expect(outcomes).toContain('denied_high_risk');
    expect(outcomes).toContain('revoked');

    const modalText = modal.textContent ?? '';
    for (const forbidden of ['CLI', 'JSON', 'SQL', 'sqlite', 'AGENTS.md', 'MCP']) {
      expect(modalText).not.toContain(forbidden);
    }
  });
});
