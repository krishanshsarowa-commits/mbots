import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  leadingIcon?: ReactNode;
  trailingSlot?: ReactNode;
  wrapperClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { leadingIcon, trailingSlot, wrapperClassName, className, ...props },
  ref,
) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 h-8 px-3 rounded-sm border border-border-strong bg-surface',
        'transition-colors duration-fast ease-out',
        'focus-within:border-border-focus',
        wrapperClassName,
      )}
    >
      {leadingIcon ? (
        <span className="text-fg-muted shrink-0 flex items-center" aria-hidden="true">
          {leadingIcon}
        </span>
      ) : null}
      <input
        ref={ref}
        className={cn(
          'w-full min-w-0 bg-transparent text-sm text-fg-primary placeholder:text-fg-muted',
          'focus:outline-none',
          className,
        )}
        {...props}
      />
      {trailingSlot ? (
        <span className="shrink-0 flex items-center">{trailingSlot}</span>
      ) : null}
    </div>
  );
});
