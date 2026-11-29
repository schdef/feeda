import { create } from 'zustand';

export interface ConfirmDialogOptions {
  title: string;
  message?: string;
  mode?: 'confirm' | 'prompt';
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'danger';
  onConfirm?: (value?: string) => void | Promise<void>;
  onCancel?: () => void;
}

interface ConfirmStoreState {
  isOpen: boolean;
  requestId: number;
  options: ConfirmDialogOptions | null;
  openDialog: (options: ConfirmDialogOptions) => void;
  closeDialog: () => void;
  requestConfirm: (options: Omit<ConfirmDialogOptions, 'mode' | 'onConfirm' | 'onCancel'>) => Promise<boolean>;
  requestPrompt: (options: Omit<ConfirmDialogOptions, 'mode' | 'onConfirm' | 'onCancel'>) => Promise<string | null>;
}

export const useConfirmStore = create<ConfirmStoreState>((set, get) => ({
  isOpen: false,
  requestId: 0,
  options: null,

  openDialog: (options) => {
    set((state) => ({
      isOpen: true,
      requestId: state.requestId + 1,
      options,
    }));
  },

  closeDialog: () => {
    set({ isOpen: false, options: null });
  },

  requestConfirm: (options) => {
    return new Promise<boolean>((resolve) => {
      get().openDialog({
        ...options,
        mode: 'confirm',
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  },

  requestPrompt: (options) => {
    return new Promise<string | null>((resolve) => {
      get().openDialog({
        ...options,
        mode: 'prompt',
        onConfirm: (value) => resolve(value ?? ''),
        onCancel: () => resolve(null),
      });
    });
  },
}));
