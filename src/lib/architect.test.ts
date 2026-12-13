import { beforeEach, describe, expect, it } from 'vitest';
import {
  cancelArchitectProposal, getMinionMemory, hireArchitectTeam, listMinions, listRoles,
  proposeArchitectTeam, resetBrowserApiState, type HireArchitectTeamInput,
} from './api';
import { memoryNotes } from './ownerText';

const blueprint = (businessDescription: string) =>
  proposeArchitectTeam({ businessDescription, teamSize: 3, useStarterBlueprint: true });

describe('Team Architect browser preview', () => {
  beforeEach(resetBrowserApiState);

  it('keeps cancellation separate from the next proposal', async () => {
    const pending = proposeArchitectTeam({ businessDescription: 'Studio' });
    const stopped = expect(pending).rejects.toThrow(/cancelled/);
    expect(await cancelArchitectProposal()).toBe(true);
    const next = blueprint('Local salon appointments');
    await stopped;
    expect((await next).minions[0]?.roleName).toBe('Booking & Front Desk');
  });

  it('publishes no new roles or minions on invalid late items', async () => {
    const { minions } = await blueprint('Solo creator');
    const original = await listRoles();
    expect(minions[0]?.roleName).toBe('Content Producer');
    const input: HireArchitectTeamInput = {
      minions: minions.map((m) => ({ ...m, pin: true })),
      businessBrief: '### Café\nCLI JSON slug AGENTS.MD Memory.md minion.JSON run-log.MD',
      saveBusinessBriefToMemory: true,
    };
    input.minions[1]!.existingRoleId = 'missing';
    await expect(hireArchitectTeam(input)).rejects.toThrow();
    expect(await listRoles()).toEqual(original);
    expect(await listMinions()).toEqual([]);
    input.minions[1]!.existingRoleId = 'sales';
    const team = await hireArchitectTeam(input);
    expect(team.createdRoles).toHaveLength(1);
    expect(team.pinnedCount).toBe(3);
    const notes = memoryNotes(await getMinionMemory(team.leadMinionId));
    expect(notes).toContain('Café');
    expect(notes).not.toMatch(/\.md|\.json|\b(?:slug|cli|json)\b|^#/im);
    const extra = await blueprint('Podcast creator');
    expect(extra.minions.every((m) => !m.recommendedPin && !m.customRole)).toBe(true);
    expect(extra.minions.every((m) => !minions.some((x) => x.characterId === m.characterId))).toBe(true);
    await expect(hireArchitectTeam(input)).rejects.toThrow(/different name/);
    expect(await listMinions()).toHaveLength(3);
  });
});
