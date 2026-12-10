import { create } from 'zustand';
import { getSetting, setSetting } from '../lib/tauri';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const THEME_SETTING_KEY = 'theme';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveTheme(
  preference: ThemePreference,
  systemTheme: ResolvedTheme = getSystemTheme(),
): ResolvedTheme {
  return preference === 'system' ? systemTheme : preference;
}

export function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (resolved === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export interface ThemeStorage {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
}

const defaultStorage: ThemeStorage = {
  get: getSetting,
  set: setSetting,
};

export interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  hydrated: boolean;
  setTheme: (preference: ThemePreference, storage?: ThemeStorage) => Promise<void>;
  hydrateTheme: (storage?: ThemeStorage) => Promise<void>;
  syncSystemTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: 'light',
  resolved: 'light',
  hydrated: false,

  setTheme: async (preference, storage = defaultStorage) => {
    const resolved = resolveTheme(preference);
    applyThemeToDocument(resolved);
    set({ preference, resolved });
    try {
      await storage.set(THEME_SETTING_KEY, preference);
    } catch (err) {
      console.error('Failed to persist theme setting:', err);
    }
  },

  hydrateTheme: async (storage = defaultStorage) => {
    let preference: ThemePreference = 'light';
    try {
      const saved = await storage.get(THEME_SETTING_KEY);
      if (isThemePreference(saved)) {
        preference = saved;
      }
    } catch (err) {
      console.error('Failed to load theme setting:', err);
    }
    const resolved = resolveTheme(preference);
    applyThemeToDocument(resolved);
    set({ preference, resolved, hydrated: true });
  },

  syncSystemTheme: () => {
    const { preference } = get();
    if (preference !== 'system') return;
    const resolved = resolveTheme('system');
    applyThemeToDocument(resolved);
    set({ resolved });
  },
}));
