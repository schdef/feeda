import { create } from 'zustand';
import type { ToastMessage } from '../types';

interface ToastStoreState {
  toasts: ToastMessage[];
  addToast: (toast: Omit<ToastMessage, 'id'> & { id?: string }) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export const useToastStore = create<ToastStoreState>((set, get) => ({
  toasts: [],
  addToast: (toast) => {
    const id = toast.id ?? `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const durationMs = toast.durationMs ?? (toast.onAction ? 6000 : 4000);

    set((state) => ({
      toasts: [...state.toasts.filter((t) => t.id !== id), { ...toast, id, durationMs }].slice(-5),
    }));

    const existingTimer = timers.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    if (durationMs > 0 && typeof window !== 'undefined') {
      const timer = setTimeout(() => {
        timers.delete(id);
        get().dismissToast(id);
      }, durationMs);
      timers.set(id, timer);
    }

    return id;
  },
  dismissToast: (id) => {
    const timer = timers.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.delete(id);
    }
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },
  clearToasts: () => {
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
    set({ toasts: [] });
  },
}));
