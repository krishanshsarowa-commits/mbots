import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveReducedMotion,
  resolveTheme,
  useThemeStore,
  type ThemeStorage,
} from './themeStore';

function createMemoryStorage(initial: Record<string, string> = {}): ThemeStorage & {
  data: Record<string, string>;
} {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    get: vi.fn(async (key: string) => data[key] ?? null),
    set: vi.fn(async (key: string, value: string) => {
      data[key] = value;
    }),
  };
}

describe('themeStore', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.avatarPalette;
    delete document.documentElement.dataset.reducedMotion;
    useThemeStore.setState({
      preference: 'light',
      resolved: 'light',
      avatarPalette: 'color',
      motionPreference: 'standard',
      systemReducedMotion: false,
      reducedMotion: false,
      hydrated: false,
    });
  });

  it('defaults to light, colour faces, and standard motion when no setting is persisted', async () => {
    const storage = createMemoryStorage();
    await useThemeStore.getState().hydrateTheme(storage);

    expect(useThemeStore.getState().preference).toBe('light');
    expect(useThemeStore.getState().resolved).toBe('light');
    expect(useThemeStore.getState().avatarPalette).toBe('color');
    expect(useThemeStore.getState().motionPreference).toBe('standard');
    expect(useThemeStore.getState().reducedMotion).toBe(false);
    expect(useThemeStore.getState().hydrated).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.dataset.avatarPalette).toBe('color');
    expect(document.documentElement.dataset.reducedMotion).toBe('false');
  });

  it('persists theme changes and toggles the document dark class', async () => {
    const storage = createMemoryStorage();

    await useThemeStore.getState().setTheme('dark', storage);
    expect(useThemeStore.getState().preference).toBe('dark');
    expect(useThemeStore.getState().resolved).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(storage.data.theme).toBe('dark');

    await useThemeStore.getState().setTheme('light', storage);
    expect(useThemeStore.getState().preference).toBe('light');
    expect(useThemeStore.getState().resolved).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(storage.data.theme).toBe('light');
  });

  it('persists Bot faces Colour/Mono and static motion independently of theme', async () => {
    const storage = createMemoryStorage();

    await useThemeStore.getState().setTheme('dark', storage);
    await useThemeStore.getState().setAvatarPalette('mono', storage);
    await useThemeStore.getState().setMotionPreference('static', storage);

    expect(storage.data.theme).toBe('dark');
    expect(storage.data.avatar_palette).toBe('mono');
    expect(storage.data.motion_preference).toBe('static');
    expect(document.documentElement.dataset.avatarPalette).toBe('mono');
    expect(document.documentElement.dataset.reducedMotion).toBe('true');

    // Switching theme back to light keeps Mono and Static intact
    await useThemeStore.getState().setTheme('light', storage);
    expect(useThemeStore.getState().avatarPalette).toBe('mono');
    expect(useThemeStore.getState().motionPreference).toBe('static');

    // Re-hydrating from storage restores all three preferences
    useThemeStore.setState({
      preference: 'light',
      resolved: 'light',
      avatarPalette: 'color',
      motionPreference: 'standard',
      reducedMotion: false,
      hydrated: false,
    });
    await useThemeStore.getState().hydrateTheme(storage);
    expect(useThemeStore.getState().avatarPalette).toBe('mono');
    expect(useThemeStore.getState().motionPreference).toBe('static');
    expect(useThemeStore.getState().reducedMotion).toBe(true);
  });

  it('hydrates saved values and ignores invalid values safely', async () => {
    const darkStorage = createMemoryStorage({
      theme: 'dark',
      avatar_palette: 'mono',
      motion_preference: 'static',
    });
    await useThemeStore.getState().hydrateTheme(darkStorage);
    expect(useThemeStore.getState().preference).toBe('dark');
    expect(useThemeStore.getState().avatarPalette).toBe('mono');
    expect(useThemeStore.getState().motionPreference).toBe('static');

    const invalidStorage = createMemoryStorage({
      theme: 'neon-pink',
      avatar_palette: 'sepia',
      motion_preference: 'turbo',
    });
    await useThemeStore.getState().hydrateTheme(invalidStorage);
    expect(useThemeStore.getState().preference).toBe('light');
    expect(useThemeStore.getState().avatarPalette).toBe('color');
    expect(useThemeStore.getState().motionPreference).toBe('standard');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.dataset.avatarPalette).toBe('color');
    expect(document.documentElement.dataset.reducedMotion).toBe('false');
  });

  it('resolves system theme and respects OS reduced motion preference', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');

    expect(resolveReducedMotion('standard', false)).toBe(false);
    expect(resolveReducedMotion('standard', true)).toBe(true);
    expect(resolveReducedMotion('static', false)).toBe(true);
    expect(resolveReducedMotion('static', true)).toBe(true);

    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    try {
      useThemeStore.getState().syncSystemMotion();
      expect(useThemeStore.getState().systemReducedMotion).toBe(true);
      expect(useThemeStore.getState().reducedMotion).toBe(true);
      expect(document.documentElement.dataset.reducedMotion).toBe('true');
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
