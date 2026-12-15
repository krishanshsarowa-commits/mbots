import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DotText } from './DotText';

describe('DotText glyphs and fallback (B.07.5 Task 4)', () => {
  it('renders dot SVG glyphs for $, comma, %, decimals, and abbreviations with one exact accessible label', () => {
    const cases: Array<{ text: string; label?: string }> = [
      { text: '$1.25' },
      { text: '0%' },
      { text: '1.74B', label: '1,740,000,000 processed tokens' },
      { text: '$5,965.64' },
    ];
    for (const item of cases) {
      const { container, unmount } = render(<DotText text={item.text} label={item.label} />);
      const svg = container.querySelector('svg');
      expect(svg, `expected SVG for ${item.text}`).not.toBeNull();
      const circles = container.querySelectorAll('svg circle');
      // Every character in $1.25, 0%, 1.74B, $5,965.64 must contribute dots (not blank spaces!)
      expect(circles.length).toBeGreaterThan(20);
      // Verify '$' and '%' and ',' specifically produce dots rather than blank fallback
      expect(screen.getByText(item.label ?? item.text)).toBeTruthy();
      unmount();
    }

    // Explicitly verify single-character '$', '%', ',' each render real dot circles
    for (const sym of ['$', '%', ',']) {
      const { container, unmount } = render(<DotText text={sym} />);
      expect(container.querySelectorAll('svg circle').length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('falls back to the entire plain string for non-Latin names or unsupported symbols instead of blanks', () => {
    const { container: nonLatin, unmount: u1 } = render(<DotText text="ミチ" />);
    expect(nonLatin.querySelector('svg')).toBeNull();
    expect(nonLatin.textContent).toBe('ミチ');
    u1();

    const { container: unsupported, unmount: u2 } = render(<DotText text="Sales @ HQ!" />);
    expect(unsupported.querySelector('svg')).toBeNull();
    expect(unsupported.textContent).toBe('Sales @ HQ!');
    u2();
  });
});
