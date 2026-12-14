import { memo } from 'react';
import {
  MinionSprite,
  getBotExpressionLabel,
  getMinionCharacter,
  type BotExpression,
  type MinionCharacterId,
  type MinionPaletteId,
} from '../minions';
import { cn } from './cn';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface AvatarProps {
  characterId: MinionCharacterId;
  paletteId?: MinionPaletteId;
  expression?: BotExpression;
  /** Disables motion on this face even for thinking/working (e.g. pickers, history). */
  staticFace?: boolean;
  size?: AvatarSize | number;
  name?: string;
  /** When true (default), hides the SVG from assistive tech so paired visible labels aren't announced twice. */
  decorative?: boolean;
  className?: string;
}

const SIZE_PIXELS: Record<AvatarSize, number> = {
  xs: 24,
  sm: 28,
  md: 34,
  lg: 42,
  xl: 80,
};

function resolveAvatarPixels(size: AvatarSize | number): number {
  return typeof size === 'number' ? size : SIZE_PIXELS[size];
}

export const Avatar = memo(function Avatar({
  characterId,
  paletteId,
  expression = 'idle',
  staticFace = false,
  size = 'md',
  name,
  decorative = true,
  className,
}: AvatarProps) {
  const character = getMinionCharacter(characterId);
  const resolvedPaletteId = paletteId ?? character.defaultPalette;
  const px = resolveAvatarPixels(size);

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center rounded-full',
        className,
      )}
      style={{ width: px, height: px }}
    >
      <MinionSprite
        characterId={characterId}
        paletteId={resolvedPaletteId}
        expression={expression}
        staticFace={staticFace}
        size={px}
        title={name ?? character.name}
        decorative={decorative}
      />
    </span>
  );
});

export interface BotStatusBadgeProps {
  expression: BotExpression;
  /** Optional override label (e.g. 'Setup needed' when provider is unavailable). */
  label?: string;
  /** Optional subtle secondary text appended when idle/resting (e.g. role name). */
  secondary?: string;
  className?: string;
}

export const BotStatusBadge = memo(function BotStatusBadge({
  expression,
  label,
  secondary,
  className,
}: BotStatusBadgeProps) {
  const text = label ?? getBotExpressionLabel(expression);
  const isAttention = expression === 'waiting' || expression === 'error';
  const isActive = expression === 'working' || expression === 'thinking' || expression === 'success';

  return (
    <span
      data-bot-status={expression}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 min-w-0 text-xs leading-tight',
        isAttention
          ? 'font-semibold text-danger-ink'
          : isActive
            ? 'font-medium text-fg-primary'
            : 'text-fg-muted',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          isAttention
            ? 'bg-danger'
            : isActive
              ? 'bg-fg-primary'
              : 'bg-fg-muted/70',
        )}
      />
      <span className={isAttention ? 'whitespace-normal' : 'truncate'}>
        {text}
        {secondary ? <span className="font-normal text-fg-muted"> · {secondary}</span> : null}
      </span>
    </span>
  );
});

export interface AvatarGroupMember {
  characterId: MinionCharacterId;
  paletteId?: MinionPaletteId;
  name?: string;
}

export interface AvatarGroupProps {
  members: readonly AvatarGroupMember[];
  className?: string;
}

/**
 * Stacked static mini faces (1–3 bots) for channel rows and headers.
 * Always keeps tiny stacked faces neutral and still.
 */
export const AvatarGroup = memo(function AvatarGroup({
  members,
  className,
}: AvatarGroupProps) {
  const visible = members.slice(0, 3);
  const positions =
    visible.length === 1
      ? ['top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10']
      : visible.length === 2
        ? ['top-0 left-0 z-10', 'bottom-0 right-0 z-20']
        : ['top-0 left-1/2 -translate-x-1/2 z-30', 'bottom-0 left-0 z-20', 'bottom-0 right-0 z-10'];

  return (
    <span
      className={cn('relative isolate inline-block h-9 w-9 shrink-0 select-none align-middle', className)}
      aria-hidden="true"
    >
      {visible.map((member, index) => {
        const character = getMinionCharacter(member.characterId);
        const paletteId = member.paletteId ?? character.defaultPalette;
        return (
          <span
            key={`${member.characterId}-${index}`}
            className={cn(
              'absolute inline-flex h-[22px] w-[22px] items-center justify-center rounded-full ring-1 ring-surface',
              positions[index],
            )}
          >
            <MinionSprite
              characterId={member.characterId}
              paletteId={paletteId}
              expression="idle"
              staticFace
              size={22}
              decorative
            />
          </span>
        );
      })}
    </span>
  );
});
