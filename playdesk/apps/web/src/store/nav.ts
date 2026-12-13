import { create } from 'zustand';

export type Screen =
  | 'devices'
  | 'cafe'
  | 'report'
  | 'shift'
  | 'settings'
  | 'subscription'
  | 'inventory'
  | 'reservations'
  | 'expenses'
  | 'audit'
  | 'customers'
  | 'owner';

export const useNav = create<{ screen: Screen; go: (s: Screen) => void }>((set) => ({
  screen: 'devices',
  go: (screen) => set({ screen }),
}));
