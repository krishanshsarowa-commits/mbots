import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

export interface ListItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  leading?: ReactNode;
  title: string;
  badge?: ReactNode;
  subtitle?: string;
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
        'group w-full flex items-center gap-3 px-2.5 py-2 rounded-md text-left',
        'transition-colors duration-fast ease-out',
        'contain-[layout_style]',
        selected
          ? 'bg-active text-fg-primary'
          : 'bg-transparent text-fg-primary hover:bg-hover',
        className,
      )}
      {...props}
    >
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="truncate text-sm font-medium text-fg-primary">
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
