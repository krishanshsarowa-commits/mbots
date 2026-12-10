import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  MINION_CHARACTERS,
  MINION_PALETTES,
  MinionSprite,
  SPRITE_GRID_SIZE,
  buildMinionRects,
} from './index';

const FORBIDDEN_NAMES = new Set([
  'nova',
  'echo',
  'pip',
  'basil',
  'rivet',
  'quill',
  'tally',
  'dusk',
  'dusk bot',
  'openbot',
]);

describe('pixel-art minion sprites', () => {
  it('defines 12 original characters with valid 12x12 grids and two-pixel eyes', () => {
    expect(MINION_CHARACTERS).toHaveLength(12);

    const names = new Set<string>();
    const ids = new Set<string>();

    for (const character of MINION_CHARACTERS) {
      expect(ids.has(character.id)).toBe(false);
      ids.add(character.id);

      const lowerName = character.name.toLowerCase();
      expect(names.has(lowerName)).toBe(false);
      expect(FORBIDDEN_NAMES.has(lowerName)).toBe(false);
      names.add(lowerName);

      expect(character.grid).toHaveLength(SPRITE_GRID_SIZE);
      let eyePixels = 0;
      for (const row of character.grid) {
        expect(row).toHaveLength(SPRITE_GRID_SIZE);
        for (const token of row) {
          expect(['.', 'B', 'S', 'H', 'E', 'A']).toContain(token);
          if (token === 'E') eyePixels += 1;
        }
      }
      expect(eyePixels).toBe(2);
    }
  });

  it('merges consecutive pixels of the same token into horizontal rects', () => {
    const rects = buildMinionRects(['..BBB..E.E..'], MINION_PALETTES.indigo);
    expect(rects).toEqual([
      { x: 2, y: 0, width: 3, height: 1, fill: MINION_PALETTES.indigo.body },
      { x: 7, y: 0, width: 1, height: 1, fill: MINION_PALETTES.indigo.eye },
      { x: 9, y: 0, width: 1, height: 1, fill: MINION_PALETTES.indigo.eye },
    ]);
  });

  it('renders crispEdges inline SVG with palette override', () => {
    const { container } = render(
      <MinionSprite
        characterId="cobalt"
        paletteId="coral"
        size={64}
        decorative={false}
      />,
    );

    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('shape-rendering', 'crispEdges');
    expect(svg).toHaveAttribute('width', '64');
    expect(svg).toHaveAttribute('height', '64');
    expect(svg).toHaveAttribute('role', 'img');
    expect(svg).toHaveAttribute('aria-label', 'Cobalt');

    const rects = container.querySelectorAll('rect');
    expect(rects.length).toBeGreaterThan(0);
    const fills = new Set(Array.from(rects).map((r) => r.getAttribute('fill')));
    expect(fills.has(MINION_PALETTES.coral.body)).toBe(true);
    expect(fills.has(MINION_PALETTES.coral.eye)).toBe(true);
  });
});
