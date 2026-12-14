import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  BOT_EXPRESSIONS,
  MINION_CHARACTERS,
  MINION_PALETTES,
  MINION_PALETTE_IDS,
  MinionSprite,
  SPRITE_GRID_SIZE,
  getMinionCharacter,
  isAnimatedExpression,
} from './index';
import { AvatarGroup } from '../ui';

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

describe('expressive pixel-contour bot avatars', () => {
  it('defines 12 unique original characters with distinct 25x25 contours and approved defaults', () => {
    expect(SPRITE_GRID_SIZE).toBe(25);
    expect(MINION_CHARACTERS).toHaveLength(12);
    expect(MINION_PALETTE_IDS).toHaveLength(9);
    expect(MINION_PALETTE_IDS).toContain('lilac');

    expect(getMinionCharacter('bramble').defaultPalette).toBe('sky');
    expect(getMinionCharacter('cobalt').defaultPalette).toBe('amber');
    expect(getMinionCharacter('mochi').defaultPalette).toBe('lilac');

    // Exact B.01 approved hex tokens for Bramble (sky), Cobalt (amber), and Mochi (lilac)
    expect(MINION_PALETTES.sky.body).toBe('#449FFF');
    expect(MINION_PALETTES.amber.body).toBe('#FFDA49');
    expect(MINION_PALETTES.lilac.body).toBe('#D4ACFF');

    const names = new Set<string>();
    const ids = new Set<string>();
    const outlines = new Set<string>();
    const bodies = new Set<string>();

    for (const character of MINION_CHARACTERS) {
      expect(ids.has(character.id)).toBe(false);
      ids.add(character.id);

      const lowerName = character.name.toLowerCase();
      expect(names.has(lowerName)).toBe(false);
      expect(FORBIDDEN_NAMES.has(lowerName)).toBe(false);
      names.add(lowerName);

      expect(MINION_PALETTES[character.defaultPalette]).toBeDefined();
      expect(character.shape.outline).toMatch(/^M.*Z$/);
      expect(character.shape.body).toMatch(/^M.*Z$/);
      expect(character.shape.hi).toMatch(/^M.*Z$/);
      expect(character.shape.lo).toMatch(/^M.*Z$/);
      expect(character.shape.idleMouth).toMatch(/^M.*Z$/);

      expect(outlines.has(character.shape.outline)).toBe(false);
      expect(bodies.has(character.shape.body)).toBe(false);
      outlines.add(character.shape.outline);
      bodies.add(character.shape.body);
    }
  });

  it('renders 7 distinct readable expressions for every character on a clean circular well', () => {
    expect(BOT_EXPRESSIONS).toHaveLength(7);

    for (const character of MINION_CHARACTERS) {
      const renderedMarkups = new Set<string>();

      for (const expression of BOT_EXPRESSIONS) {
        const { container, unmount } = render(
          <MinionSprite
            characterId={character.id}
            expression={expression}
            size={28}
            decorative
          />,
        );

        const svg = container.querySelector('svg.bot-avatar');
        expect(svg).not.toBeNull();
        expect(svg).toHaveAttribute('viewBox', '0 0 25 25');
        expect(svg).toHaveAttribute('width', '28');
        expect(svg).toHaveAttribute('height', '28');
        expect(svg).toHaveAttribute('data-bot', character.id);
        expect(svg).toHaveAttribute('data-expression', expression);

        const well = svg?.querySelector('circle');
        expect(well).not.toBeNull();
        expect(well).toHaveAttribute('fill', 'var(--bot-well)');

        const hasAnim = Boolean(
          svg?.querySelector('.bot-anim-work, .bot-anim-think'),
        );
        expect(hasAnim).toBe(isAnimatedExpression(expression));

        renderedMarkups.add(svg!.innerHTML);
        unmount();
      }

      expect(renderedMarkups.size).toBe(7);
    }
  });

  it('disables motion when staticFace is true and exposes accessible image labels only when non-decorative', () => {
    const { container: liveWork } = render(
      <MinionSprite
        characterId="cobalt"
        paletteId="coral"
        expression="working"
        size={64}
        decorative={false}
      />,
    );

    const liveSvg = liveWork.querySelector('svg');
    expect(liveSvg).not.toBeNull();
    expect(liveSvg).toHaveAttribute('role', 'img');
    expect(liveSvg).toHaveAttribute('aria-label', 'Cobalt, Working');
    expect(liveSvg).toHaveAttribute('data-palette', 'coral');
    expect(liveSvg?.querySelector('.bot-anim-work')).not.toBeNull();

    const { container: staticWork } = render(
      <MinionSprite
        characterId="cobalt"
        expression="working"
        staticFace
        size={28}
        decorative
      />,
    );
    const staticSvg = staticWork.querySelector('svg');
    expect(staticSvg).toHaveAttribute('aria-hidden', 'true');
    expect(staticSvg).not.toHaveAttribute('role');
    expect(staticSvg?.querySelector('.bot-anim-work, .bot-anim-think')).toBeNull();
  });

  it('keeps stacked channel AvatarGroup faces tiny, neutral, and static', () => {
    const { container } = render(
      <AvatarGroup
        members={[
          { characterId: 'bramble', paletteId: 'sky', name: 'Bramble' },
          { characterId: 'cobalt', paletteId: 'amber', name: 'Cobalt' },
          { characterId: 'mochi', paletteId: 'lilac', name: 'Mochi' },
        ]}
      />,
    );
    const svgs = container.querySelectorAll('svg.bot-avatar');
    expect(svgs).toHaveLength(3);
    for (const svg of svgs) {
      expect(svg).toHaveAttribute('data-expression', 'idle');
      expect(svg).toHaveAttribute('data-static', 'true');
      expect(svg.querySelector('.bot-anim-work, .bot-anim-think')).toBeNull();
    }
  });
});
