import { memo } from 'react';
import { cn } from './cn';
import { ROLE_TONE_OPTIONS, type RoleTone } from './roleTones';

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
  const swatch = tone !== 'neutral' && ROLE_TONE_OPTIONS.find((option) => option.id === tone);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 min-w-0 px-2 py-0.5 rounded-full border border-border-subtle bg-subtle text-fg-secondary',
        'text-2xs font-medium tracking-tight leading-none',
        className,
      )}
    >
      {swatch && <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', swatch.swatchClass)} />}
      <span className="truncate" title={label}>{label}</span>
    </span>
  );
});
