import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../lib/api';
import { useChannelsStore } from '../stores/channelsStore';
import { useProvidersStore } from '../stores/providersStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { TeamArchitectModal } from './TeamArchitectModal';

function openDialog() {
  const onClose = vi.fn();
  const view = render(<TeamArchitectModal open onClose={onClose} onOpenProviders={vi.fn()} />);
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByText('Software'));
  return { ...view, dialog, onClose };
}

describe('Team Architect review', () => {
  beforeEach(async () => {
    api.resetBrowserApiState();
    useRolesStore.getState().reset();
    useMinionsStore.getState().reset();
    useChannelsStore.getState().reset();
    useProvidersStore.getState().reset();
    await useProvidersStore.getState().hydrateProviders();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('keeps an edited description when providers refresh and follows explicit choices', () => {
    const { dialog } = openDialog();
    const select = dialog.getByRole('combobox');
    expect(dialog.getByText('Software')).toHaveAttribute('aria-pressed', 'true');
    const field = dialog.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'We make candles.' } });
    expect(dialog.getByText('Software')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.keyDown(dialog.getByRole('radio', { checked: true }), { key: 'ArrowRight' });
    expect(dialog.getByRole('radio', { checked: true })).toHaveTextContent('Full team');
    act(() => useProvidersStore.setState({ defaultProviderId: 'opencode' }));
    expect(select).toHaveValue('opencode');
    fireEvent.change(select, { target: { value: 'codex' } });
    act(() => useProvidersStore.setState({ providers: [...useProvidersStore.getState().providers] }));
    expect(select).toHaveValue('codex');
    expect(field).toHaveValue('We make candles.');
  });

  it('cancels on unmount, drains stale proposals and hides raw provider failures', async () => {
    let reject!: (reason: Error) => void;
    const pending = new Promise<api.ArchitectProposal>((_, fail) => { reject = fail; });
    const proposal = vi.spyOn(api, 'proposeArchitectTeam').mockReturnValueOnce(pending);
    const cancel = vi.spyOn(api, 'cancelArchitectProposal').mockResolvedValue(true);
    const old = openDialog();
    fireEvent.click(old.dialog.getByText('Design my team'));
    await waitFor(() => expect(proposal).toHaveBeenCalledOnce());
    expect(old.dialog.getByRole('status')).toHaveTextContent('Designing your team of 5');
    old.unmount();
    expect(cancel).toHaveBeenCalledOnce();
    const { dialog } = openDialog();
    proposal.mockRejectedValueOnce(new Error('CLI JSON /private/minion.json'));
    fireEvent.click(dialog.getByText('Design my team'));
    reject(new Error('stale'));
    expect(await dialog.findByRole('alert')).not.toHaveTextContent(/stale|CLI|JSON|private/i);
    fireEvent.click(dialog.getByText('Retry'));
    expect(await dialog.findByText('Product Strategist')).toBeInTheDocument();
  });

  it('validates names, swaps pins and applies appearance edits in a single locked hire', async () => {
    const { dialog, onClose } = openDialog();
    fireEvent.click(dialog.getByText('Starter blueprint'));
    const hire = await dialog.findByRole('button', { name: 'Hire 5 minions' });
    const field = dialog.getByLabelText('Name for CEO');
    fireEvent.change(field, { target: { value: 'MOCHI' } });
    expect(hire).toBeDisabled();
    fireEvent.change(field, { target: { value: 'Alex' } });
    expect(dialog.getByLabelText('Pin Kip')).toBeDisabled();
    fireEvent.click(dialog.getByLabelText('Unpin Alex'));
    fireEvent.click(dialog.getByLabelText('Pin Kip'));
    fireEvent.click(dialog.getByLabelText('Change Alex character and color'));
    fireEvent.click(dialog.getByLabelText('Opal'));
    fireEvent.click(dialog.getByLabelText('Berry'));
    fireEvent.click(dialog.getByLabelText('Edit Mochi instructions'));
    const template = dialog.getByLabelText(/Starting instructions for future hires/i);
    fireEvent.change(template, { target: { value: '' } });
    expect(hire).toBeDisabled();
    fireEvent.change(template, { target: { value: 'Ask first.' } });
    expect(hire).toBeEnabled();
    const call = vi.spyOn(api, 'hireArchitectTeam');
    fireEvent.click(hire);
    fireEvent.click(hire);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(call).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]![0].minions[1]?.customRole?.instructions).toBe('Ask first.');
    expect(call.mock.calls[0]![0].minions[1]?.instructions).not.toBe('Ask first.');
    expect(call.mock.calls[0]![0].minions[0]).toMatchObject({
      name: 'Alex', characterId: 'opal', paletteId: 'berry', pin: false,
    });
  });
});
