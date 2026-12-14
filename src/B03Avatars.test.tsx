import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import * as api from './lib/api';
import { resetBrowserApiState, type ActionApproval } from './lib/api';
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
import { useThemeStore } from './stores/themeStore';
import { useToastStore } from './stores/toastStore';

function resetAll() {
  teardownAutomationEventSubscription();
  resetBrowserApiState();
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
  delete document.documentElement.dataset.avatarPalette;
  delete document.documentElement.dataset.reducedMotion;
  useThemeStore.setState({
    preference: 'light',
    resolved: 'light',
    avatarPalette: 'color',
    motionPreference: 'standard',
    systemReducedMotion: false,
    reducedMotion: false,
    hydrated: false,
  });
  useBotActivityStore.getState().reset();
  useRolesStore.getState().reset();
  useMinionsStore.getState().reset();
  useChatStore.getState().reset();
  useChannelsStore.getState().reset();
  useAppsStore.getState().reset();
  useBrowserStore.getState().reset();
  useAutomationsStore.getState().reset();
  useProvidersStore.getState().reset();
  useToastStore.setState({ toasts: [] });
}

function makeApproval(overrides: Partial<ActionApproval>): ActionApproval {
  return {
    id: 'ap-northstar',
    threadId: null,
    channelId: null,
    messageId: null,
    minionId: null,
    minionName: 'Bramble',
    minionRoleName: 'Sales Executive',
    minionCharacterId: 'bramble',
    minionPaletteId: 'sky',
    appId: 'app-gmail',
    appName: 'Gmail',
    appIconKey: 'mail',
    toolName: 'gmail_send_email',
    actionTitle: 'Send Northstar Follow-up',
    riskLevel: 'send',
    summaryFields: [
      { label: 'To', value: 'elena@northstar.example' },
      { label: 'Subject', value: 'Studio Pro pricing for Northstar' },
    ],
    argumentsJson: '{"to":"elena@northstar.example"}',
    status: 'pending',
    decisionNote: null,
    resultSummary: null,
    createdAt: Date.now(),
    decidedAt: null,
    completedAt: null,
    ...overrides,
  };
}

