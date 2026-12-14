import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBrowserApiState, type Minion } from '../lib/api';
import { MINION_CHARACTERS, MINION_PALETTE_IDS } from '../minions';
import { useChannelsStore } from '../stores/channelsStore';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { Sidebar } from './Sidebar';

const ROLE_IDS = ['ceo', 'cfo', 'sales', 'marketing', 'hr', 'support', 'ops', 'analyst'];

function makeFiftyMinions(): Minion[] {
  const baseTime = 1_700_000_000_000;
  return Array.from({ length: 50 }, (_, index) => {
    const num = index + 1;
    const roleId = ROLE_IDS[index % ROLE_IDS.length] ?? 'ceo';
    const character = MINION_CHARACTERS[index % MINION_CHARACTERS.length] ?? MINION_CHARACTERS[0]!;
    const paletteId = MINION_PALETTE_IDS[index % MINION_PALETTE_IDS.length] ?? 'indigo';
    return {
      id: `minion-${String(num).padStart(2, '0')}`,
      name: num === 42 ? 'Zara Finance' : `Minion ${String(num).padStart(2, '0')}`,
      roleId,
      characterId: character.id,
      paletteId,
      folder: `minion-${num}`,
      pinnedAt: index < 3 ? baseTime + index : null,
      managerId: null,
      providerId: null,
      modelId: null,
      backupProviderId: null,
      backupModelId: null,
      permissionLevel: 'full',
      lastMessagePreview: null,
      lastMessageAt: null,
      createdAt: baseTime + (50 - index) * 1000,
      updatedAt: baseTime + (50 - index) * 1000,
    };
  });
}

describe('Sidebar with 50 minions', () => {
  beforeEach(async () => {
    resetBrowserApiState();
    useRolesStore.getState().reset();
    useMinionsStore.getState().reset();
    await useRolesStore.getState().loadRoles();
    useChannelsStore.getState().reset();
    useChannelsStore.setState({
      channels: Array.from({ length: 12 }, (_, i) => ({
        id: String(i), name: 'Group ' + i, description: '', memberIds: ['minion-01', 'minion-42'],
        lastMessagePreview: null, lastMessageAt: null, createdAt: i, updatedAt: i,
      })),
    });
    useMinionsStore.setState({
      minions: makeFiftyMinions(),
      selectedMinionId: 'minion-01',
      loaded: true,
    });
  });

  it('renders 50 minions and filters by minion name and role name', () => {
    render(
      <Sidebar
        onOpenHire={vi.fn()}
        onOpenArchitect={vi.fn()}
        onOpenOrgChart={vi.fn()}
        onOpenApps={vi.fn()}
        onOpenNewChannel={vi.fn()}
        onOpenRoles={vi.fn()}
        onOpenProviders={vi.fn()}
      />,
    );

    const initialItems = document.querySelectorAll('button[data-minion-item="true"]');
    expect(initialItems).toHaveLength(50);
    expect(document.querySelectorAll('[data-channel-item]')).toHaveLength(12);

    // Pinned section shows 3 pinned minions
    const pinnedSection = screen.getByRole('region', { name: /pinned minions/i });
    expect(pinnedSection.querySelectorAll('button')).toHaveLength(3);

    // Open search and filter by minion name
    fireEvent.click(screen.getByRole('button', { name: /search team/i }));
    const searchInput = screen.getByRole('textbox', { name: /search team/i });

    fireEvent.change(searchInput, { target: { value: 'Zara' } });
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(1);
    expect(screen.getByText('Zara Finance')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-channel-item]')).toHaveLength(12);
    fireEvent.change(searchInput, { target: { value: 'Group 11' } });
    expect(document.querySelectorAll('[data-channel-item]')).toHaveLength(1);

    // Filter by role name ("Operations Manager" -> indices 6, 14, 22, 30, 38, 46 = 6 minions)
    fireEvent.change(searchInput, { target: { value: 'Operations Manager' } });
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(6);

    // Clear search restores all 50
    fireEvent.click(screen.getByRole('button', { name: /clear search/i }));
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(50);
  });

  it('renders the labelled primary rail and collapses/expands the team list in one action', () => {
    const onOpenBriefing = vi.fn();
    const onOpenAutomations = vi.fn();
    const onOpenApps = vi.fn();

    render(
      <Sidebar
        onOpenBriefing={onOpenBriefing}
        onOpenAutomations={onOpenAutomations}
        onOpenHire={vi.fn()}
        onOpenArchitect={vi.fn()}
        onOpenOrgChart={vi.fn()}
        onOpenApps={onOpenApps}
        onOpenNewChannel={vi.fn()}
        onOpenRoles={vi.fn()}
        onOpenProviders={vi.fn()}
      />,
    );

    const rail = screen.getByRole('navigation', { name: /primary navigation/i });
    expect(rail).toHaveTextContent('Team');
    expect(rail).toHaveTextContent('Briefing');
    expect(rail).toHaveTextContent('Schedules');
    expect(rail).toHaveTextContent('Apps');
    expect(rail).toHaveTextContent('Settings');

    // Collapse team list in one click
    const collapseBtn = screen.getByRole('button', { name: /collapse team list/i });
    fireEvent.click(collapseBtn);
    expect(screen.queryByRole('region', { name: /pinned minions/i })).not.toBeInTheDocument();
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(0);

    // Rail destinations stay clickable while collapsed
    fireEvent.click(screen.getByRole('button', { name: /open morning briefing/i }));
    expect(onOpenBriefing).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /open automations/i }));
    expect(onOpenAutomations).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /open connected apps/i }));
    expect(onOpenApps).toHaveBeenCalledTimes(1);

    // Expand team list back in one click
    const expandBtn = screen.getByRole('button', { name: /expand team list/i });
    fireEvent.click(expandBtn);
    expect(document.querySelectorAll('button[data-minion-item="true"]')).toHaveLength(50);
  });
});
