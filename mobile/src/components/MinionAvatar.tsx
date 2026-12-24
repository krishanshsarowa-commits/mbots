import React, { memo } from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { getMinionPalette } from '../minions/palettes';
import {
  EXPRESSION_FACE_PATHS,
  getMinionCharacter,
  SPRITE_GRID_SIZE,
  type BotExpression,
} from '../minions/sprites';

export interface MinionAvatarProps {
  characterId?: string;
  paletteId?: string;
  expression?: BotExpression;
  size?: number;
  mono?: boolean;
  wellColor?: string;
  showWell?: boolean;
}

export const MinionAvatar = memo(function MinionAvatar({
  characterId,
  paletteId,
  expression = 'idle',
  size = 42,
  mono = false,
  wellColor = '#1E1E1E',
  showWell = true,
}: MinionAvatarProps) {
  const character = getMinionCharacter(characterId);
  const palette = getMinionPalette(paletteId, character.defaultPalette, mono);
  const { shape } = character;

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${SPRITE_GRID_SIZE} ${SPRITE_GRID_SIZE}`}>
      {showWell ? <Circle cx={12.5} cy={12.5} r={12.1} fill={wellColor} /> : null}
      <Path d={shape.outline} fill={palette.outline} />
      <Path d={shape.body} fill={palette.body} />
      <Path d={shape.hi} fill={palette.highlight} />
      <Path d={shape.lo} fill={palette.shade} />
      {expression === 'sleeping' ? (
        <Path d={EXPRESSION_FACE_PATHS.sleeping} fill={palette.eye} />
      ) : expression === 'thinking' ? (
        <>
          <Path d={EXPRESSION_FACE_PATHS.thinkingEyes} fill={palette.eye} />
          <Path d={EXPRESSION_FACE_PATHS.thinkingMouth} fill={palette.eye} />
        </>
      ) : expression === 'working' ? (
        <>
          <Path d={EXPRESSION_FACE_PATHS.workingBrowsAndMouth} fill={palette.eye} />
          <Path d={EXPRESSION_FACE_PATHS.workingEyes} fill={palette.eye} />
        </>
      ) : expression === 'waiting' ? (
        <>
          <Path d={EXPRESSION_FACE_PATHS.waitingInk} fill={palette.eye} />
          <Path d={EXPRESSION_FACE_PATHS.waitingGlint} fill={palette.glint} />
        </>
      ) : expression === 'success' ? (
        <Path d={EXPRESSION_FACE_PATHS.success} fill={palette.eye} />
      ) : expression === 'error' ? (
        <Path d={EXPRESSION_FACE_PATHS.error} fill={palette.eye} />
      ) : (
        <>
          <Path d={EXPRESSION_FACE_PATHS.idleEyes} fill={palette.eye} />
          <Path d={shape.idleMouth} fill={palette.eye} />
        </>
      )}
    </Svg>
  );
});
