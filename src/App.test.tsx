import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import {
  PIN_LIMIT_MESSAGE,
  resetBrowserApiState,
  setBrowserMockProviders,
  setMinionBrowserSettings,
} from './lib/api';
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
import { useToastStore } from './stores/toastStore';

function resetAllState() {
  teardownAutomationEventSubscription();
  resetBrowserApiState();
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

describe('M Bots B1–B4 user flows', () => {
  beforeEach(() => {
    resetAllState();
  });

  it('completes the 3-step hire flow, opens chat, and edits plain instructions in profile', async () => {
    render(<App />);

    // Empty state shown initially
    expect(
      await screen.findByRole('heading', { name: /hire your ai team/i }),
    ).toBeInTheDocument();

    // Open hire modal from empty state CTA
    const main = screen.getByRole('main');
    fireEvent.click(within(main).getByRole('button', { name: /hire a minion/i }));
    const dialog = await screen.findByRole('dialog', { name: /hire a minion/i });

    // Step 1: Pick CFO role
    const cfoCard = within(dialog).getByRole('radio', { name: /CFO/i });
    fireEvent.click(cfoCard);
    expect(dialog.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|minion\.json|slug|JSON|\bCLI\b/i);

    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    // Step 2: Pick character and customize name
    const nameInput = within(dialog).getByLabelText(/minion name/i);
    expect(nameInput).toHaveValue('Bramble');

    fireEvent.click(within(dialog).getByRole('radio', { name: 'Kip' }));
    expect(nameInput).toHaveValue('Kip');

    fireEvent.change(nameInput, { target: { value: 'Penny' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Mint' }));
    expect(dialog.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|minion\.json|slug|JSON|\bCLI\b/i);

    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    // Step 3: Review and edit instructions (no filenames or raw header formatting)
    const instructionsBox = within(dialog).getByLabelText(/instructions for penny/i) as HTMLTextAreaElement;
    expect(instructionsBox.value).toMatch(/CFO/i);
    expect(instructionsBox.value).not.toMatch(/MEMORY\.md|AGENTS\.md|minion\.json|\.md\b/i);
    expect(instructionsBox.value).not.toMatch(/^#\s|\*\*Role:\*\*|---|mbots:header/m);
    expect(dialog.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|minion\.json|slug|JSON|\bCLI\b/i);
    fireEvent.change(instructionsBox, {
      target: { value: 'Watch our monthly cash flow closely and review invoices on Fridays.' },
    });

    const hireBtn = within(dialog).getByRole('button', { name: /hire penny/i });
    fireEvent.click(hireBtn);

    // Modal closes, toast appears, Chat opens for Penny
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /hire a minion/i })).not.toBeInTheDocument();
    });

    expect(await screen.findByText('Penny joined your team')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Penny' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /message penny/i })).toBeInTheDocument();

    // Open Profile panel and verify clean instructions & Memory tab
    fireEvent.click(screen.getByRole('button', { name: /open penny profile/i }));

    const profileEditor = await screen.findByLabelText(/minion instructions/i) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(profileEditor.value).toBe(
        'Watch our monthly cash flow closely and review invoices on Fridays.',
      );
    });
    expect(profileEditor.value).not.toMatch(/^#\s|\*\*Role:\*\*|---|mbots:header/m);
    expect(screen.getByRole('main').textContent).not.toMatch(/MEMORY\.md|AGENTS\.md|RUN-LOG\.md|minion\.json/i);

    // Switch to Memory tab and save a memory note
    fireEvent.click(screen.getByRole('tab', { name: /memory/i }));
    const memoryEditor = await screen.findByLabelText(/minion memory/i) as HTMLTextAreaElement;
    expect(memoryEditor.value).toBe('');
    expect(memoryEditor.placeholder).toContain('Our financial year');
    fireEvent.change(memoryEditor, {
      target: { value: 'Fiscal year starts in April. Target runway is 12 months.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save memory/i }));
    expect(await screen.findByText('Memory saved')).toBeInTheDocument();
  });

  it('validates that minion name is required in hire step 2', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: /hire your ai team/i });

    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: /hire a minion/i }));
    const dialog = await screen.findByRole('dialog', { name: /hire a minion/i });

    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    const nameInput = within(dialog).getByLabelText(/minion name/i);
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent(/enter a name/i);
    expect(within(dialog).getByLabelText(/minion name/i)).toBeInTheDocument();
  });

  it('shows a friendly toast when trying to pin a 4th minion', async () => {
    await useRolesStore.getState().loadRoles();
    const { hireMinion, setPinned } = useMinionsStore.getState();

    const m1 = await hireMinion({
      name: 'Alpha',
      roleId: 'ceo',
      characterId: 'bramble',
      paletteId: 'amber',
    });
    const m2 = await hireMinion({
      name: 'Beta',
      roleId: 'cfo',
      characterId: 'kip',
      paletteId: 'sky',
    });
    const m3 = await hireMinion({
      name: 'Gamma',
      roleId: 'sales',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    const m4 = await hireMinion({
      name: 'Delta',
      roleId: 'ops',
      characterId: 'cobalt',
      paletteId: 'indigo',
    });

    await setPinned(m1.id, true);
    await setPinned(m2.id, true);
    await setPinned(m3.id, true);
    useMinionsStore.getState().selectMinion(m4.id);

    render(<App />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Delta' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /open delta profile/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^pin$/i }));

    expect(await screen.findByText(PIN_LIMIT_MESSAGE)).toBeInTheDocument();
  });

  it('creates a custom role inline during step 1 and hires a minion with it', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: /hire your ai team/i });

    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: /hire a minion/i }));
    const dialog = await screen.findByRole('dialog', { name: /hire a minion/i });

    fireEvent.click(within(dialog).getByRole('radio', { name: /custom role/i }));
    fireEvent.change(within(dialog).getByLabelText(/role name/i), {
      target: { value: 'Bookkeeper' },
    });
    fireEvent.change(within(dialog).getByLabelText(/one-line purpose/i), {
      target: { value: 'Keeps receipts and monthly books tidy' },
    });
    fireEvent.change(within(dialog).getByLabelText(/starting instructions/i), {
      target: { value: '## Bills\nCheck MEMORY.md and flag unusual bills.' },
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /save role & continue/i }));

    const nameInput = await within(dialog).findByLabelText(/minion name/i);
    fireEvent.change(nameInput, { target: { value: 'Ledger' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    expect(within(dialog).getByLabelText(/instructions for ledger/i))
      .toHaveValue('Bills\nCheck memory and flag unusual bills.');
    fireEvent.click(within(dialog).getByRole('button', { name: /hire ledger/i }));
    expect(await screen.findByText('Ledger joined your team')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Ledger' })).toBeInTheDocument();
    expect(screen.getAllByText('Bookkeeper').length).toBeGreaterThanOrEqual(1);
  });

  it('shows no file names in the role library modal across all built-in roles', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: /hire your ai team/i });

    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^roles$/i }));

    const dialog = await screen.findByRole('dialog', { name: /role library/i });
    const roleButtons = within(within(dialog).getByLabelText(/roles list/i)).getAllByRole('button');
    for (const button of roleButtons.slice(1)) {
      fireEvent.click(button);
      const editor = within(dialog).getByLabelText(/starter instructions/i) as HTMLTextAreaElement;
      expect(editor.value).not.toMatch(/MEMORY\.md|AGENTS\.md|minion\.json|\.md\b|\.json\b/i);
      expect(dialog.textContent).not.toMatch(/MEMORY\.md|AGENTS\.md|minion\.json/i);
    }
  });

  it('streams a real chat reply, supports permission switching, and manages side threads', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Cobalt',
      roleId: 'ceo',
      characterId: 'cobalt',
      paletteId: 'indigo',
    });

    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Cobalt' })).toBeInTheDocument();

    // Send a message and verify streaming response renders markdown table
    const composer = screen.getByRole('textbox', { name: /message cobalt/i });
    fireEvent.change(composer, { target: { value: 'Plan our Q3 priorities' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    await waitFor(() => {
      expect(screen.getAllByText('Plan our Q3 priorities').length).toBeGreaterThanOrEqual(1);
    });
    const chatMain = screen.getByRole('main');
    await waitFor(
      () => {
        expect(within(chatMain).getByText(/Ready for your review/i)).toBeInTheDocument();
        expect(within(chatMain).getByText(/Immediate priority:/i)).toBeInTheDocument();
        expect(within(chatMain).getByText(/Thought process/i)).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    // Switch permission level from Full access to Ask first
    fireEvent.click(screen.getByRole('button', { name: /permission level: full access/i }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /ask first/i }));
    expect(await screen.findByText(/Cobalt set to Ask first/i)).toBeInTheDocument();

    fireEvent.change(composer, { target: { value: 'Private draft' } });
    fireEvent.keyDown(composer, { key: 'Enter', isComposing: true });
    expect(composer).toHaveValue('Private draft');

    // Open Threads drawer and create a side thread
    fireEvent.click(screen.getByRole('button', { name: /toggle threads/i }));
    const threadInput = await screen.findByLabelText(/new thread title/i);
    fireEvent.change(threadInput, { target: { value: 'Board Deck' } });
    fireEvent.click(screen.getByRole('button', { name: /create thread/i }));

    expect(await screen.findByText('Started thread "Board Deck"')).toBeInTheDocument();
    expect(screen.getByText(/Thread: Board Deck/i)).toBeInTheDocument();
    expect(composer).toHaveValue('');
    fireEvent.change(composer, { target: { value: 'Side draft' } });
    fireEvent.keyDown(threadInput, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /toggle threads/i })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: /back to main/i }));
    expect(composer).toHaveValue('Private draft');
  });

  it('shows first-run AI Providers setup banner and modal when no CLI is ready', async () => {
    setBrowserMockProviders([
      {
        id: 'codex',
        name: 'Codex',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install Codex CLI, then run `codex login`.',
        loginCommand: 'codex login',
      },
      {
        id: 'claude',
        name: 'Claude Code',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: ['sonnet', 'opus', 'haiku'],
        installHint: 'Install Claude Code CLI, then run `claude auth login`.',
        loginCommand: 'claude auth login',
      },
      {
        id: 'opencode',
        name: 'OpenCode',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install OpenCode CLI.',
        loginCommand: 'opencode auth login',
      },
      {
        id: 'antigravity',
        name: 'Antigravity',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install Antigravity CLI (`agy`).',
        loginCommand: 'agy login',
      },
    ]);

    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });

    render(<App />);

    // First-run setup banner appears automatically after async hydration
    const setupBtn = await screen.findByRole('button', { name: /set up ai providers/i });
    fireEvent.click(setupBtn);

    const dialog = await screen.findByRole('dialog', { name: /ai providers/i });
    expect(within(dialog).getByText('Codex')).toBeInTheDocument();
    expect(within(dialog).getByText('Claude Code')).toBeInTheDocument();
    expect(within(dialog).getByText('OpenCode')).toBeInTheDocument();
    expect(within(dialog).getByText('Antigravity')).toBeInTheDocument();
    expect(within(dialog).getByText(/no ai tool is ready yet/i)).toBeInTheDocument();
  });

  it('builds a tailored multi-minion team with Team Architect, creates custom roles, and seeds memory', async () => {
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: /hire your ai team/i }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /build my team with the architect/i }),
    );
    const dialog = await screen.findByRole('dialog', { name: /team architect/i });

    // Pick a starting point chip and choose Starter crew (3 minions)
    fireEvent.click(within(dialog).getByRole('button', { name: /software/i }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /starter crew/i }));
    expect(dialog.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|minion\.json/i);

    fireEvent.click(within(dialog).getByRole('button', { name: /design my team/i }));

    // Step 3: Review proposed roster
    expect(
      await within(dialog).findByText(/new custom role/i, {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Product Strategist')).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|minion\.json/i);

    // Customize the Product Strategist's name
    const strategistName = within(dialog).getByLabelText(/name for product strategist/i);
    fireEvent.change(strategistName, { target: { value: 'Nova' } });

    // Expand instructions and verify clean plain text
    const instructionButtons = within(dialog).getAllByRole('button', { name: /instructions/i });
    fireEvent.click(instructionButtons[0]!);
    const expandedTextarea = within(dialog).getByLabelText(/instructions for /i) as HTMLTextAreaElement;
    expect(expandedTextarea.value).not.toMatch(/AGENTS\.md|MEMORY\.md|minion\.json/i);

    // Hire the 3-minion team
    fireEvent.click(within(dialog).getByRole('button', { name: /hire 3 minions/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /team architect/i })).not.toBeInTheDocument();
    });

    expect(await screen.findByText('Your 3-minion team is ready!')).toBeInTheDocument();
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(3);
    expect(screen.getAllByText('Nova').length).toBeGreaterThanOrEqual(1);

    // Verify 3 pinned minions in sidebar
    const pinnedSection = screen.getByRole('region', { name: /pinned minions/i });
    expect(pinnedSection.querySelectorAll('button')).toHaveLength(3);

    // Verify shared business overview was saved to the lead minion's memory cleanly
    const profileBtn = screen.getByRole('button', { name: /open .* profile/i });
    fireEvent.click(profileBtn);
    fireEvent.click(await screen.findByRole('tab', { name: /memory/i }));
    const memoryEditor = (await screen.findByLabelText(/minion memory/i)) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(memoryEditor.value).toMatch(/software business/i);
    });
    expect(memoryEditor.value).not.toMatch(/MEMORY\.md|AGENTS\.md|# Memory —/i);
  });

  it('offers starter blueprint fallback in Team Architect when no AI tool is connected', async () => {
    setBrowserMockProviders([
      {
        id: 'codex',
        name: 'Codex',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install Codex CLI.',
        loginCommand: 'codex login',
      },
      {
        id: 'claude',
        name: 'Claude Code',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install Claude Code CLI.',
        loginCommand: 'claude auth login',
      },
      {
        id: 'opencode',
        name: 'OpenCode',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install OpenCode CLI.',
        loginCommand: 'opencode auth login',
      },
      {
        id: 'antigravity',
        name: 'Antigravity',
        binaryPath: null,
        installed: false,
        signedIn: false,
        ready: false,
        version: null,
        statusNote: 'Not installed',
        models: [],
        installHint: 'Install Antigravity CLI.',
        loginCommand: 'agy login',
      },
    ]);

    render(<App />);
    await screen.findByRole('heading', { name: /hire your ai team/i });

    fireEvent.click(
      screen.getByRole('button', { name: /build my team with the architect/i }),
    );
    const dialog = await screen.findByRole('dialog', { name: /team architect/i });

    expect(
      await within(dialog).findByText(/no ai tool is connected yet/i),
    ).toBeInTheDocument();

    const setup = within(dialog).getByRole('button', { name: /set up ai providers/i });
    setup.focus();
    fireEvent.click(setup);
    const nested = await screen.findByRole('dialog', { name: 'AI Providers' });
    expect(nested.textContent).not.toMatch(/\b(?:CLI|JSON|slug)\b/i);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(nested).not.toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
    expect(setup).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: /e-commerce store/i }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /starter crew/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /build starter team/i }));

    expect(
      await within(dialog).findByText('Store Merchandiser'),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /hire 3 minions/i }));

    expect(await screen.findByText('Your 3-minion team is ready!')).toBeInTheDocument();
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(3);
  });

  it('expands an existing team via Team Architect while respecting the 3-pin limit', async () => {
    await useRolesStore.getState().loadRoles();
    const { hireMinion, setPinned } = useMinionsStore.getState();
    const m1 = await hireMinion({ name: 'Alpha', roleId: 'ceo', characterId: 'bramble', paletteId: 'amber' });
    const m2 = await hireMinion({ name: 'Beta', roleId: 'cfo', characterId: 'kip', paletteId: 'sky' });
    const m3 = await hireMinion({ name: 'Gamma', roleId: 'sales', characterId: 'mochi', paletteId: 'mint' });
    await setPinned(m1.id, true);
    await setPinned(m2.id, true);
    await setPinned(m3.id, true);

    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Gamma' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /team architect/i }));

    const dialog = await screen.findByRole('dialog', { name: /team architect/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /agency \/ consulting/i }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /starter crew/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /starter blueprint/i }));

    expect(await within(dialog).findByText('Client Success Lead')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /hire 3 minions/i }));

    expect(await screen.findByText('Added 3 new minions to your team')).toBeInTheDocument();
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(6);
    const pinnedSection = screen.getByRole('region', { name: /pinned minions/i });
    expect(pinnedSection.querySelectorAll('button')).toHaveLength(3);
  });

  it('organizes reporting lines in Org Chart and runs manager delegation cards in chat', async () => {
    await useRolesStore.getState().loadRoles();
    const { hireMinion, selectMinion } = useMinionsStore.getState();
    const ceo = await hireMinion({ name: 'Cobalt', roleId: 'ceo', characterId: 'cobalt', paletteId: 'indigo' });
    await hireMinion({ name: 'Mochi', roleId: 'cfo', characterId: 'mochi', paletteId: 'mint' });
    await hireMinion({ name: 'Bramble', roleId: 'sales', characterId: 'bramble', paletteId: 'amber' });
    selectMinion(ceo.id);

    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Cobalt' })).toBeInTheDocument();

    // Open Org Chart and auto-organize team under Cobalt
    fireEvent.click(screen.getByRole('button', { name: /open team org chart/i }));
    const orgDialog = await screen.findByRole('dialog', { name: /team org chart/i });
    expect(orgDialog.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|minion\.json/i);

    fireEvent.click(within(orgDialog).getByRole('button', { name: /auto-organize team/i }));
    expect(await within(orgDialog).findByText('Manages 2')).toBeInTheDocument();
    fireEvent.click(within(orgDialog).getByRole('button', { name: 'Done' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /team org chart/i })).not.toBeInTheDocument();
    });

    // Send a request to manager Cobalt -> triggers parallel delegation cards + synthesized reply
    const composer = screen.getByRole('textbox', { name: /message cobalt/i });
    fireEvent.change(composer, { target: { value: 'Prepare our Q4 launch plan' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    const delegationGroup = await screen.findByLabelText(/delegated team tasks/i, {}, { timeout: 3000 });
    await waitFor(
      () => {
        expect(within(delegationGroup).getByText(/Team at work · 2\/2 completed/i)).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    // Expand one teammate's contribution details
    const detailBtns = within(delegationGroup).getAllByRole('button', { name: /details/i });
    fireEvent.click(detailBtns[0]!);
    expect(within(delegationGroup).getByText(/check complete/i)).toBeInTheDocument();
  });

  it('creates a group channel, uses @mention autocomplete, runs automatic handoffs, and edits/deletes channel', async () => {
    await useRolesStore.getState().loadRoles();
    const { hireMinion } = useMinionsStore.getState();
    await hireMinion({ name: 'Cobalt', roleId: 'ceo', characterId: 'cobalt', paletteId: 'indigo' });
    const mochi = await hireMinion({ name: 'Mochi', roleId: 'cfo', characterId: 'mochi', paletteId: 'mint' });

    await useAppsStore.getState().saveComposioKey('comp_live_demo_9911');
    const { app } = await useAppsStore.getState().connectComposio({
      toolkit: 'stripe', name: 'Stripe', category: 'payments',
    });
    await useAppsStore.getState().setMinionAppAccess(mochi.id, app.id, 'ask_to_act');

    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Mochi' })).toBeInTheDocument();

    // Create a group channel
    fireEvent.click(screen.getByRole('button', { name: /new channel/i }));
    const createDialog = await screen.findByRole('dialog', { name: /new team channel/i });
    fireEvent.change(within(createDialog).getByLabelText(/channel name/i), {
      target: { value: 'Launch Room' },
    });
    fireEvent.change(within(createDialog).getByLabelText(/topic/i), {
      target: { value: 'Weekly launch alignment' },
    });
    fireEvent.click(within(createDialog).getByRole('button', { name: /create channel/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /new team channel/i })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Launch Room' })).toBeInTheDocument();

    // Trigger @mention autocomplete popover and pick Cobalt
    const composer = screen.getByRole('textbox', { name: /message #launch room/i });
    fireEvent.change(composer, { target: { value: '@Co', selectionStart: 3 } });
    const listbox = await screen.findByRole('listbox', { name: /mention a teammate/i });
    expect(within(listbox).getByRole('option', { name: /@Cobalt/i })).toBeInTheDocument();
    fireEvent.keyDown(composer, { key: 'Enter' });
    expect(composer).toHaveValue('@Cobalt ');

    // Send message and verify Cobalt replies and hands off automatically to Mochi
    fireEvent.change(composer, { target: { value: '@Cobalt align on pricing launch' } });
    fireEvent.click(screen.getByRole('button', { name: /send channel message/i }));

    await waitFor(
      () => {
        expect(screen.getByText(/Handed off from Cobalt/i)).toBeInTheDocument();
        expect(screen.getByText(/Following up on/i)).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    fireEvent.change(composer, { target: { value: '@Mochi create the Stripe invoice' } });
    const sendChannelBtn = await screen.findByRole('button', { name: /send channel message/i });
    fireEvent.click(sendChannelBtn);
    const request = await screen.findByRole('region', { name: /create invoice in stripe/i });
    expect(screen.getByRole('button', { name: /launch room.*waiting for approval/i })).toBeInTheDocument();
    fireEvent.click(within(request).getByRole('button', { name: /approve & run/i }));
    expect(await within(request).findByText(/approved & completed/i)).toBeInTheDocument();
    expect(screen.queryByText('Waiting for approval')).toBeNull();

    // Edit and delete the channel
    fireEvent.click(screen.getByRole('button', { name: /edit channel launch room/i }));
    const editDialog = await screen.findByRole('dialog', { name: /edit #launch room/i });
    fireEvent.click(within(editDialog).getByRole('button', { name: /^delete$/i }));
    fireEvent.click(within(editDialog).getByRole('button', { name: /confirm delete/i }));
    expect(await screen.findByText('Deleted #Launch Room')).toBeInTheDocument();
  });

  it('connects Gmail & Direct MCP, configures per-minion access, and approves a live Approval Card in chat', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'mint',
    });

    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Bramble' })).toBeInTheDocument();

    // Open Connected Apps workspace from primary rail
    fireEvent.click(screen.getByRole('button', { name: /open connected apps/i }));
    const appsWorkspace = await screen.findByRole('main', { name: /connected apps/i });
    expect(screen.getByRole('button', { name: /open connected apps/i })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // Save Composio key & connect Gmail
    const keyInput = within(appsWorkspace).getByLabelText(/composio api key/i);
    fireEvent.change(keyInput, { target: { value: 'comp_live_demo_9911' } });
    fireEvent.click(within(appsWorkspace).getByRole('button', { name: /save & verify/i }));
    expect(await within(appsWorkspace).findByText('comp••••9911')).toBeInTheDocument();
    expect(appsWorkspace.textContent).not.toContain('comp_live_demo_9911');

    fireEvent.click(within(appsWorkspace).getByRole('button', { name: /connect gmail/i }));
    expect(await screen.findByText('Gmail is connected')).toBeInTheDocument();

    // Add a Direct MCP server as well via "+ Add custom"
    fireEvent.click(within(appsWorkspace).getByRole('button', { name: /\+ add custom/i }));
    const addDialog = await screen.findByRole('dialog', { name: /add direct mcp server/i });
    fireEvent.change(within(addDialog).getByLabelText(/app name/i), {
      target: { value: 'Company CRM' },
    });
    fireEvent.change(within(addDialog).getByLabelText(/server url/i), {
      target: { value: 'https://mcp.example.com/crm' },
    });
    fireEvent.click(within(addDialog).getByRole('button', { name: /connect & discover tools/i }));
    expect(await within(appsWorkspace).findByText('Company CRM')).toBeInTheDocument();
    fireEvent.click(within(appsWorkspace).getByRole('button', { name: 'Edit Company CRM' }));
    const editDialog = await screen.findByRole('dialog', { name: /edit direct mcp server/i });
    expect(within(editDialog).getByLabelText(/server url/i)).toHaveValue('https://mcp.example.com/crm');
    fireEvent.change(within(editDialog).getByLabelText(/app name/i), { target: { value: 'Sales CRM' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: /save & test/i }));
    expect(await within(appsWorkspace).findByText('Sales CRM')).toBeInTheDocument();
    expect(within(appsWorkspace).queryByText('Company CRM')).toBeNull();

    // Return to Team chat
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));

    // Turn on Gmail for Bramble in Profile -> Connected Apps tab (and verify contextual modal entry)
    fireEvent.click(await screen.findByRole('button', { name: /open bramble profile/i }));
    fireEvent.click(await screen.findByRole('tab', { name: /connected apps/i }));
    fireEvent.click(await screen.findByRole('button', { name: /manage connected apps/i }));
    const contextualDialog = await screen.findByRole('dialog', { name: /connected apps/i });
    expect(within(contextualDialog).getByText('Sales CRM')).toBeInTheDocument();
    fireEvent.click(within(contextualDialog).getByRole('button', { name: /close modal/i }));
    const gmailGroup = await screen.findByRole('group', { name: /gmail access for bramble/i });
    fireEvent.click(within(gmailGroup).getByRole('button', { name: /read only/i }));
    expect(await screen.findByText('Bramble can read from Gmail')).toBeInTheDocument();
    fireEvent.click(within(gmailGroup).getByRole('button', { name: /can act/i }));
    expect(await screen.findByText(/Bramble can act in Gmail/i)).toBeInTheDocument();

    // Back to chat -> ask Bramble to send email -> live Approval Card pauses -> Approve & run!
    fireEvent.click(screen.getByRole('button', { name: /back to chat/i }));
    expect(await screen.findByRole('button', { name: /1 app/i })).toBeInTheDocument();

    const composer = await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.change(composer, { target: { value: 'Send the Q3 launch proposal email to Sarah.' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    const approvalRegion = await screen.findByRole(
      'region',
      { name: /approval request: send email in gmail/i },
      { timeout: 3000 },
    );
    expect(screen.getAllByText('Waiting for approval').length).toBeGreaterThanOrEqual(1);
    expect(within(approvalRegion).getByText(/sends external message/i)).toBeInTheDocument();
    expect(within(approvalRegion).getByText('sarah@acme.co')).toBeInTheDocument();

    fireEvent.click(within(approvalRegion).getByRole('button', { name: /approve & run/i }));
    expect(await within(approvalRegion).findByText(/approved & completed/i)).toBeInTheDocument();
    expect(
      await within(screen.getByRole('main')).findByText(/after your approval/i),
    ).toBeInTheDocument();
  });

  it('declines a Moves money Approval Card with a note and keeps the action blocked', async () => {
    await useRolesStore.getState().loadRoles();
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    await useAppsStore.getState().saveComposioKey('comp_live_stripe_7722');
    const { app } = await useAppsStore.getState().connectComposio({
      toolkit: 'stripe',
      name: 'Stripe',
      category: 'payments',
      iconKey: 'credit-card',
    });
    await useAppsStore.getState().setMinionAppAccess(mochi.id, app.id, 'ask_to_act');

    render(<App />);
    const composer = await screen.findByRole('textbox', { name: /message mochi/i });
    fireEvent.change(composer, { target: { value: 'Create the $450 Stripe invoice for Acme.' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    const card = await screen.findByRole(
      'region',
      { name: /approval request: create invoice in stripe/i },
      { timeout: 3000 },
    );
    expect(within(card).getByText(/moves money/i)).toBeInTheDocument();
    expect(within(card).getByText('$450.00 USD')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: /^decline$/i }));
    const note = within(card).getByRole('textbox', { name: /optional note/i });
    expect(note).toHaveFocus();
    fireEvent.keyDown(note, { key: 'Escape' });
    expect(note).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: /^decline$/i }));
    const noteInput = within(card).getByPlaceholderText(/optional note for mochi/i);
    fireEvent.change(noteInput, { target: { value: 'Hold until Monday' } });
    fireEvent.click(within(card).getByRole('button', { name: /confirm decline/i }));

    expect(await within(card).findByText(/Hold until Monday/i)).toBeInTheDocument();
    expect(await screen.findByText(/did not run/i)).toBeInTheDocument();
  });

  it('configures Minion Browser, records a password-safe Show Me workflow, replays it, and approves a browser action in chat', async () => {
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'mint',
    });

    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Bramble' })).toBeInTheDocument();

    // Open Bramble profile -> Browser tab
    fireEvent.click(screen.getByRole('button', { name: /open bramble profile/i }));
    fireEvent.click(await screen.findByRole('tab', { name: /browser/i }));
    expect(await screen.findByText(/Google Chrome ready/i)).toBeInTheDocument();

    // Switch access from Off -> Browse & read -> Can interact
    const accessGroup = screen.getByRole('group', { name: /browser access for bramble/i });
    fireEvent.click(within(accessGroup).getByRole('button', { name: /browse & read/i }));
    expect(await screen.findByText(/can now browse and read websites/i)).toBeInTheDocument();
    fireEvent.click(within(accessGroup).getByRole('button', { name: /can interact/i }));
    expect(await screen.findByText(/can now interact with websites/i)).toBeInTheDocument();

    // Open minion's dedicated browser to sign in
    fireEvent.click(screen.getByRole('button', { name: /open browser to sign in/i }));
    expect(await screen.findByText(/browser open/i)).toBeInTheDocument();

    // Launch Show Me recorder, stream live steps, verify password redaction, and save workflow
    fireEvent.click(screen.getByRole('button', { name: /record with show me/i }));
    const showMeDialog = await screen.findByRole('dialog', {
      name: /show bramble a web routine/i,
    });
    expect(within(showMeDialog).getByText(/passwords are never recorded/i)).toBeInTheDocument();
    fireEvent.change(within(showMeDialog).getByLabelText(/starting website/i), {
      target: { value: 'https://portal.northstar-supply.example/orders' },
    });
    fireEvent.click(within(showMeDialog).getByRole('button', { name: /start show me/i }));

    expect(
      await within(showMeDialog).findByText(/Export weekly summary/i, {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(within(showMeDialog).getByText(/Private — not saved/i)).toBeInTheDocument();

    fireEvent.click(within(showMeDialog).getByRole('button', { name: /stop & review steps/i }));
    const wfNameInput = await within(showMeDialog).findByLabelText(/workflow name/i);
    fireEvent.change(wfNameInput, { target: { value: 'Check weekly supplier orders' } });
    fireEvent.click(within(showMeDialog).getByRole('button', { name: /^save workflow$/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Replay saved workflow directly from Browser tab
    expect(await screen.findByText('Check weekly supplier orders')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /run now/i }));
    expect(await screen.findByText(/Skipped 1 private field\./i)).toBeInTheDocument();

    // Return to chat -> Browser pill is visible -> trigger Minion Browser Approval Card!
    fireEvent.click(screen.getByRole('button', { name: /back to chat/i }));
    expect(await screen.findByRole('button', { name: /^browser$/i })).toBeInTheDocument();

    const composer = await screen.findByRole('textbox', { name: /message bramble/i });
    fireEvent.change(composer, {
      target: { value: 'Open the supplier portal and submit the purchase order.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    const browserCard = await screen.findByRole(
      'region',
      { name: /approval request:.*in minion browser/i },
      { timeout: 3000 },
    );
    expect(within(browserCard).getByText(/moves money/i)).toBeInTheDocument();
    expect(within(browserCard).getByText(/northstar-supply\.example/i)).toBeInTheDocument();

    fireEvent.click(within(browserCard).getByRole('button', { name: /approve & run/i }));
    expect(await within(browserCard).findByText(/approved & completed/i)).toBeInTheDocument();
  });

  it('configures a backup model, schedules an automation with a Show Me workflow & finish checks, and approves an overnight card in Morning Briefing', async () => {
    await useRolesStore.getState().loadRoles();
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
    });
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'amber',
    });
    await setMinionBrowserSettings({ minionId: bramble.id, accessMode: 'interactive', headless: false });
    await useBrowserStore.getState().saveWorkflow({
      minionId: bramble.id,
      name: 'Check weekly supplier orders',
      startUrl: 'https://portal.northstar-supply.example/orders',
      steps: [
        {
          id: 'step-1',
          kind: 'click',
          label: 'Click "Export weekly summary"',
          targetName: 'Export weekly summary',
          sensitive: false,
        },
      ],
    });

    render(<App />);

    // 1. Configure Mochi's Backup AI Provider in Minion Profile
    const sidebar = screen.getByRole('complementary', { name: /team sidebar/i });
    fireEvent.click(within(sidebar).getByRole('button', { name: /Mochi/i }));
    fireEvent.click(await screen.findByRole('button', { name: /open mochi profile/i }));

    const backupTrigger = await screen.findByRole('button', {
      name: /backup ai account and model for mochi/i,
    });
    fireEvent.click(backupTrigger);
    const backupDialog = await screen.findByRole('dialog', {
      name: /choose backup ai account and model/i,
    });
    fireEvent.click(within(backupDialog).getByRole('button', { name: /^OpenCode \(System\)$/i }));
    fireEvent.click(within(backupDialog).getByRole('button', { name: /^Apply$/i }));
    expect(await screen.findByText(/backup AI provider set to OpenCode/i)).toBeInTheDocument();

    // 2. Open Automations from sidebar and schedule a starter cash check for Mochi + a workflow routine for Bramble
    fireEvent.click(within(sidebar).getByRole('button', { name: /open automations/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Automations' })).toBeInTheDocument();

    // Use starter template for Mochi
    fireEvent.click(await screen.findByRole('button', { name: /Morning cash & invoice check/i }));
    const autoDialog = await screen.findByRole('dialog', { name: /schedule an automation/i });
    expect(autoDialog.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|cron/i);
    fireEvent.click(within(autoDialog).getByRole('button', { name: /save schedule/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(await screen.findByText('3 required topics')).toBeInTheDocument();

    // Schedule a second automation for Bramble attaching the saved Show Me workflow + triggering an overnight approval
    fireEvent.click(screen.getByRole('button', { name: /new automation/i }));
    const autoDialog2 = await screen.findByRole('dialog', { name: /schedule an automation/i });
    fireEvent.click(within(autoDialog2).getByRole('button', { name: 'Monthly' }));
    fireEvent.change(within(autoDialog2).getByLabelText('Day of month'), { target: { value: '28' } });
    fireEvent.click(within(autoDialog2).getByRole('button', { name: 'Weekly' }));
    expect(within(autoDialog2).getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(autoDialog2).getByRole('button', { name: 'Monthly' }));
    expect(within(autoDialog2).getByLabelText('Day of month')).toHaveValue('28');
    fireEvent.change(within(autoDialog2).getByLabelText(/^teammate$/i), {
      target: { value: bramble.id },
    });
    fireEvent.change(within(autoDialog2).getByLabelText(/automation name/i), {
      target: { value: 'Weekly supplier follow-up' },
    });
    fireEvent.change(within(autoDialog2).getByLabelText(/what should they do/i), {
      target: {
        value: 'Run supplier portal check and prepare restock order confirmation for owner approval.',
      },
    });
    const wfSelect = within(autoDialog2).getByLabelText(/attach show me routine/i);
    const wfOptions = Array.from((wfSelect as HTMLSelectElement).options);
    const supplierOpt = wfOptions.find((o) => o.text.includes('Check weekly supplier orders'));
    expect(supplierOpt).toBeDefined();
    fireEvent.change(wfSelect, { target: { value: supplierOpt!.value } });
    fireEvent.click(within(autoDialog2).getByRole('button', { name: /save schedule/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Run both automations now
    const runButtons = await screen.findAllByRole('button', { name: /run now/i });
    expect(runButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(runButtons[0]!);
    fireEvent.click(runButtons[1]!);

    // 3. Open Morning Briefing -> verify backup recovery, finish checks, and approve the waiting overnight Approval Card
    fireEvent.click(within(sidebar).getByRole('button', { name: /open morning briefing/i }));
    const briefingMain = await screen.findByRole('main', { name: /morning business briefing/i });
    expect(
      await within(briefingMain).findByText(/Backup: OpenCode/i, {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    const overnightCard = await within(briefingMain).findByRole(
      'region',
      { name: /approval request:.*in minion browser/i },
      { timeout: 3000 },
    );
    expect(within(overnightCard).getByText(/\$1,240\.00 USD/i)).toBeInTheDocument();

    expect(within(briefingMain).getByRole('button', { name: 'Stop' })).toBeEnabled();
    expect(within(briefingMain).getAllByRole('button', { name: 'Run again' })).toHaveLength(1);
    // Generate executive digest
    fireEvent.click(within(briefingMain).getByRole('button', { name: /generate executive digest/i }));
    expect(
      await within(briefingMain).findByText(/Executive Digest by /i, {}, { timeout: 3000 }),
    ).toBeInTheDocument();

    // Approve the overnight request directly from Morning Briefing — B.02 retains the confirmed outcome & Review in chat link for the visit
    fireEvent.click(within(overnightCard).getByRole('button', { name: /approve & run/i }));
    await waitFor(() => {
      expect(within(overnightCard).getByText(/approved & completed/i)).toBeInTheDocument();
      expect(within(overnightCard).getByRole('button', { name: /review in chat/i })).toBeInTheDocument();
      expect(useAppsStore.getState().pendingApprovals).toHaveLength(0);
    });
    expect(briefingMain.textContent).not.toMatch(/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|cron/i);

    await waitFor(() => expect(useAutomationsStore.getState().runs.find((r) =>
      r.minionId === bramble.id)?.status).toBe('completed'));
    fireEvent.click(within(briefingMain).getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(within(briefingMain).queryByText('Mark all read')).not.toBeInTheDocument());
    fireEvent.click(within(sidebar).getByRole('button', { name: /open automations/i }));
    const newSchedule = await screen.findByRole('button', { name: 'New automation' });
    newSchedule.focus();
    fireEvent.click(newSchedule);
    const editor = await screen.findByRole('dialog', { name: /schedule an automation/i });
    fireEvent.change(within(editor).getByLabelText('Automation name'), { target: { value: 'Keep draft' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save schedule' }));
    expect(await within(editor).findByRole('alert')).toHaveFocus();
    expect(within(editor).getByLabelText('Automation name')).toHaveValue('Keep draft');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(newSchedule).toHaveFocus());
    expect(useAutomationsStore.getState().automations.some((a) => a.minionId === mochi.id)).toBe(true);
  }, 12_000);
});
