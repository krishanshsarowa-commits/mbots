import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  createMinion,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import { resetBrowserMuseState } from './lib/browserMuse';
import { stripMarkdownForSpeech } from './lib/museVoiceEngine';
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

describe('MU.03 Voice Input & Realtime Voice Conversation Mode', () => {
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

  it('strips_markdown_for_speech_cleanly', () => {
    expect(stripMarkdownForSpeech('- **Bramble**: prepared `Q1` brief.')).toBe(
      'Bramble: prepared Q1 brief.',
    );
  });

  it('runs_live_voice_turns_persists_transcript_keeps_proposals_gated_and_masks_cloud_keys', async () => {
    seedProviders();
    await createMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);

    // 1. Open M Muse and launch Live Voice modal
    fireEvent.click(await screen.findByTestId('switch-to-muse-rail'));
    await screen.findByTestId('muse-workspace');

    fireEvent.click(screen.getByTestId('muse-open-voice'));
    const modal = await screen.findByTestId('muse-voice-modal');
    expect(screen.getByTestId('muse-voice-orb')).toHaveAttribute('data-voice-state', 'idle');

    // 2. Speak/send a live voice turn -> appears in saved transcript
    const fallbackInput = screen.getByTestId('muse-voice-fallback-input');
    fireEvent.change(fallbackInput, {
      target: { value: 'Coordinate Bramble to review active leads.' },
    });
    fireEvent.click(screen.getByTestId('muse-voice-fallback-send'));

    await waitFor(() => {
      expect(screen.getByTestId('muse-voice-transcript')).toHaveTextContent(/Bramble/i);
    });

    // 3. Spoken proposal request NEVER auto-hires -> shows "Review on screen" safety badge
    const teamBefore = useMinionsStore.getState().minions.length;
    fireEvent.change(screen.getByTestId('muse-voice-fallback-input'), {
      target: { value: 'Hire a new Marketing bot to draft updates.' },
    });
    fireEvent.click(screen.getByTestId('muse-voice-fallback-send'));

    await waitFor(() => {
      expect(screen.getByTestId('muse-voice-transcript')).toHaveTextContent(/Review on screen/i);
    });
    expect(useMinionsStore.getState().minions.length).toBe(teamBefore);

    // 4. Open Voice Settings -> switch to Cloud Realtime & save key -> masked hint ONLY, zero raw secret stored
    fireEvent.click(screen.getByTestId('muse-voice-tab-settings'));
    await screen.findByTestId('muse-voice-settings');

    fireEvent.click(screen.getByTestId('muse-voice-mode-cloud_realtime'));
    await screen.findByTestId('muse-voice-cloud-panel');

    const rawSecret = 'sk-secret-realtime-99887766';
    fireEvent.change(screen.getByTestId('muse-voice-key-input'), {
      target: { value: rawSecret },
    });
    fireEvent.click(screen.getByTestId('muse-voice-key-save'));

    const savedBadge = await screen.findByTestId('muse-voice-key-saved');
    expect(savedBadge).toHaveTextContent('sk-…7766');
    expect(savedBadge.textContent).not.toContain(rawSecret);
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i)!;
      expect(window.localStorage.getItem(k)).not.toContain(rawSecret);
    }

    // Clear key cleanly
    fireEvent.click(screen.getByTestId('muse-voice-key-clear'));
    await waitFor(() => {
      expect(screen.queryByTestId('muse-voice-key-saved')).not.toBeInTheDocument();
    });

    // Plain-English copy audit inside Voice modal
    const modalText = modal.textContent ?? '';
    for (const forbidden of ['CLI', 'JSON', 'SQL', 'sqlite', 'AGENTS.md', 'MCP']) {
      expect(modalText).not.toContain(forbidden);
    }

    // 5. Close Voice modal -> turns & pending Hire Proposal Card persisted right in M Muse chat!
    fireEvent.click(screen.getByTestId('muse-voice-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('muse-voice-modal')).not.toBeInTheDocument();
    });
    expect(await screen.findByTestId('muse-proposal-card')).toHaveAttribute(
      'data-proposal-status',
      'pending',
    );
  });
});
