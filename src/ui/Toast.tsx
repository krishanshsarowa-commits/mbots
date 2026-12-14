import { CheckCircle2, X } from 'lucide-react';
import { useToastStore } from '../stores/toastStore';

export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);
  const dismissToast = useToastStore((state) => state.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className={`pointer-events-none fixed right-5 z-50 flex flex-col gap-2 ${
        toasts.some((toast) => toast.success) ? 'bottom-28' : 'bottom-5'
      }`}
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-border-strong bg-accent px-4 py-2 text-xs font-medium text-accent-fg shadow-lg transition-colors duration-normal ease-out"
        >
          {toast.success && <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
          <span className="max-w-xs sm:max-w-md break-words">{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => dismissToast(toast.id)}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-80 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-fg"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
