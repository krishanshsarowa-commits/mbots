import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import * as api from './lib/api';
import { resetBrowserApiState, type ConnectedApp, type StarterAppCatalogItem } from './lib/api';
import { groupApps, parseDirectSummary } from './lib/appGroups';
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

function resetAll() {
  teardownAutomationEventSubscription();
  resetBrowserApiState();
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

const SAMPLE_CATALOGUE: StarterAppCatalogItem[] = [
  {
    slug: 'gmail',
    toolkit: 'gmail',
    name: 'Gmail',
    category: 'email',
    iconKey: 'mail',
    description: 'Read inbox threads and send emails with approval.',
    sampleReadAction: 'Search threads',
    sampleGatedAction: 'Send email',
  },
  {
    slug: 'slack',
    toolkit: 'slack',
    name: 'Slack',
    category: 'messaging',
    iconKey: 'message',
    description: 'Follow channels and post updates.',
    sampleReadAction: 'Read channels',
    sampleGatedAction: 'Post message',
  },
  {
    slug: 'stripe',
    toolkit: 'stripe',
    name: 'Stripe',
    category: 'payments',
    iconKey: 'credit-card',
    description: 'Review balances and invoices.',
    sampleReadAction: 'Check balance',
    sampleGatedAction: 'Create invoice',
  },
];

function makeApp(overrides: Partial<ConnectedApp>): ConnectedApp {
  return {
    id: 'app-1',
    kind: 'composio',
    slug: 'gmail',
    name: 'Gmail',
    category: 'email',
    iconKey: 'mail',
    status: 'connected',
    configJson: JSON.stringify({ toolkit: 'gmail' }),
    tools: [],
    lastTestedAt: 1000,
    lastError: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('B.04 Connected Apps workspace, grouping, and navigation', () => {
  beforeEach(() => {
    resetAll();
  });

  it('groups Composio built-ins by slug, keeps Direct MCP in Custom, avoids duplicates for failed Slack, and excludes secrets from search', () => {
    const failedSlack = makeApp({
      id: 'app-slack-1',
      kind: 'composio',
      slug: 'slack',
      name: 'Slack',
      category: 'messaging',
      iconKey: 'message',
      status: 'needs_auth',
      lastError: 'Token expired',
    });
    const customGmail = makeApp({
      id: 'app-mcp-gmail',
      kind: 'mcp_http',
      slug: 'gmail',
      name: 'Gmail',
      category: 'custom',
      iconKey: 'globe',
      status: 'connected',
      configJson: JSON.stringify({
        url: 'https://secret-internal.example/super-secret-path',
        hasSecretHeaders: true,
        headerNames: ['X-Secret-Token'],
      }),
    });
    const localSqlite = makeApp({
      id: 'app-mcp-sqlite',
      kind: 'mcp_stdio',
      slug: 'local-sqlite',
      name: 'Local SQLite',
      category: 'custom',
      iconKey: 'terminal',
      status: 'connected',
      configJson: JSON.stringify({
        command: 'sqlite-mcp',
        args: ['--token=hidden_value'],
      }),
    });

    const all = groupApps(SAMPLE_CATALOGUE, [failedSlack, customGmail, localSqlite], '');
    expect(all.connected.map((a) => a.id)).toEqual(['app-slack-1']);
    expect(all.available.map((a) => a.slug)).toEqual(['gmail', 'stripe']);
    expect(all.custom.map((a) => a.id)).toEqual(['app-mcp-gmail', 'app-mcp-sqlite']);

    // Failed Slack appears once (in connected, never in available)
    expect(all.available.some((a) => a.slug === 'slack')).toBe(false);

    // Trimmed case-insensitive search matches display name & public description
    const byName = groupApps(SAMPLE_CATALOGUE, [failedSlack, customGmail, localSqlite], '  gMaIl  ');
    expect(byName.connected).toHaveLength(0);
    expect(byName.available.map((a) => a.slug)).toEqual(['gmail']);
    expect(byName.custom.map((a) => a.id)).toEqual(['app-mcp-gmail']);

    const byDesc = groupApps(SAMPLE_CATALOGUE, [failedSlack, customGmail, localSqlite], '  INVOICES ');
    expect(byDesc.available.map((a) => a.slug)).toEqual(['stripe']);

    expect(groupApps(SAMPLE_CATALOGUE, [], 'inbox and email drafts').available.map(a => a.slug))
      .toEqual(['gmail']);
    expect(parseDirectSummary(customGmail)).toBe('https://secret-internal.example');

    // Secrets / URLs / command args must never match search
    const secretQuery = groupApps(
      SAMPLE_CATALOGUE,
      [failedSlack, customGmail, localSqlite],
      'super-secret-path',
    );
    expect(secretQuery.connected).toHaveLength(0);
    expect(secretQuery.available).toHaveLength(0);
    expect(secretQuery.custom).toHaveLength(0);

    const argQuery = groupApps(
      SAMPLE_CATALOGUE,
      [failedSlack, customGmail, localSqlite],
      'hidden_value',
    );
    expect(argQuery.custom).toHaveLength(0);
  });

  it('opens Apps from the rail and restores the draft, supports search/groups, and keeps contextual setup in a dialog with focus return', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    const failedSlack = makeApp({
      id: 'app-slack-fail',
      kind: 'composio',
      slug: 'slack',
      name: 'Slack',
      category: 'messaging',
      iconKey: 'message',
      status: 'needs_auth',
      lastError: 'Sign in again to Slack',
    });
    const listSpy = vi.spyOn(api, 'listConnectedApps').mockResolvedValue([failedSlack]);
    try {
      await useAppsStore.getState().loadApps();

      render(<App />);
      const composer = await screen.findByRole('textbox', { name: /message bramble/i });
      fireEvent.change(composer, { target: { value: 'Northstar' } });
      expect(composer).toHaveValue('Northstar');

      // Open Apps workspace from the primary rail
      const appsButton = screen.getByRole('button', { name: /open connected apps/i });
      appsButton.focus();
      fireEvent.click(appsButton);

      const appsMain = await screen.findByRole('main', { name: /connected apps/i });
      expect(appsButton).toHaveAttribute('aria-current', 'page');
      expect(screen.queryByRole('dialog', { name: /connected apps/i })).not.toBeInTheDocument();

      // Group counts and failed Slack appearing once
      const groupsAside = screen.getByRole('complementary', { name: /app groups/i });
      expect(within(groupsAside).getByRole('button', { name: /^all integrations/i })).toHaveTextContent('8');
      expect(within(groupsAside).getByRole('button', { name: /^connected/i })).toHaveTextContent('1');
      expect(within(groupsAside).getByRole('button', { name: /^available/i })).toHaveTextContent('7');
      expect(within(groupsAside).getByRole('button', { name: /^custom/i })).toHaveTextContent('0');
      expect(within(appsMain).getAllByText('Slack')).toHaveLength(1);
      expect(within(appsMain).getByText(/needs attention/i)).toBeInTheDocument();

      // Trimmed case-insensitive search and empty results
      const searchInput = within(appsMain).getByRole('searchbox', { name: /search apps/i });
      fireEvent.change(searchInput, { target: { value: '  gMaIl  ' } });
      expect(within(appsMain).getByText('Gmail')).toBeInTheDocument();
      expect(within(appsMain).queryByText('Stripe')).not.toBeInTheDocument();

      fireEvent.change(searchInput, { target: { value: 'no-such-integration-xyz' } });
      expect(within(appsMain).getByText(/no .*match your search/i)).toBeInTheDocument();

      // Clear search then Escape returns to chat with draft intact and restores focus
      fireEvent.change(searchInput, { target: { value: '' } });
      fireEvent.keyDown(window, { key: 'Escape' });

      const returnedComposer = await screen.findByRole('textbox', { name: /message bramble/i });
      expect(returnedComposer).toHaveValue('Northstar');
      await waitFor(() => expect(appsButton).toHaveFocus());

      // Contextual setup from Settings opens a dialog, preserves draft, and returns focus on Escape
      const settingsBtn = screen.getByRole('button', { name: /open profile and theme menu/i });
      fireEvent.click(settingsBtn);
      fireEvent.click(await screen.findByRole('menuitem', { name: /connected apps/i }));
      const settingsDialog = await screen.findByRole('dialog', { name: /connected apps/i });
      expect(within(settingsDialog).getByRole('button', { name: /\+ add custom/i })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /connected apps/i })).not.toBeInTheDocument();
      });
      expect(screen.getByRole('textbox', { name: /message bramble/i })).toHaveValue('Northstar');
      await waitFor(() => expect(settingsBtn).toHaveFocus());

      // Contextual setup from MinionProfile opens a dialog and returns focus to invoking button on Escape
      fireEvent.click(screen.getByRole('button', { name: /open bramble profile/i }));
      fireEvent.click(await screen.findByRole('tab', { name: /connected apps/i }));
      const manageBtn = await screen.findByRole('button', { name: /manage connected apps/i });
      manageBtn.focus();
      fireEvent.click(manageBtn);
      expect(await screen.findByRole('dialog', { name: /connected apps/i })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /connected apps/i })).not.toBeInTheDocument();
      });
      expect(manageBtn).toHaveFocus();
    } finally {
      listSpy.mockRestore();
    }
  });

  it('requires disconnect confirmation naming affected bots, handles cancellation, failed sign-in, retry, and reconnect with zero grants', async () => {
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    const cobalt = await useMinionsStore.getState().hireMinion({
      name: 'Cobalt',
      roleId: 'ceo',
      characterId: 'cobalt',
      paletteId: 'amber',
    });

    await useAppsStore.getState().saveComposioKey('comp_test_key_4321');
    const { app: gmail } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });
    await useAppsStore.getState().setMinionAppAccess(bramble.id, gmail.id, 'ask_to_act');
    await useAppsStore.getState().setMinionAppAccess(cobalt.id, gmail.id, 'read_only');

    // Simulate Slack sign-in opening browser without being connected yet, then failing first check, then succeeding on retry
    const slackPending = makeApp({
      id: 'app-slack-pending',
      kind: 'composio',
      slug: 'slack',
      name: 'Slack',
      category: 'messaging',
      iconKey: 'message',
      status: 'needs_auth',
      lastError: 'Finish signing in to Slack in your browser',
    });
    const connectSpy = vi.spyOn(api, 'connectComposioApp').mockImplementation(async (input) => {
      if (input.toolkit === 'slack') {
        return { app: slackPending, signInOpened: true };
      }
      return connectSpy.getMockImplementation()
        ? (await vi.importActual<typeof import('./lib/api')>('./lib/api')).connectComposioApp(input)
        : { app: slackPending, signInOpened: true };
    });
    const testSpy = vi
      .spyOn(api, 'testConnectedApp')
      .mockResolvedValueOnce({
        ...slackPending,
        status: 'error',
        lastError: 'Sign-in timed out. Please retry.',
      })
      .mockResolvedValueOnce({
        ...slackPending,
        status: 'connected',
        lastError: null,
        tools: [
          {
            name: 'slack_list_channels',
            title: 'List Channels',
            description: 'Read channels',
            riskLevel: 'read',
          },
        ],
      });

    try {
      render(<App />);
      await screen.findByRole('textbox', { name: /message/i });
      fireEvent.click(screen.getByRole('button', { name: /open connected apps/i }));
      const appsMain = await screen.findByRole('main', { name: /connected apps/i });

      // Connect Slack -> browser sign-in opened -> MUST stay Needs attention, never inferred connected
      fireEvent.click(within(appsMain).getByRole('button', { name: /connect slack/i }));
      expect(await within(appsMain).findByText(/finish signing in to slack/i)).toBeInTheDocument();
      expect(within(appsMain).getByRole('button', { name: /reconnect slack/i })).toBeInTheDocument();

      // Open Slack repair modal -> Check sign-in fails -> shows actual error -> Retry succeeds
      fireEvent.click(within(appsMain).getByRole('button', { name: /reconnect slack/i }));
      const slackDialog = await screen.findByRole('dialog', { name: /slack/i });
      fireEvent.click(within(slackDialog).getByRole('button', { name: /check sign-in/i }));
      expect(await within(slackDialog).findByText(/sign-in timed out/i)).toBeInTheDocument();

      fireEvent.click(within(slackDialog).getByRole('button', { name: /refresh/i }));
      expect(await within(slackDialog).findByText(/^Connected$/)).toBeInTheDocument();
      fireEvent.click(within(slackDialog).getByRole('button', { name: /^done$/i }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /slack/i })).not.toBeInTheDocument();
      });

      // Open Gmail detail modal -> click Disconnect -> must ask for confirmation naming Bramble and Cobalt
      fireEvent.click(within(appsMain).getByRole('button', { name: /permissions for gmail/i }));
      const gmailDialog = await screen.findByRole('dialog', { name: /gmail/i });
      fireEvent.click(within(gmailDialog).getByRole('button', { name: /^disconnect$/i }));

      const confirmDialog = await screen.findByRole('dialog', { name: /disconnect gmail/i });
      expect(confirmDialog).toHaveTextContent(/Bramble/);
      expect(confirmDialog).toHaveTextContent(/Cobalt/);

      // Cancel preserves Gmail and its permissions
      fireEvent.click(within(confirmDialog).getByRole('button', { name: /^cancel$/i }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /disconnect gmail/i })).not.toBeInTheDocument();
      });
      expect(useAppsStore.getState().apps.some((a) => a.id === gmail.id)).toBe(true);
      expect(useAppsStore.getState().permissionsByMinionId[bramble.id]?.[gmail.id]).toBe('ask_to_act');

      // Confirm disconnect removes Gmail and clears all grants
      fireEvent.click(within(gmailDialog).getByRole('button', { name: /^disconnect$/i }));
      const confirmDialog2 = await screen.findByRole('dialog', { name: /disconnect gmail/i });
      fireEvent.click(within(confirmDialog2).getByRole('button', { name: /confirm disconnect/i }));
      await waitFor(() => {
        expect(useAppsStore.getState().apps.some((a) => a.id === gmail.id)).toBe(false);
      });
      expect(useAppsStore.getState().permissionsByMinionId[bramble.id]?.[gmail.id]).toBeUndefined();
      expect(useAppsStore.getState().permissionsByMinionId[cobalt.id]?.[gmail.id]).toBeUndefined();

      // Reconnect Gmail -> starts with zero grants
      connectSpy.mockRestore();
      fireEvent.click(within(appsMain).getByRole('button', { name: /connect gmail/i }));
      await waitFor(() => {
        expect(useAppsStore.getState().apps.some((a) => a.slug === 'gmail' && a.status === 'connected')).toBe(true);
      });
      const newGmail = useAppsStore.getState().apps.find((a) => a.slug === 'gmail')!;
      expect(useAppsStore.getState().permissionsByMinionId[bramble.id]?.[newGmail.id]).toBeUndefined();
      expect(useAppsStore.getState().permissionsByMinionId[cobalt.id]?.[newGmail.id]).toBeUndefined();
    } finally {
      connectSpy.mockRestore();
      testSpy.mockRestore();
    }
  });

  it('blocks a pending delegated send after downgrade across Team and Briefing, keeps decline/links/other bots/browser rules intact, and shares state with Profile', async () => {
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
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'lilac',
    });
    await useMinionsStore.getState().setManager(bramble.id, cobalt.id);
    await api.setMinionBrowserSettings({
      minionId: bramble.id,
      accessMode: 'interactive',
      headless: false,
    });

    const cobaltThreads = await useChatStore.getState().loadThreads(cobalt.id);
    const cobaltMain = cobaltThreads.find((t) => t.isMain)!;
    const delegatedThread = await useChatStore
      .getState()
      .createThread(cobalt.id, 'Northstar Delegated Deal');
    await useChatStore.getState().selectThread(cobalt.id, delegatedThread.id);
    useMinionsStore.getState().selectMinion(cobalt.id);

    await useAppsStore.getState().saveComposioKey('comp_test_key_8899');
    const { app: gmail } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });
    // Cobalt, Bramble, and Mochi all start with Can act
    await useAppsStore.getState().setMinionAppAccess(cobalt.id, gmail.id, 'ask_to_act');
    await useAppsStore.getState().setMinionAppAccess(bramble.id, gmail.id, 'ask_to_act');
    await useAppsStore.getState().setMinionAppAccess(mochi.id, gmail.id, 'ask_to_act');

    const delegatedApproval: api.ActionApproval = {
      id: 'ap-delegated-gmail',
      threadId: delegatedThread.id,
      channelId: null,
      messageId: null,
      minionId: bramble.id,
      minionName: 'Bramble',
      minionRoleName: 'Sales Executive',
      minionCharacterId: 'bramble',
      minionPaletteId: 'sky',
      appId: gmail.id,
      appName: 'Gmail',
      appIconKey: 'mail',
      toolName: 'gmail_send_email',
      actionTitle: 'Send Northstar Quote',
      riskLevel: 'send',
      summaryFields: [{ label: 'To', value: 'elena@northstar.example' }],
      argumentsJson: '{"to":"elena@northstar.example"}',
      status: 'pending',
      decisionNote: null,
      resultSummary: null,
      createdAt: Date.now(),
      decidedAt: null,
      completedAt: null,
    };

    const mochiApproval: api.ActionApproval = {
      ...delegatedApproval,
      id: 'ap-mochi-gmail',
      threadId: cobaltMain.id,
      minionId: mochi.id,
      minionName: 'Mochi',
      minionRoleName: 'CFO',
      minionCharacterId: 'mochi',
      minionPaletteId: 'lilac',
      actionTitle: 'Send Invoice Receipt',
    };

    const browserApproval: api.ActionApproval = {
      id: 'ap-bramble-browser',
      threadId: delegatedThread.id,
      channelId: null,
      messageId: null,
      minionId: bramble.id,
      minionName: 'Bramble',
      minionRoleName: 'Sales Executive',
      minionCharacterId: 'bramble',
      minionPaletteId: 'sky',
      appId: null,
      appName: 'Minion Browser',
      appIconKey: 'globe',
      toolName: 'browser_click',
      actionTitle: 'Confirm Portal Order',
      riskLevel: 'write',
      summaryFields: [{ label: 'Website', value: 'https://portal.northstar.example' }],
      argumentsJson: '{}',
      status: 'pending',
      decisionNote: null,
      resultSummary: null,
      createdAt: Date.now(),
      decidedAt: null,
      completedAt: null,
    };

    const deliveries: string[] = [];
    const decideSpy = vi.spyOn(api, 'decideActionApproval').mockImplementation(
      async (id, approved, note) => {
        const base =
          id === delegatedApproval.id
            ? delegatedApproval
            : id === mochiApproval.id
              ? mochiApproval
              : browserApproval;
        if (approved) deliveries.push(id);
        return {
          ...base,
          status: approved ? 'completed' : 'declined',
          decisionNote: approved ? null : (note ?? null),
          resultSummary: approved ? 'Sent' : null,
          decidedAt: Date.now(),
          completedAt: Date.now(),
        };
      },
    );

    try {
      useAppsStore.setState({ loaded: true });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: delegatedApproval });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: mochiApproval });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: browserApproval });

      render(<App />);
      await screen.findByRole('heading', { level: 1, name: 'Cobalt' });

      // Open Apps -> Gmail -> Permissions and downgrade Bramble to Read only (Cobalt stays Can act!)
      fireEvent.click(screen.getByRole('button', { name: /open connected apps/i }));
      const appsMain = await screen.findByRole('main', { name: /connected apps/i });
      fireEvent.click(within(appsMain).getByRole('button', { name: /permissions for gmail/i }));
      const permsDialog = await screen.findByRole('dialog', { name: /gmail/i });
      expect(permsDialog).toHaveTextContent(/still require your explicit approval/i);
      expect(permsDialog).toHaveTextContent('Sales Executive');

      const brambleGroup = within(permsDialog).getByRole('group', {
        name: /gmail access for bramble/i,
      });
      fireEvent.click(within(brambleGroup).getByRole('button', { name: /read only/i }));
      await waitFor(() => {
        expect(
          within(brambleGroup).getByRole('button', { name: /read only/i }),
        ).toHaveAttribute('aria-pressed', 'true');
      });

      // Failed save in Permissions modal shows inline error and keeps last confirmed value ("Read only")
      const failPermSpy = vi
        .spyOn(api, 'setMinionAppPermission')
        .mockRejectedValueOnce(new Error('Permission save failed'));
      fireEvent.click(within(brambleGroup).getByRole('button', { name: /can act/i }));
      expect(await within(permsDialog).findByRole('alert')).toHaveTextContent(/permission save failed/i);
      expect(within(brambleGroup).getByRole('button', { name: /read only/i })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      failPermSpy.mockRestore();

      fireEvent.click(within(permsDialog).getByRole('button', { name: /^done$/i }));

      // Return to Team (Cobalt's delegated thread) -> Bramble's delegated Gmail send MUST be blocked
      fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
      const teamCard = await screen.findByRole('region', {
        name: /approval request: send northstar quote in gmail/i,
      });
      expect(within(teamCard).getByRole('button', { name: /approve & run/i })).toBeDisabled();
      expect(within(teamCard).getByRole('button', { name: /^decline$/i })).toBeEnabled();
      expect(within(teamCard).getByText(/read only/i)).toBeInTheDocument();
      expect(
        within(teamCard).getByRole('button', { name: /manage permissions/i }),
      ).toBeInTheDocument();

      // Separate Minion Browser request for Bramble remains enabled
      const browserCard = screen.getByRole('region', {
        name: /approval request: confirm portal order in minion browser/i,
      });
      expect(within(browserCard).getByRole('button', { name: /approve & run/i })).toBeEnabled();

      // Check Briefing -> Bramble's delegated card is also blocked, Mochi's card is enabled
      fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
      const briefingMain = await screen.findByRole('main', { name: /morning business briefing/i });
      const briefingDelegated = await within(briefingMain).findByRole('region', {
        name: /approval request: send northstar quote in gmail/i,
      });
      const approve = within(briefingDelegated).getByRole('button', { name: /approve & run/i });
      const decline = within(briefingDelegated).getByRole('button', { name: /^decline$/i });
      expect(approve).toBeDisabled();
      expect(decline).toBeEnabled();
      expect(
        within(briefingDelegated).getByRole('button', { name: /manage permissions/i }),
      ).toBeInTheDocument();

      // Another bot's (Mochi's) Gmail card remains enabled
      const briefingMochi = within(briefingMain).getByRole('region', {
        name: /approval request: send invoice receipt in gmail/i,
      });
      expect(within(briefingMochi).getByRole('button', { name: /approve & run/i })).toBeEnabled();

      // Decline Bramble's blocked card -> zero deliveries, Review in chat opens Cobalt's delegated thread
      fireEvent.click(decline);
      fireEvent.click(within(briefingDelegated).getByRole('button', { name: /confirm decline/i }));
      expect(await within(briefingDelegated).findByText(/nothing was sent or changed/i)).toBeInTheDocument();
      expect(deliveries).toHaveLength(0);

      fireEvent.click(within(briefingDelegated).getByRole('button', { name: /review in chat/i }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Cobalt' })).toBeInTheDocument();
      expect(await screen.findByText(/Thread: Northstar Delegated Deal/i)).toBeInTheDocument();

      // Verify Bramble's Profile -> Connected Apps shows the exact same confirmed "Read only" state
      const sidebar = screen.getByRole('complementary', { name: /team sidebar/i });
      fireEvent.click(within(sidebar).getByRole('button', { name: /^Bramble/i }));
      fireEvent.click(await screen.findByRole('button', { name: /open bramble profile/i }));
      fireEvent.click(await screen.findByRole('tab', { name: /connected apps/i }));
      const profileGroup = await screen.findByRole('group', { name: /gmail access for bramble/i });
      expect(within(profileGroup).getByRole('button', { name: /read only/i })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    } finally {
      decideSpy.mockRestore();
    }
  });

  it('supports 50 bots in app permissions with search filtering', async () => {
    await useRolesStore.getState().loadRoles();
    const roleIds = ['ceo', 'cfo', 'sales', 'ops'];
    const baseTime = 1_700_000_000_000;
    const fiftyBots: api.Minion[] = Array.from({ length: 50 }, (_, idx) => ({
      id: `bot-${idx + 1}`,
      name: idx === 48 ? 'Zara Sales' : `Teammate ${String(idx + 1).padStart(2, '0')}`,
      roleId: roleIds[idx % roleIds.length]!,
      characterId: idx % 3 === 0 ? 'bramble' : idx % 3 === 1 ? 'cobalt' : 'mochi',
      paletteId: 'sky',
      folder: `bot-${idx + 1}`,
      pinnedAt: null,
      managerId: null,
      providerId: null,
      modelId: null,
      backupProviderId: null,
      backupModelId: null,
      permissionLevel: 'full',
      lastMessagePreview: null,
      lastMessageAt: null,
      createdAt: baseTime + idx,
      updatedAt: baseTime + idx,
    }));

    await useAppsStore.getState().saveComposioKey('comp_test_50_bots');
    const { app: gmail } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });

    const listMinionsSpy = vi.spyOn(api, 'listMinions').mockResolvedValue(fiftyBots);
    try {
      useMinionsStore.setState({ minions: fiftyBots, selectedMinionId: fiftyBots[0]!.id, loaded: true });
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: /open connected apps/i }));
      const appsMain = await screen.findByRole('main', { name: /connected apps/i });
      fireEvent.click(within(appsMain).getByRole('button', { name: /permissions for gmail/i }));

      const permsDialog = await screen.findByRole('dialog', { name: /gmail/i });
      expect(within(permsDialog).getAllByRole('group', { name: /gmail access for /i })).toHaveLength(50);

      const botFilter = within(permsDialog).getByRole('searchbox', { name: /filter bots/i });
      fireEvent.change(botFilter, { target: { value: 'Zara' } });
      expect(within(permsDialog).getAllByRole('group', { name: /gmail access for /i })).toHaveLength(1);
      const zaraGroup = within(permsDialog).getByRole('group', { name: /gmail access for zara sales/i });
      fireEvent.click(within(zaraGroup).getByRole('button', { name: /can act/i }));
      await waitFor(() => {
        expect(useAppsStore.getState().permissionsByMinionId['bot-49']?.[gmail.id]).toBe('ask_to_act');
      });
    } finally {
      listMinionsSpy.mockRestore();
    }
  });

  it('blocks approval when access is Off, disconnected, unknown, or mismatched by app ID and never infers grants by name', async () => {
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    const threads = await useChatStore.getState().loadThreads(bramble.id);
    const main = threads[0]!;
    useMinionsStore.getState().selectMinion(bramble.id);

    await useAppsStore.getState().saveComposioKey('comp_test_gate_5566');
    const { app: gmail } = await useAppsStore.getState().connectComposio({
      toolkit: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'mail',
    });

    const card: api.ActionApproval = {
      id: 'ap-gate-1',
      threadId: main.id,
      channelId: null,
      messageId: null,
      minionId: bramble.id,
      minionName: 'Bramble',
      minionRoleName: 'Sales Executive',
      minionCharacterId: 'bramble',
      minionPaletteId: 'sky',
      appId: gmail.id,
      appName: 'Gmail',
      appIconKey: 'mail',
      toolName: 'gmail_send_email',
      actionTitle: 'Send Contract',
      riskLevel: 'send',
      summaryFields: [{ label: 'To', value: 'elena@northstar.example' }],
      argumentsJson: '{"to":"elena@northstar.example"}',
      status: 'pending',
      decisionNote: null,
      resultSummary: null,
      createdAt: Date.now(),
      decidedAt: null,
      completedAt: null,
    };

    // 1. Unknown access (appsStore not yet loaded) -> Approve disabled, Check access shown
    const loadAppsSpy = vi.spyOn(api, 'listConnectedApps').mockResolvedValue([gmail]);
    const listPermsSpy = vi.spyOn(api, 'listAllMinionAppPermissions').mockResolvedValue([]);
    try {
      useAppsStore.setState({ loaded: false });
      useAppsStore.getState().applyApprovalEvent({ kind: 'requested', approval: card });

      render(<App />);
      const region = await screen.findByRole('region', {
        name: /approval request: send contract in gmail/i,
      });

      // Wait for initial loadApps to settle, then verify unknown-access state renders "Check access"
      await waitFor(() => expect(useAppsStore.getState().loaded).toBe(true));
      act(() => {
        useAppsStore.setState({ loaded: false });
      });
      expect(await within(region).findByRole('button', { name: /check access/i })).toBeInTheDocument();
      expect(within(region).getByRole('button', { name: /approve & run/i })).toBeDisabled();
      fireEvent.click(within(region).getByRole('button', { name: /check access/i }));
      await waitFor(() => expect(useAppsStore.getState().loaded).toBe(true));

      // Access is Off -> blocked with "turned Off"
      expect(within(region).getByRole('button', { name: /approve & run/i })).toBeDisabled();
      expect(within(region).getByRole('button', { name: /^decline$/i })).toBeEnabled();
      expect(within(region).getByText(/turned off/i)).toBeInTheDocument();

      // Grant Can act -> enabled
      await act(async () => {
        await useAppsStore.getState().setMinionAppAccess(bramble.id, gmail.id, 'ask_to_act');
      });
      await waitFor(() => {
        expect(within(region).getByRole('button', { name: /approve & run/i })).toBeEnabled();
      });

      // Disconnect Gmail -> blocked with "disconnected"
      await act(async () => {
        await useAppsStore.getState().removeApp(gmail.id);
      });
      await waitFor(() => {
        expect(within(region).getByRole('button', { name: /approve & run/i })).toBeDisabled();
        expect(within(region).getByText(/disconnected/i)).toBeInTheDocument();
      });

      // Connect a DIFFERENT Gmail (new appId) and grant Can act on it -> old card (old appId) MUST remain blocked!
      let newGmail!: ConnectedApp;
      await act(async () => {
        const res = await useAppsStore.getState().connectComposio({
          toolkit: 'gmail',
          name: 'Gmail',
          category: 'email',
          iconKey: 'mail',
        });
        newGmail = res.app;
        await useAppsStore.getState().setMinionAppAccess(bramble.id, newGmail.id, 'ask_to_act');
      });
      expect(newGmail.id).not.toBe(gmail.id);
      expect(within(region).getByRole('button', { name: /approve & run/i })).toBeDisabled();
      expect(within(region).getByText(/disconnected/i)).toBeInTheDocument();
    } finally {
      loadAppsSpy.mockRestore();
      listPermsSpy.mockRestore();
    }
  });
});
