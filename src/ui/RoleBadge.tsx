import { memo } from 'react';
import { cn } from './cn';

export type RoleTone = 'neutral' | 'accent' | 'emerald' | 'amber' | 'rose';

export interface RoleBadgeProps {
  label: string;
  tone?: RoleTone;
  className?: string;
}

const TONE_CLASSES: Record<RoleTone, string> = {
  neutral: 'bg-subtle text-fg-secondary border-border-subtle',
  accent: 'bg-accent-subtle text-accent border-accent/20',
  emerald:
    'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  amber: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20',
  rose: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20',
};

export const RoleBadge = memo(function RoleBadge({
  label,
  tone = 'neutral',
  className,
}: RoleBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center shrink-0 px-1.5 py-0.5 rounded-sm border',
        'text-2xs font-medium tracking-tight leading-none',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {label}
    </span>
  );
});
