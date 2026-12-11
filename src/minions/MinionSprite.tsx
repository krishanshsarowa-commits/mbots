import { memo, useMemo } from 'react';
import { MINION_PALETTES, type MinionPaletteId } from './palettes';
import { buildMinionRects } from './renderer';
import {
  getMinionCharacter,
  SPRITE_GRID_SIZE,
  type MinionCharacterId,
} from './sprites';

export interface MinionSpriteProps {
  characterId: MinionCharacterId;
  paletteId?: MinionPaletteId;
  size?: number;
  className?: string;
  title?: string;
  decorative?: boolean;
}

export const MinionSprite = memo(function MinionSprite({
  characterId,
  paletteId,
  size = 40,
  className,
  title,
  decorative = true,
}: MinionSpriteProps) {
  const character = getMinionCharacter(characterId);
  const palette = MINION_PALETTES[paletteId ?? character.defaultPalette];

  const rects = useMemo(
    () => buildMinionRects(character.grid, palette),
    [character.grid, palette],
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${SPRITE_GRID_SIZE} ${SPRITE_GRID_SIZE}`}
      shapeRendering="crispEdges"
      className={className}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : (title ?? character.name)}
    >
      {rects.map((rect) => (
        <rect
          key={`${rect.x}-${rect.y}`}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          fill={rect.fill}
        />
      ))}
    </svg>
  );
});
