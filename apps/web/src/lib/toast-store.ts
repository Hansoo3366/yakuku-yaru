'use client';

import { create } from 'zustand';

export type ToastTone = 'info' | 'error';

type ToastState = {
  id: number;
  message: string | null;
  tone: ToastTone;
  show: (message: string, tone?: ToastTone) => void;
  hide: () => void;
};

/** 화면 아래 가운데에 잠깐 떴다 사라지는 알림 한 줄 */
export const useToastStore = create<ToastState>((set) => ({
  id: 0,
  message: null,
  tone: 'info',
  show: (message, tone = 'info') =>
    set((state) => ({ id: state.id + 1, message, tone })),
  hide: () => set({ message: null }),
}));

export function showToast(message: string, tone: ToastTone = 'info') {
  useToastStore.getState().show(message, tone);
}
