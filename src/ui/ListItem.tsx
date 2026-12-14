import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

export interface ListItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  leading?: ReactNode;
  title: string;
  badge?: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  selected?: boolean;
}

export const ListItem = forwardRef<HTMLButtonElement, ListItemProps>(function ListItem(
  { leading, title, badge, subtitle, trailing, selected = false, className, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={selected}
      className={cn(
        'group w-full flex items-center gap-1.5 min-[900px]:gap-2.5 px-1 min-[900px]:px-2 py-1.5 min-[900px]:py-2 rounded-md border text-left',
        'transition-colors duration-fast ease-out',
        'contain-[layout_style]',
        selected
          ? 'bg-surface border-border-strong text-fg-primary shadow-xs'
          : 'bg-transparent border-transparent text-fg-primary hover:bg-hover',
        className,
      )}
      {...props}
    >
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1 min-[900px]:gap-1.5 min-w-0">
            <span data-row-title title={title} className="truncate text-sm font-semibold text-fg-primary">
              {title}
            </span>
            {badge}
          </span>
          {trailing ? (
            <span className="shrink-0 text-2xs text-fg-muted">{trailing}</span>
          ) : null}
        </span>
        {subtitle ? (
          <span className="mt-0.5 block truncate text-xs text-fg-muted">
            {subtitle}
          </span>
        ) : null}
      </span>
    </button>
  );
});
