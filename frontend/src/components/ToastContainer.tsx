import { useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import clsx from 'clsx';
import { useToastStore } from '../stores/toastStore';
import type { ToastMessage } from '../types';

interface ToastContainerProps {
  toasts?: ToastMessage[];
  onDismiss?: (id: string) => void;
}

export function ToastContainer({ toasts: propToasts, onDismiss: propOnDismiss }: ToastContainerProps) {
  const storeToasts = useToastStore((s) => s.toasts);
  const storeDismiss = useToastStore((s) => s.dismissToast);
  const [busyId, setBusyId] = useState<string | null>(null);

  const toasts = propToasts ?? storeToasts;
  const dismiss = propOnDismiss ?? storeDismiss;

  if (toasts.length === 0) return null;

  const handleAction = async (toast: ToastMessage) => {
    if (!toast.onAction || busyId === toast.id) return;
    setBusyId(toast.id);
    try {
      await toast.onAction();
    } finally {
      setBusyId(null);
      dismiss(toast.id);
    }
  };

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="fixed bottom-20 md:bottom-6 right-4 z-50 flex flex-col gap-2 w-[calc(100vw-2rem)] sm:w-96 max-w-sm pointer-events-none"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.type === 'success'
            ? CheckCircle2
            : toast.type === 'error'
              ? AlertCircle
              : Info;

        return (
          <div
            key={toast.id}
            role="status"
            className={clsx(
              'pointer-events-auto flex items-center justify-between gap-3 px-4 py-3 rounded-xl border shadow-2xl backdrop-blur-md bg-gray-900/95 text-gray-100 transition-all duration-200',
              toast.type === 'success' && 'border-emerald-500/40',
              toast.type === 'error' && 'border-red-500/40',
              toast.type === 'info' && 'border-blue-500/40'
            )}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Icon
                size={18}
                className={clsx(
                  'shrink-0',
                  toast.type === 'success' && 'text-emerald-400',
                  toast.type === 'error' && 'text-red-400',
                  toast.type === 'info' && 'text-blue-400'
                )}
              />
              <span className="text-xs sm:text-sm text-gray-200 leading-snug break-words">
                {toast.message}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  disabled={busyId === toast.id}
                  onClick={() => handleAction(toast)}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold bg-gray-800 hover:bg-gray-700 text-blue-400 hover:text-blue-300 border border-gray-700 transition-colors disabled:opacity-50"
                >
                  {toast.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label="Dismiss notification"
                className="p-1 text-gray-400 hover:text-gray-200 hover:bg-gray-800 rounded-md transition-colors"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
