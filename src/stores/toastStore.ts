import { create } from 'zustand';

export interface ToastItem {
  id: number;
  message: string;
  success?: boolean;
}

interface ToastState {
  toasts: ToastItem[];
  showToast: (message: string, durationMs?: number, success?: boolean) => number;
  dismissToast: (id: number) => void;
}

let nextToastId = 1;
const dismissTimers = new Map<number, ReturnType<typeof setTimeout>>();

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  showToast: (message, durationMs = 2800, success = false) => {
    const id = nextToastId;
    nextToastId += 1;

    set((state) => ({
      toasts: [...state.toasts.slice(-2), { id, message, success }],
    }));

    if (durationMs > 0) {
      const timer = setTimeout(() => {
        get().dismissToast(id);
      }, durationMs);
      dismissTimers.set(id, timer);
    }

    return id;
  },
  dismissToast: (id) => {
    const timer = dismissTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      dismissTimers.delete(id);
    }
    set((state) => ({
      toasts: state.toasts.filter((toast) => toast.id !== id),
    }));
  },
}));
