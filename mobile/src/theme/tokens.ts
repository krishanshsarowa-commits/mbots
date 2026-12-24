/**
 * Nothing OS Mobile Design Tokens — Graphite Dark & Ceramic Light.
 * Mirrors desktop `src/styles/tokens.css` 1-to-1 so M Bots Mobile feels unmistakably native
 * to the same product family (monochrome + selective Nothing Red emphasis).
 */

export type ThemePreference = 'system' | 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';
export type AvatarStyleMode = 'colour' | 'mono';

export interface NothingPalette {
  mode: ResolvedTheme;
  canvas: string;
  surface: string;
  surface2: string;
  subtle: string;
  active: string;
  borderSubtle: string;
  borderStrong: string;
  borderFocus: string;
  fgPrimary: string;
  fgSecondary: string;
  fgMuted: string;
  accent: string;
  accentFg: string;
  danger: string;
  dangerInk: string;
  dangerSubtle: string;
  dangerBorder: string;
  botWell: string;
  statusOnline: string;
  statusBusy: string;
  statusOffline: string;
  tabBarBg: string;
}

export const NOTHING_DARK: NothingPalette = {
  mode: 'dark',
  canvas: '#090909',
  surface: '#161616',
  surface2: '#111111',
  subtle: '#212121',
  active: '#262624',
  borderSubtle: 'rgba(255, 255, 255, 0.11)',
  borderStrong: 'rgba(255, 255, 255, 0.25)',
  borderFocus: '#F4F4F0',
  fgPrimary: '#F4F4F0',
  fgSecondary: '#B4B4AE',
  fgMuted: '#9F9F99',
  accent: '#F4F4F0',
  accentFg: '#111111',
  danger: '#D71921',
  dangerInk: '#FF6167',
  dangerSubtle: 'rgba(215, 25, 33, 0.17)',
  dangerBorder: 'rgba(255, 97, 103, 0.42)',
  botWell: '#1E1E1E',
  statusOnline: '#F4F4F0',
  statusBusy: '#E0242C',
  statusOffline: '#6E6E6A',
  tabBarBg: '#0F0F0F',
};

export const NOTHING_LIGHT: NothingPalette = {
  mode: 'light',
  canvas: '#F4F3EF',
  surface: '#FFFFFF',
  surface2: '#F8F7F3',
  subtle: '#E7E6E0',
  active: '#E4E3DC',
  borderSubtle: 'rgba(17, 17, 17, 0.11)',
  borderStrong: 'rgba(17, 17, 17, 0.24)',
  borderFocus: '#111111',
  fgPrimary: '#111111',
  fgSecondary: '#484844',
  fgMuted: '#5D5D58',
  accent: '#141414',
  accentFg: '#F7F7F5',
  danger: '#D71921',
  dangerInk: '#C4161D',
  dangerSubtle: 'rgba(215, 25, 33, 0.10)',
  dangerBorder: 'rgba(215, 25, 33, 0.34)',
  botWell: '#EAE9E2',
  statusOnline: '#141414',
  statusBusy: '#D71921',
  statusOffline: '#8C8C86',
  tabBarBg: '#EBEAE4',
};

export function getNothingPalette(mode: ResolvedTheme): NothingPalette {
  return mode === 'dark' ? NOTHING_DARK : NOTHING_LIGHT;
}

export const MONO_FONT = 'monospace';
