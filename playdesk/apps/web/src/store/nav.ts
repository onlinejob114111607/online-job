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

export type SettingsTab = 'general' | 'devices' | 'menu' | 'staff' | 'smart' | 'branches';

interface NavState {
  screen: Screen;
  /** تبويب الإعدادات المطلوب فتحه (للانتقال المباشر من شاشة أخرى). */
  settingsTab: SettingsTab | null;
  go: (s: Screen, settingsTab?: SettingsTab) => void;
}

export const useNav = create<NavState>((set) => ({
  screen: 'devices',
  settingsTab: null,
  go: (screen, settingsTab) => set({ screen, settingsTab: settingsTab ?? null }),
}));
