import { X } from 'lucide-react';
import { useToastStore } from '../stores/toastStore';
import { IconButton } from './IconButton';

export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);
  const dismissToast = useToastStore((state) => state.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto flex items-center gap-3 rounded-lg border border-border-subtle bg-surface px-3.5 py-2.5 text-sm text-fg-primary shadow-md transition-all duration-normal ease-out"
        >
          <span>{toast.message}</span>
          <IconButton
            aria-label="Dismiss notification"
            size="sm"
            onClick={() => dismissToast(toast.id)}
          >
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      ))}
    </div>
  );
}
