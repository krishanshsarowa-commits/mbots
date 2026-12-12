import { memo } from 'react';
import { cn } from './cn';
import { isRoleTone, ROLE_TONE_CLASSES, type RoleTone } from './roleTones';

export interface RoleBadgeProps {
  label: string;
  tone?: RoleTone;
  className?: string;
}

export const RoleBadge = memo(function RoleBadge({
  label,
  tone = 'neutral',
  className,
}: RoleBadgeProps) {
  const safeTone: RoleTone = isRoleTone(tone) ? tone : 'neutral';
  return (
    <span
      className={cn(
        'inline-flex items-center shrink-0 px-1.5 py-0.5 rounded-sm border',
        'text-2xs font-medium tracking-tight leading-none',
        ROLE_TONE_CLASSES[safeTone],
        className,
      )}
    >
      {label}
    </span>
  );
});
