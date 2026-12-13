import { create } from 'zustand';

interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface ToastState {
  toasts: Toast[];
  show: (kind: Toast['kind'], text: string) => void;
}

let seq = 0;
export const useToast = create<ToastState>((set) => ({
  toasts: [],
  show: (kind, text) => {
    const id = ++seq;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 4000);
  },
}));

export const toast = {
  success: (t: string) => useToast.getState().show('success', t),
  error: (t: string) => useToast.getState().show('error', t),
  info: (t: string) => useToast.getState().show('info', t),
};
