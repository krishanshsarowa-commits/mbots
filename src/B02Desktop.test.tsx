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
  document.documentElement.classList.remove('dark');
  useThemeStore.setState({ preference: 'light', resolved: 'light', hydrated: false });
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
    id: 'ap-default',
    threadId: null,
    channelId: null,
    messageId: null,
    minionId: null,
    minionName: 'Bramble',
    minionRoleName: 'Sales Executive',
    minionCharacterId: 'bramble',
    minionPaletteId: 'amber',
    appId: 'app-gmail',
    appName: 'Gmail',
    appIconKey: 'mail',
    toolName: 'gmail_send_email',
    actionTitle: 'Send Email',
    riskLevel: 'send',
    summaryFields: [
      { label: 'To', value: 'elena@northstar.example' },
      { label: 'Subject', value: 'Studio Pro pricing for Northstar' },
    ],
    argumentsJson: '{"to":"elena@northstar.example","subject":"Studio Pro pricing for Northstar"}',
    status: 'pending',
    decisionNote: null,
    resultSummary: null,
    createdAt: Date.now(),
    decidedAt: null,
    completedAt: null,
    ...overrides,
  };
}

describe('B.02 desktop theme, navigation, drafts, and Briefing approval protections', () => {
  beforeEach(() => {
    resetAll();
  });

  it('preserves drafts across bots, channels, rail views, collapsible team list, and settings modals', async () => {
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'amber',
    });
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    await useChannelsStore.getState().createChannel({
      name: 'Team HQ',
      description: 'Shared room',
      memberIds: [bramble.id, mochi.id],
    });
    useChannelsStore.getState().selectChannel(null);
    useMinionsStore.getState().selectMinion(bramble.id);

    render(<App />);

    // Type draft in Bramble chat
    const brambleComposer = await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.change(brambleComposer, { target: { value: 'Follow up with Northstar on Thursday' } });
    expect(brambleComposer).toHaveValue('Follow up with Northstar on Thursday');

    // Switch to channel #Team HQ and leave a channel draft
    const sidebar = screen.getByRole('complementary', { name: /team sidebar/i });
    fireEvent.click(within(sidebar).getByRole('button', { name: /#Team HQ/i }));
    const channelComposer = await screen.findByRole('textbox', { name: /message #team hq/i });
    fireEvent.change(channelComposer, { target: { value: '@Mochi share Q4 numbers' } });

    // Switch to Mochi and leave a draft there too
    fireEvent.click(within(sidebar).getByRole('button', { name: /^Mochi/i }));
    const mochiComposer = await screen.findByRole('textbox', { name: /message mochi/i });
    fireEvent.change(mochiComposer, { target: { value: 'Check runway forecast' } });

    // Collapse team list -> chat and draft stay active, focus moves cleanly to Expand button
    fireEvent.click(screen.getByRole('button', { name: /collapse team list/i }));
    expect(screen.queryByLabelText(/team list panel/i)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /message mochi/i })).toHaveValue('Check runway forecast');

    // Navigate via rail to Briefing, then Schedules, then back to Team
    fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
    expect(await screen.findByRole('main', { name: /morning business briefing/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /open automations/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Automations' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
    expect(await screen.findByRole('textbox', { name: /message mochi/i })).toHaveValue('Check runway forecast');

    // Open Settings -> AI Providers workspace, close it with Escape, draft survives and focus returns
    const settingsBtn = screen.getByRole('button', { name: /open profile and theme menu/i });
    fireEvent.click(settingsBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: /ai providers/i }));
    expect(await screen.findByRole('main', { name: /ai providers/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('main', { name: /ai providers/i })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('textbox', { name: /message mochi/i })).toHaveValue('Check runway forecast');
    await waitFor(() => expect(settingsBtn).toHaveFocus());

    // Open Mochi profile and return to chat -> draft survives
    fireEvent.click(screen.getByRole('button', { name: /open mochi profile/i }));
    fireEvent.click(await screen.findByRole('button', { name: /back to chat/i }));
    expect(await screen.findByRole('textbox', { name: /message mochi/i })).toHaveValue('Check runway forecast');

    // Expand team list and verify Bramble and #Team HQ drafts are still intact
    fireEvent.click(screen.getByRole('button', { name: /expand team list/i }));
    fireEvent.click(within(sidebar).getByRole('button', { name: /^Bramble/i }));
    expect(await screen.findByRole('textbox', { name: /message bramble/i })).toHaveValue(
      'Follow up with Northstar on Thursday',
    );
    fireEvent.click(within(sidebar).getByRole('button', { name: /#Team HQ/i }));
    expect(await screen.findByRole('textbox', { name: /message #team hq/i })).toHaveValue(
      '@Mochi share Q4 numbers',
    );
  }, 12_000);

  it('handles simultaneous pending cards in Briefing independently, retains outcomes for the visit, and links to exact thread and channel', async () => {
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'amber',
    });
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    const brambleThreads = await useChatStore.getState().loadThreads(bramble.id);
    const mainThread = brambleThreads.find((t) => t.isMain)!;
    const sideThread = await useChatStore.getState().createThread(bramble.id, 'Northstar Follow-up');
    // Switch Bramble back to Main chat so Review in chat must target the exact side thread
    await useChatStore.getState().selectThread(bramble.id, mainThread.id);

    const channel = await useChannelsStore.getState().createChannel({
      name: 'Launch Room',
      description: 'Launch approvals',
      memberIds: [bramble.id, mochi.id],
    });
    useChannelsStore.getState().selectChannel(null);
    useMinionsStore.getState().selectMinion(bramble.id);

    await useAppsStore.getState().saveComposioKey('comp_b02_fixture_1234');
    const { app: gmailApp } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });
    const { app: stripeApp } = await useAppsStore.getState().connectComposio({
      toolkit: 'stripe',
      name: 'Stripe',
      category: 'payments',
      iconKey: 'credit-card',
    });
    await useAppsStore.getState().setMinionAppAccess(bramble.id, gmailApp.id, 'ask_to_act');
    await useAppsStore.getState().setMinionAppAccess(mochi.id, stripeApp.id, 'ask_to_act');

    const cardThread = makeApproval({
      id: 'ap-thread-1',
      threadId: sideThread.id,
      channelId: null,
      minionId: bramble.id,
      minionName: 'Bramble',
      appId: gmailApp.id,
      actionTitle: 'Send Northstar Reply',
      appName: 'Gmail',
      summaryFields: [
        { label: 'To', value: 'elena@northstar.example' },
        { label: 'Body', value: 'Line '.repeat(120) },
      ],
    });
    const cardChannel = makeApproval({
      id: 'ap-channel-1',
      threadId: null,
      channelId: channel.id,
      minionId: mochi.id,
      minionName: 'Mochi',
      minionRoleName: 'CFO',
      minionCharacterId: 'mochi',
      minionPaletteId: 'mint',
      appId: stripeApp.id,
      actionTitle: 'Create Invoice',
      appName: 'Stripe',
      appIconKey: 'credit-card',
      riskLevel: 'money',
      summaryFields: [{ label: 'Amount', value: '$450.00 USD' }],
      argumentsJson: '{"amount":"$450.00 USD"}',
    });

    const decideSpy = vi.spyOn(api, 'decideActionApproval').mockImplementation(
      async (id, approved, note) => {
        const base = id === cardThread.id ? cardThread : cardChannel;
        return {
          ...base,
          status: approved ? 'completed' : 'declined',
          decisionNote: approved ? null : (note ?? null),
          resultSummary: approved ? 'Invoice created' : null,
          decidedAt: Date.now(),
          completedAt: Date.now(),
        };
      },
    );

    try {
      // Seed appsStore with both simultaneous pending approvals
      useAppsStore.setState({ loaded: true });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: cardThread });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: cardChannel });

      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
      const briefingMain = await screen.findByRole('main', { name: /morning business briefing/i });

      const threadRegion = await within(briefingMain).findByRole('region', {
        name: /approval request: send northstar reply in gmail/i,
      });
      const channelRegion = await within(briefingMain).findByRole('region', {
        name: /approval request: create invoice in stripe/i,
      });

      // Sticky action footer is present on each card independently
      expect(threadRegion.querySelector('[data-approval-sticky-footer="true"]')).toBeInTheDocument();
      expect(channelRegion.querySelector('[data-approval-sticky-footer="true"]')).toBeInTheDocument();

      // Test Escape focus return on Card 1 decline note
      fireEvent.click(within(threadRegion).getByRole('button', { name: /^decline$/i }));
      const noteInput = within(threadRegion).getByRole('textbox', { name: /optional note for bramble/i });
      expect(noteInput).toHaveFocus();
      fireEvent.keyDown(noteInput, { key: 'Escape' });
      expect(within(threadRegion).queryByRole('textbox', { name: /optional note for bramble/i })).not.toBeInTheDocument();
      const restoredDeclineBtn = within(threadRegion).getByRole('button', { name: /^decline$/i });
      await waitFor(() => expect(restoredDeclineBtn).toHaveFocus());

      // Decline Card 1 with a note
      fireEvent.click(restoredDeclineBtn);
      const noteInput2 = within(threadRegion).getByRole('textbox', { name: /optional note for bramble/i });
      fireEvent.change(noteInput2, { target: { value: 'Hold until Friday' } });
      fireEvent.click(within(threadRegion).getByRole('button', { name: /confirm decline/i }));

      // Card 1 stays visible in Briefing with confirmed Declined outcome + Review in chat link (and retains keyboard focus)
      expect(await within(threadRegion).findByText(/Hold until Friday/i)).toBeInTheDocument();
      const reviewCard1Btn = within(threadRegion).getByRole('button', { name: /review in chat/i });
      expect(reviewCard1Btn).toBeInTheDocument();
      await waitFor(() => expect(reviewCard1Btn).toHaveFocus());
      // Card 2 remains completely independent & pending
      expect(within(channelRegion).getByRole('button', { name: /approve & run/i })).toBeEnabled();
      expect(useAppsStore.getState().pendingApprovals.map((c) => c.id)).toEqual([cardChannel.id]);

      // Follow Card 1's Review in chat -> opens Bramble's exact side thread (NOT Main chat or Launch Room)
      fireEvent.click(within(threadRegion).getByRole('button', { name: /review in chat/i }));
      expect(await screen.findByText(/Thread: Northstar Follow-up/i)).toBeInTheDocument();
      const chatMain = screen.getByRole('main', { name: /chat with bramble/i });
      const chatCard = await within(chatMain).findByRole('region', {
        name: /approval request: send northstar reply in gmail/i,
      });
      expect(within(chatCard).getByText(/Hold until Friday/i)).toBeInTheDocument();

      // Return to Briefing (fresh visit): Card 1 is gone from pending, Card 2 is still waiting
      fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
      const briefing2 = await screen.findByRole('main', { name: /morning business briefing/i });
      expect(
        within(briefing2).queryByRole('region', {
          name: /approval request: send northstar reply in gmail/i,
        }),
      ).not.toBeInTheDocument();
      const channelRegion2 = await within(briefing2).findByRole('region', {
        name: /approval request: create invoice in stripe/i,
      });

      // Approve Card 2 -> stays visible for this visit with Approved & completed + Review in chat
      fireEvent.click(within(channelRegion2).getByRole('button', { name: /approve & run/i }));
      expect(await within(channelRegion2).findByText(/approved & completed/i)).toBeInTheDocument();
      fireEvent.click(within(channelRegion2).getByRole('button', { name: /review in chat/i }));

      // Lands in exact #Launch Room channel showing the same confirmed outcome
      const channelMain = await screen.findByRole('main', { name: /channel #launch room/i });
      const chCard = await within(channelMain).findByRole('region', {
        name: /approval request: create invoice in stripe/i,
      });
      expect(within(chCard).getByText(/approved & completed/i)).toBeInTheDocument();
      expect(decideSpy).toHaveBeenCalledTimes(2);
    } finally {
      decideSpy.mockRestore();
    }
  });

  it('keeps the newer navigation when a slow review resolves after leaving Briefing', async () => {
    await useRolesStore.getState().loadRoles();
    const bot = await useMinionsStore.getState().hireMinion({
      name: 'Bramble', roleId: 'sales', characterId: 'bramble', paletteId: 'amber',
    });
    const threads = await useChatStore.getState().loadThreads(bot.id);
    const main = threads.find((thread) => thread.isMain)!;
    const side = await useChatStore.getState().createThread(bot.id, 'Old proposal');
    await useChatStore.getState().selectThread(bot.id, main.id);
    useMinionsStore.getState().selectMinion(bot.id);
    const approval = makeApproval({ threadId: side.id, minionId: bot.id });
    useAppsStore.setState({ loaded: true });
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
    const briefing = await screen.findByRole('main', { name: /morning business briefing/i });
    const review = await within(briefing).findByRole('button', { name: /review in chat/i });
    let resume!: () => void;
    const blocked = new Promise<void>((resolve) => { resume = resolve; });
    const load = useChatStore.getState().loadMessages;
    const delayed = vi.fn((id: string) => id === side.id ? blocked : load(id));
    useChatStore.setState({ loadMessages: delayed });
    try {
      fireEvent.click(review);
      await waitFor(() => expect(delayed).toHaveBeenCalledWith(side.id));
      fireEvent.click(screen.getByRole('button', { name: /open automations/i }));
      const schedules = await screen.findByRole('main', { name: /automations/i });
      await act(async () => {
        useAppsStore.getState().applyApprovalEvent({
          kind: 'updated', approval: { ...approval, status: 'declined' },
        });
        resume();
        await blocked;
      });
      expect(schedules).toBeInTheDocument();
      expect(useChatStore.getState().activeThreadIdByMinionId[bot.id]).toBe(main.id);
      expect(useAppsStore.getState().pendingApprovals).toHaveLength(0);
    } finally {
      resume();
      useChatStore.setState({ loadMessages: load });
    }
  });

  it('keeps the owner in Briefing and explains clearly when a Review in chat target is unavailable', async () => {
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'amber',
    });
    useMinionsStore.getState().selectMinion(bramble.id);

    const missingThreadCard = makeApproval({
      id: 'ap-missing-thread',
      threadId: 'thread-deleted-999',
      channelId: null,
      minionId: bramble.id,
      actionTitle: 'Send Deleted Thread Email',
      appName: 'Gmail',
    });
    const missingChannelCard = makeApproval({
      id: 'ap-missing-channel',
      threadId: null,
      channelId: 'channel-deleted-999',
      minionId: bramble.id,
      actionTitle: 'Post Deleted Channel Update',
      appName: 'Slack',
    });
    const unlinkedCard = makeApproval({
      id: 'ap-unlinked',
      threadId: null,
      channelId: null,
      minionId: null,
      actionTitle: 'Unlinked Action',
      appName: 'Stripe',
    });

    useAppsStore.setState({ loaded: true });
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: missingThreadCard });
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: missingChannelCard });
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: unlinkedCard });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
    const briefingMain = await screen.findByRole('main', { name: /morning business briefing/i });

    // Missing thread -> stays in Briefing and explains inline
    const missingThreadRegion = await within(briefingMain).findByRole('region', {
      name: /approval request: send deleted thread email in gmail/i,
    });
    fireEvent.click(within(missingThreadRegion).getByRole('button', { name: /review in chat/i }));
    expect(await within(missingThreadRegion).findByRole('alert')).toHaveTextContent(
      /no longer available/i,
    );
    expect(screen.getByRole('main', { name: /morning business briefing/i })).toBeInTheDocument();

    // Missing channel -> stays in Briefing and explains inline
    const missingChannelRegion = await within(briefingMain).findByRole('region', {
      name: /approval request: post deleted channel update in slack/i,
    });
    fireEvent.click(within(missingChannelRegion).getByRole('button', { name: /review in chat/i }));
    expect(await within(missingChannelRegion).findByRole('alert')).toHaveTextContent(
      /channel is no longer available/i,
    );
    expect(screen.getByRole('main', { name: /morning business briefing/i })).toBeInTheDocument();

    // Unlinked request -> stays in Briefing and explains inline
    const unlinkedRegion = await within(briefingMain).findByRole('region', {
      name: /approval request: unlinked action in stripe/i,
    });
    fireEvent.click(within(unlinkedRegion).getByRole('button', { name: /review in chat/i }));
    expect(await within(unlinkedRegion).findByRole('alert')).toHaveTextContent(
      /not linked to a conversation/i,
    );
    expect(screen.getByRole('main', { name: /morning business briefing/i })).toBeInTheDocument();
  });

  it('gives pending requests priority when selecting a bot from the team list', async () => {
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'amber',
    });
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    const threads = await useChatStore.getState().loadThreads(bramble.id);
    const main = threads.find((t) => t.isMain)!;
    const urgentThread = await useChatStore.getState().createThread(bramble.id, 'Urgent Approval');
    await useChatStore.getState().selectThread(bramble.id, main.id);
    useMinionsStore.getState().selectMinion(mochi.id);

    const pending = makeApproval({
      id: 'ap-priority-1',
      threadId: urgentThread.id,
      minionId: bramble.id,
      minionName: 'Bramble',
      actionTitle: 'Send Urgent Email',
    });
    useAppsStore.setState({ loaded: true });
    useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: pending });

    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Mochi' })).toBeInTheDocument();

    // Selecting Bramble from sidebar prioritizes the side thread with the pending request
    const sidebar = screen.getByRole('complementary', { name: /team sidebar/i });
    const brambleBtn = within(sidebar).getByRole('button', { name: /Bramble.*Waiting for approval/i });
    fireEvent.click(brambleBtn);

    expect(await screen.findByText(/Thread: Urgent Approval/i)).toBeInTheDocument();
  });
});
