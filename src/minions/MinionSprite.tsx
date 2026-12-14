import { memo, type CSSProperties } from 'react';
import {
  EXPRESSION_FACE_PATHS,
  getBotExpressionLabel,
  type BotExpression,
} from './expressions';
import { getMinionPalette, type MinionPaletteId } from './palettes';
import {
  getMinionCharacter,
  SPRITE_GRID_SIZE,
  type MinionCharacterId,
} from './sprites';

export interface MinionSpriteProps {
  characterId: MinionCharacterId;
  paletteId?: MinionPaletteId;
  expression?: BotExpression;
  /** Disables expression motion even for thinking/working (e.g. tiny stacks, pickers, history). */
  staticFace?: boolean;
  /** Draws the shared quiet circular well inside the SVG (default true). */
  showWell?: boolean;
  size?: number;
  className?: string;
  title?: string;
  decorative?: boolean;
}

function FaceFeatures({
  expression,
  idleMouth,
  animated,
}: {
  expression: BotExpression;
  idleMouth: string;
  animated: boolean;
}) {
  switch (expression) {
    case 'sleeping':
      return <path d={EXPRESSION_FACE_PATHS.sleeping} fill="var(--bot-ink)" />;
    case 'thinking':
      return (
        <>
          <g className={animated ? 'bot-anim-think' : undefined}>
            <path d={EXPRESSION_FACE_PATHS.thinkingEyes} fill="var(--bot-ink)" />
          </g>
          <path d={EXPRESSION_FACE_PATHS.thinkingMouth} fill="var(--bot-ink)" />
        </>
      );
    case 'working':
      return (
        <>
          <path d={EXPRESSION_FACE_PATHS.workingBrowsAndMouth} fill="var(--bot-ink)" />
          <g className={animated ? 'bot-anim-work bot-work-eyes' : undefined}>
            <path d={EXPRESSION_FACE_PATHS.workingEyes} fill="var(--bot-ink)" />
          </g>
        </>
      );
    case 'waiting':
      return (
        <>
          <path d={EXPRESSION_FACE_PATHS.waitingInk} fill="var(--bot-ink)" />
          <path d={EXPRESSION_FACE_PATHS.waitingGlint} fill="var(--bot-glint)" />
        </>
      );
    case 'success':
      return <path d={EXPRESSION_FACE_PATHS.success} fill="var(--bot-ink)" />;
    case 'error':
      return <path d={EXPRESSION_FACE_PATHS.error} fill="var(--bot-ink)" />;
    case 'idle':
    default:
      return (
        <>
          <path d={EXPRESSION_FACE_PATHS.idleEyes} fill="var(--bot-ink)" />
          <path d={idleMouth} fill="var(--bot-ink)" />
        </>
      );
  }
}

export const MinionSprite = memo(function MinionSprite({
  characterId,
  paletteId,
  expression = 'idle',
  staticFace = false,
  showWell = true,
  size = 36,
  className,
  title,
  decorative = true,
}: MinionSpriteProps) {
  const character = getMinionCharacter(characterId);
  const palette = getMinionPalette(paletteId, character.defaultPalette);
  const { shape } = character;
  const animated = !staticFace && (expression === 'working' || expression === 'thinking');

  const cssVars = {
    '--bot-outline': palette.outline,
    '--bot-fill': palette.body,
    '--bot-hi': palette.highlight,
    '--bot-lo': palette.shade,
    '--bot-ink': palette.eye,
    '--bot-glint': palette.glint,
  } as CSSProperties;

  const accessibleName = decorative
    ? undefined
    : `${title ?? character.name}, ${getBotExpressionLabel(expression)}`;

  const bodyAndFace = (
    <>
      <path d={shape.outline} fill="var(--bot-outline)" />
      <path d={shape.body} fill="var(--bot-fill)" />
      <path d={shape.hi} fill="var(--bot-hi)" />
      <path d={shape.lo} fill="var(--bot-lo)" />
      <FaceFeatures
        expression={expression}
        idleMouth={shape.idleMouth}
        animated={animated}
      />
    </>
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${SPRITE_GRID_SIZE} ${SPRITE_GRID_SIZE}`}
      className={className ? `bot-avatar ${className}` : 'bot-avatar'}
      data-bot={character.id}
      data-palette={palette.id}
      data-expression={expression}
      data-static={staticFace ? 'true' : 'false'}
      style={cssVars}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={accessibleName}
      focusable="false"
    >
      {showWell ? <circle cx="12.5" cy="12.5" r="12.1" fill="var(--bot-well)" /> : null}
      {expression === 'working' && animated ? (
        <g className="bot-anim-work">{bodyAndFace}</g>
      ) : (
        bodyAndFace
      )}
    </svg>
  );
});
