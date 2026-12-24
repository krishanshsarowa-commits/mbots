import { describe, expect, it } from 'vitest';
import {
  extractMentionNames,
  filterMentionCandidates,
  getActiveMentionQuery,
  insertMentionToken,
} from './mentions';

const MEMBERS = [
  { id: 'bot-sales', name: 'Bramble' },
  { id: 'bot-cfo', name: 'Penny' },
  { id: 'bot-ops', name: 'Mochi' },
];

describe('Group Channel @mention helpers', () => {
  it('extracts unique mention names without matching email addresses', () => {
    expect(extractMentionNames('@Penny check invoice for ceo@acme.com and loop in @Mochi and @penny')).toEqual([
      'Penny',
      'Mochi',
    ]);
  });

  it('detects active trailing @query and filters candidates', () => {
    expect(getActiveMentionQuery('Hey @pe')).toBe('pe');
    expect(getActiveMentionQuery('Hey @')).toBe('');
    expect(getActiveMentionQuery('Hey Penny')).toBeNull();
    expect(filterMentionCandidates('Hey @pe', MEMBERS).map((m) => m.name)).toEqual(['Penny']);
    expect(filterMentionCandidates('No mention yet', MEMBERS)).toHaveLength(3);
  });

  it('replaces trailing partial @mention or appends cleanly', () => {
    expect(insertMentionToken('Please ask @pe', 'Penny')).toBe('Please ask @Penny ');
    expect(insertMentionToken('', 'Bramble')).toBe('@Bramble ');
    expect(insertMentionToken('Confirm Q4 numbers', 'Mochi')).toBe('Confirm Q4 numbers @Mochi ');
    expect(insertMentionToken('@Bramble ', 'Penny')).toBe('@Bramble @Penny ');
  });
});
