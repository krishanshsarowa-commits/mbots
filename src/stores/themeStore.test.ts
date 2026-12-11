import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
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
    useThemeStore.setState({
      preference: 'light',
      resolved: 'light',
      hydrated: false,
    });
  });

  it('defaults to light when no setting is persisted', async () => {
    const storage = createMemoryStorage();
    await useThemeStore.getState().hydrateTheme(storage);

    expect(useThemeStore.getState().preference).toBe('light');
    expect(useThemeStore.getState().resolved).toBe('light');
    expect(useThemeStore.getState().hydrated).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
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

  it('hydrates a previously saved dark theme and ignores invalid values', async () => {
    const darkStorage = createMemoryStorage({ theme: 'dark' });
    await useThemeStore.getState().hydrateTheme(darkStorage);
    expect(useThemeStore.getState().preference).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    const invalidStorage = createMemoryStorage({ theme: 'neon-pink' });
    await useThemeStore.getState().hydrateTheme(invalidStorage);
    expect(useThemeStore.getState().preference).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('resolves system preference from the provided system theme', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
  });
});
