import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

export type IconButtonVariant = 'ghost' | 'subtle';
export type IconButtonSize = 'sm' | 'md';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  'aria-label': string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  active?: boolean;
}

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  ghost: 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
  subtle: 'bg-surface text-fg-primary border border-border-subtle hover:bg-hover hover:border-border-strong',
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: 'h-7 w-7 rounded-full',
  md: 'h-8 w-8 rounded-full',
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      variant = 'ghost',
      size = 'md',
      active = false,
      className,
      type = 'button',
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center shrink-0 select-none',
          'transition-colors duration-fast ease-out',
          'disabled:opacity-50 disabled:pointer-events-none',
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          active && 'bg-accent text-accent-fg border-accent hover:bg-accent-hover hover:text-accent-fg',
          className,
        )}
        {...props}
      />
    );
  },
);
