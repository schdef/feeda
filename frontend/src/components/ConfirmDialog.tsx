import React, { useEffect, useState } from 'react';
import { AlertTriangle, HelpCircle, Loader2, X } from 'lucide-react';
import clsx from 'clsx';
import { useConfirmStore, type ConfirmDialogOptions } from '../stores/confirmStore';

export interface ConfirmDialogProps extends Partial<ConfirmDialogOptions> {
  isOpen?: boolean;
}

interface ConfirmDialogContentProps {
  title: string;
  message?: string;
  mode: 'confirm' | 'prompt';
  initialValue: string;
  placeholder?: string;
  confirmLabel: string;
  cancelLabel: string;
  variant: 'default' | 'danger';
  onConfirm: (value?: string) => void | Promise<void>;
  onCancel: () => void;
}

function ConfirmDialogContent({
  title,
  message,
  mode,
  initialValue,
  placeholder,
  confirmLabel,
  cancelLabel,
  variant,
  onConfirm,
  onCancel,
}: ConfirmDialogContentProps) {
  const [inputValue, setInputValue] = useState(initialValue);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSubmitting, onCancel]);

  const handleConfirm = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onConfirm(mode === 'prompt' ? inputValue : undefined);
    } finally {
      setIsSubmitting(false);
    }
  };

  const Icon = variant === 'danger' ? AlertTriangle : HelpCircle;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={() => {
        if (!isSubmitting) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-gray-900 border border-gray-800 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={clsx(
                'p-1.5 rounded-lg border shrink-0',
                variant === 'danger'
                  ? 'bg-red-500/10 text-red-400 border-red-500/25'
                  : 'bg-blue-500/10 text-blue-400 border-blue-500/25'
              )}
            >
              <Icon size={17} />
            </div>
            <h2
              id="confirm-dialog-title"
              className="font-semibold text-gray-100 text-base truncate"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            aria-label="Close dialog"
            className="p-1 text-gray-400 hover:text-gray-200 rounded-lg hover:bg-gray-800 transition-colors disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleConfirm} className="p-5 space-y-4">
          {message && (
            <p className="text-sm text-gray-300 leading-relaxed whitespace-pre-line">
              {message}
            </p>
          )}

          {mode === 'prompt' && (
            <input
              type="text"
              autoFocus
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={placeholder}
              disabled={isSubmitting}
              className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3.5 py-2 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500 transition-colors"
            />
          )}

          <div className="pt-1 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onCancel}
              className="px-4 py-2 rounded-lg text-xs font-medium text-gray-300 hover:text-gray-100 bg-gray-800/60 hover:bg-gray-800 border border-gray-700/60 transition-colors disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="submit"
              autoFocus={mode === 'confirm'}
              disabled={isSubmitting}
              className={clsx(
                'flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-gray-100 transition-colors disabled:opacity-50',
                variant === 'danger'
                  ? 'bg-red-600 hover:bg-red-500'
                  : 'bg-blue-600 hover:bg-blue-500'
              )}
            >
              {isSubmitting && <Loader2 size={13} className="animate-spin" />}
              <span>{confirmLabel}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const { isOpen: storeOpen, requestId, options: storeOptions, closeDialog } = useConfirmStore();

  const isControlled = props.isOpen !== undefined;
  const open = isControlled ? Boolean(props.isOpen) : storeOpen;

  if (!open) return null;

  const resolved: ConfirmDialogOptions = isControlled
    ? {
        title: props.title ?? 'Confirm',
        message: props.message,
        mode: props.mode ?? 'confirm',
        initialValue: props.initialValue ?? '',
        placeholder: props.placeholder,
        confirmLabel: props.confirmLabel,
        cancelLabel: props.cancelLabel,
        variant: props.variant ?? 'default',
        onConfirm: props.onConfirm,
        onCancel: props.onCancel,
      }
    : (storeOptions ?? { title: 'Confirm' });

  const handleCancel = () => {
    resolved.onCancel?.();
    if (!isControlled) closeDialog();
  };

  const handleConfirm = async (value?: string) => {
    await resolved.onConfirm?.(value);
    if (!isControlled) closeDialog();
  };

  return (
    <ConfirmDialogContent
      key={isControlled ? `${resolved.title}-${resolved.initialValue ?? ''}` : requestId}
      title={resolved.title}
      message={resolved.message}
      mode={resolved.mode ?? 'confirm'}
      initialValue={resolved.initialValue ?? ''}
      placeholder={resolved.placeholder}
      confirmLabel={resolved.confirmLabel ?? (resolved.variant === 'danger' ? 'Delete' : 'Confirm')}
      cancelLabel={resolved.cancelLabel ?? 'Cancel'}
      variant={resolved.variant ?? 'default'}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  );
}
