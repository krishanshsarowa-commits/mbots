import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { PIN_LIMIT_MESSAGE, resetBrowserApiState } from './lib/api';
import { useMinionsStore } from './stores/minionsStore';
import { useRolesStore } from './stores/rolesStore';
import { useToastStore } from './stores/toastStore';

function resetAllState() {
  resetBrowserApiState();
  useRolesStore.getState().reset();
  useMinionsStore.getState().reset();
  useToastStore.setState({ toasts: [] });
}

describe('M Bots B1 user flows', () => {
  beforeEach(() => {
    resetAllState();
  });

  it('completes the 3-step hire flow without technical jargon', async () => {
    render(<App />);

    // Empty state shown initially
    expect(
      await screen.findByRole('heading', { name: /hire your first minion/i }),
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

    // Modal closes, toast appears, profile opens for Penny
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /hire a minion/i })).not.toBeInTheDocument();
    });

    expect(await screen.findByText('Penny joined your team')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Penny' }),
    ).toBeInTheDocument();

    const profileEditor = screen.getByLabelText(/minion instructions/i) as HTMLTextAreaElement;
    await waitFor(() => {
      expect(profileEditor.value).toBe(
        'Watch our monthly cash flow closely and review invoices on Fridays.',
      );
    });
    expect(profileEditor.value).not.toMatch(/^#\s|\*\*Role:\*\*|---|mbots:header/m);
    expect(screen.getByRole('main').textContent).not.toMatch(/MEMORY\.md|AGENTS\.md|minion\.json/i);
  });

  it('validates that minion name is required in hire step 2', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: /hire your first minion/i });

    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: /hire a minion/i }));
    const dialog = await screen.findByRole('dialog', { name: /hire a minion/i });

    // Advance from step 1 to step 2
    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    const nameInput = within(dialog).getByLabelText(/minion name/i);
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    // Remains on step 2 with validation alert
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

    // Delta is selected and unpinned
    expect(await screen.findByRole('heading', { level: 1, name: 'Delta' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^pin$/i }));

    expect(await screen.findByText(PIN_LIMIT_MESSAGE)).toBeInTheDocument();
  });

  it('creates a custom role inline during step 1 and hires a minion with it', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: /hire your first minion/i });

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
      target: { value: 'Categorize expenses weekly and flag unusual bills.' },
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /save role & continue/i }));

    // Advances to step 2
    const nameInput = await within(dialog).findByLabelText(/minion name/i);
    fireEvent.change(nameInput, { target: { value: 'Ledger' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /next/i }));

    // Step 3 shows custom role and hires Ledger
    fireEvent.click(within(dialog).getByRole('button', { name: /hire ledger/i }));
    expect(await screen.findByText('Ledger joined your team')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Ledger' })).toBeInTheDocument();
    expect(screen.getAllByText('Bookkeeper').length).toBeGreaterThanOrEqual(1);
  });

  it('shows no file names in the role library modal across all built-in roles', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: /hire your first minion/i });

    fireEvent.click(screen.getByRole('button', { name: /open profile and theme menu/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^roles$/i }));

    const dialog = await screen.findByRole('dialog', { name: /role library/i });
    const roleButtons = within(within(dialog).getByLabelText(/roles list/i)).getAllByRole('button');
    // Skip the "New role" button at index 0; inspect all 8 built-in roles
    for (const button of roleButtons.slice(1)) {
      fireEvent.click(button);
      const editor = within(dialog).getByLabelText(/starter instructions/i) as HTMLTextAreaElement;
      expect(editor.value).not.toMatch(/MEMORY\.md|AGENTS\.md|minion\.json|\.md\b|\.json\b/i);
      expect(dialog.textContent).not.toMatch(/MEMORY\.md|AGENTS\.md|minion\.json/i);
    }
  });
});
