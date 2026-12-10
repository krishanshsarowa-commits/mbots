import { describe, expect, it } from 'vitest';
import { MINION_CHARACTERS } from '../minions';
import {
  PLACEHOLDER_PINNED,
  generatePlaceholderChats,
} from './placeholder';

describe('placeholder data generator', () => {
  it('provides 3 pinned minions with at least one status indicator', () => {
    expect(PLACEHOLDER_PINNED).toHaveLength(3);
    expect(PLACEHOLDER_PINNED.some((minion) => Boolean(minion.status))).toBe(true);
  });

  it('generates 50 chat rows including group rows with 2-3 members', () => {
    const chats = generatePlaceholderChats();
    expect(chats).toHaveLength(50);

    const ids = new Set(chats.map((chat) => chat.id));
    expect(ids.size).toBe(50);

    const groups = chats.filter((chat) => chat.kind === 'group');
    expect(groups.length).toBeGreaterThanOrEqual(4);
    for (const group of groups) {
      expect(group.members.length).toBeGreaterThanOrEqual(2);
      expect(group.members.length).toBeLessThanOrEqual(3);
      expect(group.preview.length).toBeGreaterThan(0);
      expect(group.time.length).toBeGreaterThan(0);
    }

    const directChats = chats.filter((chat) => chat.kind === 'direct');
    const usedCharacters = new Set(directChats.map((chat) => chat.characterId));
    expect(usedCharacters.size).toBe(MINION_CHARACTERS.length);
  });
});
