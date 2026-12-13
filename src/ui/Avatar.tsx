import { memo, type CSSProperties } from 'react';
import {
  MINION_PALETTES,
  MinionSprite,
  getMinionCharacter,
  type MinionCharacterId,
  type MinionPaletteId,
} from '../minions';
import { cn } from './cn';

function tileStyle(light: string, dark: string): CSSProperties {
  return {
    '--tile-light': light,
    '--tile-dark': dark,
  } as CSSProperties;
}

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type AvatarStatus = 'online' | 'busy' | 'offline';

export interface AvatarProps {
  characterId: MinionCharacterId;
  paletteId?: MinionPaletteId;
  size?: AvatarSize;
  status?: AvatarStatus;
  name?: string;
  className?: string;
}

const SIZE_CONFIG: Record<
  AvatarSize,
  { container: string; sprite: number; dot: string }
> = {
  xs: { container: 'h-6 w-6 rounded-md', sprite: 18, dot: 'h-2 w-2 border' },
  sm: { container: 'h-8 w-8 rounded-md', sprite: 24, dot: 'h-2.5 w-2.5 border-2' },
  md: { container: 'h-10 w-10 rounded-lg', sprite: 30, dot: 'h-3 w-3 border-2' },
  lg: { container: 'h-12 w-12 rounded-xl', sprite: 36, dot: 'h-3 w-3 border-2' },
  xl: { container: 'h-24 w-24 rounded-xl', sprite: 76, dot: 'h-3.5 w-3.5 border-2' },
};

const STATUS_CLASSES: Record<AvatarStatus, string> = {
  online: 'bg-status-online',
  busy: 'bg-status-busy',
  offline: 'bg-status-offline',
};

export const Avatar = memo(function Avatar({
  characterId,
  paletteId,
  size = 'md',
  status,
  name,
  className,
}: AvatarProps) {
  const character = getMinionCharacter(characterId);
  const resolvedPaletteId = paletteId ?? character.defaultPalette;
  const palette = MINION_PALETTES[resolvedPaletteId];
  const cfg = SIZE_CONFIG[size];

  return (
    <span
      className={cn(
        'minion-tile relative inline-flex items-center justify-center shrink-0 select-none',
        'border border-border-subtle/80',
        cfg.container,
        className,
      )}
      style={tileStyle(palette.surface, palette.surfaceDark)}
      title={name ?? character.name}
    >
      <MinionSprite
        characterId={characterId}
        paletteId={resolvedPaletteId}
        size={cfg.sprite}
        decorative
      />
      {status ? (
        <span
          aria-label={status}
          className={cn(
            'absolute -bottom-0.5 -right-0.5 rounded-full border-sidebar',
            cfg.dot,
            STATUS_CLASSES[status],
          )}
        />
      ) : null}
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
  busy?: boolean;
  className?: string;
}

/**
 * Stacked mini avatars (1-3 minions) for group chat rows, matching the
 * 40x40 footprint of a regular Avatar so rows align cleanly.
 */
export const AvatarGroup = memo(function AvatarGroup({
  members,
  busy = false,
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
      className={cn('relative isolate inline-block h-10 w-10 shrink-0 select-none align-middle', className)}
      aria-hidden="true"
    >
      {visible.map((member, index) => {
        const character = getMinionCharacter(member.characterId);
        const paletteId = member.paletteId ?? character.defaultPalette;
        const palette = MINION_PALETTES[paletteId];
        return (
          <span
            key={`${member.characterId}-${index}`}
            className={cn(
              'minion-tile absolute inline-flex h-6 w-6 items-center justify-center rounded-md',
              'border border-border-subtle ring-1 ring-surface shadow-xs',
              positions[index],
            )}
            style={tileStyle(palette.surface, palette.surfaceDark)}
          >
            <MinionSprite
              characterId={member.characterId}
              paletteId={paletteId}
              size={16}
              decorative
            />
          </span>
        );
      })}
      {busy ? (
        <span
          aria-label="busy"
          className="absolute -bottom-0.5 -right-0.5 z-40 h-3 w-3 rounded-full border-2 border-sidebar bg-status-busy"
        />
      ) : null}
    </span>
  );
});
