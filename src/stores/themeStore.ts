import { create } from 'zustand';
import { getSetting, setSetting } from '../lib/tauri';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type AvatarPaletteMode = 'color' | 'mono';
export type MotionPreference = 'standard' | 'static';

const THEME_SETTING_KEY = 'theme';
const AVATAR_PALETTE_SETTING_KEY = 'avatar_palette';
const MOTION_SETTING_KEY = 'motion_preference';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function isAvatarPaletteMode(value: unknown): value is AvatarPaletteMode {
  return value === 'color' || value === 'mono';
}

export function isMotionPreference(value: unknown): value is MotionPreference {
  return value === 'standard' || value === 'static';
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function resolveTheme(
  preference: ThemePreference,
  systemTheme: ResolvedTheme = getSystemTheme(),
): ResolvedTheme {
  return preference === 'system' ? systemTheme : preference;
}

export function resolveReducedMotion(
  motionPreference: MotionPreference,
  systemReducedMotion: boolean = getSystemReducedMotion(),
): boolean {
  return motionPreference === 'static' || systemReducedMotion;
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

export function applyAvatarPaletteToDocument(mode: AvatarPaletteMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.avatarPalette = mode;
}

export function applyReducedMotionToDocument(reduced: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.reducedMotion = reduced ? 'true' : 'false';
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
  avatarPalette: AvatarPaletteMode;
  motionPreference: MotionPreference;
  systemReducedMotion: boolean;
  reducedMotion: boolean;
  hydrated: boolean;
  setTheme: (preference: ThemePreference, storage?: ThemeStorage) => Promise<void>;
  setAvatarPalette: (mode: AvatarPaletteMode, storage?: ThemeStorage) => Promise<void>;
  setMotionPreference: (mode: MotionPreference, storage?: ThemeStorage) => Promise<void>;
  hydrateTheme: (storage?: ThemeStorage) => Promise<void>;
  syncSystemTheme: () => void;
  syncSystemMotion: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: 'light',
  resolved: 'light',
  avatarPalette: 'color',
  motionPreference: 'standard',
  systemReducedMotion: false,
  reducedMotion: false,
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

  setAvatarPalette: async (avatarPalette, storage = defaultStorage) => {
    applyAvatarPaletteToDocument(avatarPalette);
    set({ avatarPalette });
    try {
      await storage.set(AVATAR_PALETTE_SETTING_KEY, avatarPalette);
    } catch (err) {
      console.error('Failed to persist avatar palette setting:', err);
    }
  },

  setMotionPreference: async (motionPreference, storage = defaultStorage) => {
    const systemReducedMotion = getSystemReducedMotion();
    const reducedMotion = resolveReducedMotion(motionPreference, systemReducedMotion);
    applyReducedMotionToDocument(reducedMotion);
    set({ motionPreference, systemReducedMotion, reducedMotion });
    try {
      await storage.set(MOTION_SETTING_KEY, motionPreference);
    } catch (err) {
      console.error('Failed to persist motion preference setting:', err);
    }
  },

  hydrateTheme: async (storage = defaultStorage) => {
    let preference: ThemePreference = 'light';
    let avatarPalette: AvatarPaletteMode = 'color';
    let motionPreference: MotionPreference = 'standard';

    try {
      const [savedTheme, savedPalette, savedMotion] = await Promise.all([
        storage.get(THEME_SETTING_KEY),
        storage.get(AVATAR_PALETTE_SETTING_KEY),
        storage.get(MOTION_SETTING_KEY),
      ]);
      if (isThemePreference(savedTheme)) {
        preference = savedTheme;
      }
      if (isAvatarPaletteMode(savedPalette)) {
        avatarPalette = savedPalette;
      }
      if (isMotionPreference(savedMotion)) {
        motionPreference = savedMotion;
      }
    } catch (err) {
      console.error('Failed to load appearance settings:', err);
    }

    const resolved = resolveTheme(preference);
    const systemReducedMotion = getSystemReducedMotion();
    const reducedMotion = resolveReducedMotion(motionPreference, systemReducedMotion);

    applyThemeToDocument(resolved);
    applyAvatarPaletteToDocument(avatarPalette);
    applyReducedMotionToDocument(reducedMotion);

    set({
      preference,
      resolved,
      avatarPalette,
      motionPreference,
      systemReducedMotion,
      reducedMotion,
      hydrated: true,
    });
  },

  syncSystemTheme: () => {
    const { preference } = get();
    if (preference !== 'system') return;
    const resolved = resolveTheme('system');
    applyThemeToDocument(resolved);
    set({ resolved });
  },

  syncSystemMotion: () => {
    const systemReducedMotion = getSystemReducedMotion();
    const reducedMotion = resolveReducedMotion(get().motionPreference, systemReducedMotion);
    applyReducedMotionToDocument(reducedMotion);
    set({ systemReducedMotion, reducedMotion });
  },
}));
