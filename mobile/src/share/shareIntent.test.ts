import { describe, expect, it } from 'vitest';
import {
  composeSharedMessageContent,
  estimateBase64Bytes,
  parseRawSharePayload,
  parseShareDeepLink,
} from './shareIntent';

describe('Bucket M.08 — Share-to-M-Bots (#8) Payload Normalization', () => {
  it('parses Android ACTION_SEND JSON payloads, caps at 3 attachments, and drops empty shares', () => {
    expect(parseRawSharePayload(null)).toBeNull();
    expect(parseRawSharePayload('{}')).toBeNull();

    const parsed = parseRawSharePayload(
      JSON.stringify({
        subject: 'Q4 Pricing Deck',
        text: 'https://northstar.io/q4-deck',
        attachments: [
          { name: 'a.png', mimeType: 'image/png', dataBase64: 'AAAA' },
          { name: 'b.png', mimeType: 'image/png', dataBase64: 'BBBB' },
          { name: 'c.pdf', mimeType: 'application/pdf', dataBase64: 'CCCC' },
          { name: 'd.pdf', mimeType: 'application/pdf', dataBase64: 'DDDD' },
        ],
        receivedAt: 1700000000000,
      }),
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.subject).toBe('Q4 Pricing Deck');
    expect(parsed!.text).toBe('https://northstar.io/q4-deck');
    expect(parsed!.attachments).toHaveLength(3);
    expect(estimateBase64Bytes('AAAA')).toBe(3);
  });

  it('composes clean messages from note + subject + text and parses share deep links', () => {
    const composed = composeSharedMessageContent(
      {
        subject: 'Northstar Article',
        text: 'https://northstar.io/blog/ai-ops',
        attachments: [],
      },
      'Summarize key pricing angles for Elena',
    );
    expect(composed).toBe(
      'Summarize key pricing angles for Elena\n\nShared: Northstar Article\n\nhttps://northstar.io/blog/ai-ops',
    );

    const fileOnly = composeSharedMessageContent(
      {
        subject: '',
        text: '',
        attachments: [{ name: 'invoice.pdf', mimeType: 'application/pdf', dataBase64: 'AQID' }],
      },
      '',
    );
    expect(fileOnly).toBe('Shared 1 file from Android.');

    const deep = parseShareDeepLink(
      'mbots-mobile://share?subject=Deal%20Link&text=https%3A%2F%2Fnorthstar.io%2Fdeal',
    );
    expect(deep?.subject).toBe('Deal Link');
    expect(deep?.text).toBe('https://northstar.io/deal');
  });
});
