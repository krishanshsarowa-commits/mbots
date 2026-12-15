import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'action' | 'secondary' | 'ghost' | 'danger' | 'dangerGhost';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-fg border border-accent shadow-xs hover:bg-accent-hover',
  action:
    'bg-[var(--action-red)] text-[var(--action-red-fg)] border border-[var(--action-red)] shadow-xs hover:bg-[var(--action-red-hover)] hover:border-[var(--action-red-hover)] active:bg-[var(--action-red-active)]',
  secondary:
    'bg-surface text-fg-primary border border-border-strong shadow-xs hover:bg-hover hover:border-fg-primary',
  ghost:
    'bg-transparent text-fg-secondary border border-transparent hover:bg-hover hover:border-border-subtle hover:text-fg-primary',
  danger:
    'bg-danger text-white border border-danger shadow-xs hover:bg-danger-hover',
  dangerGhost:
    'bg-surface text-danger-ink border border-danger-border hover:bg-danger-subtle hover:border-danger',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-full gap-1.5',
  md: 'h-9 px-4 text-sm rounded-full gap-2',
  lg: 'h-10 px-5 text-sm rounded-full gap-2',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', className, type = 'button', disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      className={cn(
        'inline-flex items-center justify-center font-semibold select-none whitespace-nowrap',
        'transition-colors duration-fast ease-out',
        'disabled:opacity-50 disabled:pointer-events-none',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    />
  );
});