describe('B.03 expressive bot avatars, saved looks, preferences, and integrated live surfaces', () => {
  beforeEach(() => {
    resetAll();
  });

  it('preserves existing bot saved palettes while applying approved defaults and Lilac swatch for new hires', async () => {
    await useRolesStore.getState().loadRoles();
    // Pre-existing bot with custom saved palette ('coral') must be preserved unchanged
    const existingBramble = await useMinionsStore.getState().hireMinion({
      name: 'Legacy Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'coral',
    });

    render(<App />);
    const sidebar = await screen.findByRole('complementary', { name: /team sidebar/i });
    const legacyRow = within(sidebar).getByRole('button', { name: /legacy bramble/i });
    const legacySvg = legacyRow.querySelector('svg.bot-avatar');
    expect(legacySvg).toHaveAttribute('data-bot', 'bramble');
    expect(legacySvg).toHaveAttribute('data-palette', 'coral');

    // Open Hire modal -> new hires get approved defaults: Bramble=sky, Cobalt=amber, Mochi=lilac
    fireEvent.click(screen.getByRole('button', { name: /hire a minion/i }));
    const dialog = await screen.findByRole('dialog', { name: /hire a minion/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    // Step 2 preview defaults to Bramble + Sky (neutral static face)
    const previewSvg = dialog.querySelector('svg.bot-avatar');
    expect(previewSvg).toHaveAttribute('data-bot', 'bramble');
    expect(previewSvg).toHaveAttribute('data-palette', 'sky');
    expect(previewSvg).toHaveAttribute('data-expression', 'idle');
    expect(previewSvg).toHaveAttribute('data-static', 'true');

    // Picking Cobalt selects Amber default; picking Mochi selects Lilac default
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Cobalt' }));
    expect(dialog.querySelector('svg.bot-avatar')).toHaveAttribute('data-palette', 'amber');

    fireEvent.click(within(dialog).getByRole('radio', { name: 'Mochi' }));
    expect(dialog.querySelector('svg.bot-avatar')).toHaveAttribute('data-palette', 'lilac');
    expect(within(dialog).getByRole('radio', { name: 'Lilac' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Ensure all 9 palette swatches are available
    const paletteGroup = within(dialog).getByRole('radiogroup', { name: /color palette/i });
    expect(within(paletteGroup).getAllByRole('radio')).toHaveLength(9);

    // Existing bot's saved palette is still coral
    expect(
      useMinionsStore.getState().minions.find((m) => m.id === existingBramble.id)?.paletteId,
    ).toBe('coral');
  });

  it('switches Settings > Appearance Bot faces Colour/Mono and Motion Standard/Static independently of theme', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Bramble' });

    // Defaults to Colour & Standard motion
    await waitFor(() => {
      expect(document.documentElement.dataset.avatarPalette).toBe('color');
      expect(document.documentElement.dataset.reducedMotion).toBe('false');
    });

    // Switch Bot faces -> Mono (independent of Light theme)
    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^mono$/i }));
    expect(document.documentElement.dataset.avatarPalette).toBe('mono');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    // Switch Motion -> Static (independent of theme & palette)
    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^static$/i }));
    expect(document.documentElement.dataset.reducedMotion).toBe('true');
    expect(document.documentElement.dataset.avatarPalette).toBe('mono');

    // Switch Theme -> Dark keeps Mono & Static intact
    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^dark$/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.avatarPalette).toBe('mono');
    expect(document.documentElement.dataset.reducedMotion).toBe('true');

    // Switch Bot faces back to Colour -> restores original palette without changing Dark theme
    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^colour$/i }));
    expect(document.documentElement.dataset.avatarPalette).toBe('color');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(screen.getByRole('complementary').querySelector('svg.bot-avatar')).toHaveAttribute(
      'data-palette',
      'sky',
    );
  });

  it('propagates live expressions across Pinned, Team, Chat, Profile, Org Chart, Briefing, and preserves delegated thread links', async () => {
    await useRolesStore.getState().loadRoles();
    const cobalt = await useMinionsStore.getState().hireMinion({
      name: 'Cobalt',
      roleId: 'ceo',
      characterId: 'cobalt',
      paletteId: 'amber',
    });
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    await useMinionsStore.getState().setPinned(cobalt.id, true);
    await useMinionsStore.getState().setPinned(bramble.id, true);
    await useMinionsStore.getState().setManager(bramble.id, cobalt.id);

    const cobaltThreads = await useChatStore.getState().loadThreads(cobalt.id);
    const cobaltMain = cobaltThreads.find((t) => t.isMain)!;
    const managerSideThread = await useChatStore
      .getState()
      .createThread(cobalt.id, 'Northstar Deal');
    await useChatStore.getState().selectThread(cobalt.id, cobaltMain.id);

    const channel = await useChannelsStore.getState().createChannel({
      name: 'Sales Desk',
      description: 'Deal approvals',
      memberIds: [bramble.id, cobalt.id],
    });
    useChannelsStore.getState().selectChannel(null);
    useMinionsStore.getState().selectMinion(bramble.id);

    await useAppsStore.getState().saveComposioKey('comp_b03_fixture_5678');
    const { app: gmailApp } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });
    const { app: slackApp } = await useAppsStore.getState().connectComposio({
      toolkit: 'slack',
      name: 'Slack',
      category: 'messaging',
      iconKey: 'message',
    });
    await useAppsStore.getState().setMinionAppAccess(bramble.id, gmailApp.id, 'ask_to_act');
    await useAppsStore.getState().setMinionAppAccess(bramble.id, slackApp.id, 'ask_to_act');

    // Two simultaneous approvals belonging to Bramble:
    // 1. Delegated request in Cobalt's side thread (acting bot = Bramble, thread owner = Cobalt)
    // 2. Channel request in #Sales Desk (acting bot = Bramble)
    const delegatedCard = makeApproval({
      id: 'ap-delegated',
      threadId: managerSideThread.id,
      channelId: null,
      minionId: bramble.id,
      minionName: 'Bramble',
      appId: gmailApp.id,
      actionTitle: 'Send Northstar Follow-up',
    });
    const channelCard = makeApproval({
      id: 'ap-channel',
      threadId: null,
      channelId: channel.id,
      minionId: bramble.id,
      minionName: 'Bramble',
      appId: slackApp.id,
      appIconKey: 'message',
      actionTitle: 'Post Deal Update',
      appName: 'Slack',
    });

    const decideSpy = vi.spyOn(api, 'decideActionApproval').mockImplementation(
      async (id, approved, note) => {
        const base = id === delegatedCard.id ? delegatedCard : channelCard;
        return {
          ...base,
          status: approved ? 'completed' : 'declined',
          decisionNote: approved ? null : (note ?? null),
          decidedAt: Date.now(),
          completedAt: Date.now(),
        };
      },
    );

    try {
      useAppsStore.setState({ loaded: true });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: delegatedCard });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: channelCard });

      render(<App />);

      const sidebar = await screen.findByRole('complementary', { name: /team sidebar/i });

      // Pinned tile for Bramble has accessible name "Bramble" + accessible description "Waiting for approval"
      const pinnedSection = within(sidebar).getByRole('region', { name: /pinned minions/i });
      const bramblePin = within(pinnedSection).getByRole('button', { name: 'Bramble' });
      expect(bramblePin).toHaveAttribute('aria-description', 'Waiting for approval');
      expect(bramblePin.querySelector('svg.bot-avatar')).toHaveAttribute(
        'data-expression',
        'waiting',
      );
      expect(bramblePin.querySelector('svg.bot-avatar')).toHaveAttribute('aria-hidden', 'true');

      // Team list 28px row shows Bramble waiting with plain status text
      const brambleRow = within(sidebar).getByRole('button', {
        name: /Bramble.*Waiting for approval/i,
      });
      const rowSvg = brambleRow.querySelector('svg.bot-avatar');
      expect(rowSvg).toHaveAttribute('width', '28');
      expect(rowSvg).toHaveAttribute('data-expression', 'waiting');

      // Chat header also shows Bramble waiting
      const chatMain = screen.getByRole('main', { name: /chat with bramble/i });
      expect(chatMain.querySelector('header svg.bot-avatar')).toHaveAttribute(
        'data-expression',
        'waiting',
      );

      // Cobalt finishes a separate task -> Bramble MUST remain waiting
      act(() => {
        useBotActivityStore.getState().onChatStart(cobalt.id, cobaltMain.id, 'msg-cobalt-1');
        useBotActivityStore.getState().onChatEvent({
          kind: 'done',
          threadId: cobaltMain.id,
          minionId: cobalt.id,
          messageId: 'msg-cobalt-1',
          delta: null,
          toolEvent: null,
          message: null,
          error: null,
        });
      });
      expect(bramblePin.querySelector('svg.bot-avatar')).toHaveAttribute(
        'data-expression',
        'waiting',
      );
      const cobaltPin = within(pinnedSection).getByRole('button', { name: 'Cobalt' });
      expect(cobaltPin.querySelector('svg.bot-avatar')).toHaveAttribute(
        'data-expression',
        'success',
      );

      // Org Chart reflects live state for both bots
      fireEvent.click(screen.getByRole('button', { name: /open team org chart/i }));
      const orgDialog = await screen.findByRole('dialog', { name: /team org chart/i });
      expect(within(orgDialog).getByText('Waiting for approval')).toBeInTheDocument();
      fireEvent.click(within(orgDialog).getByRole('button', { name: 'Done' }));

      // Profile header reflects live state at large size
      fireEvent.click(screen.getByRole('button', { name: /open bramble profile/i }));
      const profileMain = await screen.findByRole('main', { name: /bramble profile/i });
      expect(profileMain.querySelector('header svg.bot-avatar')).toHaveAttribute(
        'data-expression',
        'waiting',
      );
      expect(within(profileMain).getByText('Waiting for approval')).toBeInTheDocument();

      // Open Briefing: decline delegatedCard -> Bramble STILL waiting because channelCard is unresolved
      fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
      const briefingMain = await screen.findByRole(
        'main',
        { name: /morning business briefing/i },
        { timeout: 3000 },
      );
      const delRegion = await within(briefingMain).findByRole('region', {
        name: /approval request: send northstar follow-up in gmail/i,
      });
      expect(delRegion.querySelector('svg.bot-avatar')).toHaveAttribute(
        'data-expression',
        'waiting',
      );

      fireEvent.click(within(delRegion).getByRole('button', { name: /^decline$/i }));
      fireEvent.click(within(delRegion).getByRole('button', { name: /confirm decline/i }));
      expect(await within(delRegion).findByText(/nothing was sent or changed/i)).toBeInTheDocument();

      // Card avatar switches to neutral idle (never smiles on decline), while Bramble stays waiting for channelCard
      expect(delRegion.querySelector('svg.bot-avatar')).toHaveAttribute('data-expression', 'idle');
      expect(bramblePin.querySelector('svg.bot-avatar')).toHaveAttribute(
        'data-expression',
        'waiting',
      );

      // Review in chat on delegated card still opens Cobalt's exact original side thread ("Northstar Deal")
      fireEvent.click(within(delRegion).getByRole('button', { name: /review in chat/i }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Cobalt' })).toBeInTheDocument();
      expect(await screen.findByText(/Thread: Northstar Deal/i)).toBeInTheDocument();

      // Decline the second approval -> Bramble returns to idle (NOT smiling!)
      act(() => {
        useAppsStore.getState().applyApprovalEvent({
          kind: 'updated',
          approval: { ...channelCard, status: 'declined', completedAt: Date.now() },
        });
      });
      expect(bramblePin.querySelector('svg.bot-avatar')).toHaveAttribute('data-expression', 'idle');
      expect(bramblePin).toHaveAttribute('aria-description', 'Resting');

      // No prototype simulator or debug controls anywhere in production UI
      expect(screen.queryByText(/local preview/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^reset$/i })).not.toBeInTheDocument();
    } finally {
      decideSpy.mockRestore();
    }
  }, 12_000);
});
