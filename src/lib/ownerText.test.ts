import { describe, expect, it } from 'vitest';
import { applyPlainEdits, memoryNotes, plainText } from './ownerText';

describe('owner-facing text', () => {
  it('keeps hidden workspace details intact when a different line changes', () => {
    const raw = '# Memory — Jo\r\n\r\n## Orders\r\nCheck RUN-LOG.md\r\nDue today';
    expect(memoryNotes(raw)).toBe('Orders\nCheck activity log\nDue today');
    expect(applyPlainEdits(raw, 'Orders\nCheck activity log\nDue Friday', true))
      .toBe('# Memory — Jo\n\n## Orders\nCheck RUN-LOG.md\nDue Friday');
    const instructions = 'Read AGENTS.md, minion.json and MEMORY.md';
    expect(plainText(instructions)).toBe('Read instructions, minion details and memory');
    expect(applyPlainEdits(instructions, 'New\n' + plainText(instructions))).toBe('New\n' + instructions);
  });

  it('replaces starter prompts with the first note, keeping the document title', () => {
    const raw = '# Memory — Jo\n\n## About the business\n\n## Ongoing work\n\n## Things to remember\n';
    expect(memoryNotes(raw)).toBe('');
    expect(applyPlainEdits(raw, 'We close on Fridays.', true)).toBe('# Memory — Jo\n\nWe close on Fridays.');
  });
});
