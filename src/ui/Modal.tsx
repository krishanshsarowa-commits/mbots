import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';
import { cn } from './cn';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  headerExtra?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: ModalSize;
  className?: string;
  bodyClassName?: string;
}

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const openModalStack: string[] = [];

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  headerExtra,
  children,
  footer,
  size = 'md',
  className,
  bodyClassName,
}: ModalProps) {
  const modalId = useId();
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    openModalStack.push(modalId);
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Move focus inside the dialog if nothing inside it already has focus
    const frameId = requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog || openModalStack.at(-1) !== modalId) return;
      if (!dialog.contains(document.activeElement)) {
        const focusables = getFocusableElements(dialog);
        const firstNonClose = focusables.find(
          (el) => el.getAttribute('data-modal-close') !== 'true',
        );
        (firstNonClose ?? focusables[0] ?? dialog).focus();
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      // Only handle keyboard events for the topmost open modal
      if (openModalStack[openModalStack.length - 1] !== modalId) return;

      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key === 'Tab') {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          event.preventDefault();
          dialog.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || !dialog.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialog.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('keydown', handleKeyDown);
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx !== -1) openModalStack.splice(idx, 1);
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [open, modalId]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          'w-full max-h-[calc(100vh-1.5rem)] sm:max-h-[calc(100vh-2rem)] flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-lg',
          'transition-all duration-normal ease-out focus:outline-none',
          SIZE_CLASSES[size],
          className,
        )}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-border-subtle shrink-0">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-semibold text-fg-primary">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-xs text-fg-muted">
                {description}
              </p>
            ) : null}
            {headerExtra ? <div className="mt-3">{headerExtra}</div> : null}
          </div>
          <IconButton
            data-modal-close="true"
            aria-label="Close modal"
            size="sm"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        <div
          className={cn(
            'flex-1 min-h-0 overflow-y-auto mbots-scroll px-5 py-4 text-sm text-fg-secondary',
            bodyClassName,
          )}
        >
          {children}
        </div>
        {footer ? (
          <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-border-subtle bg-surface shrink-0">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
