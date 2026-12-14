export type MinionPaletteId =
  | 'indigo'
  | 'coral'
  | 'mint'
  | 'amber'
  | 'berry'
  | 'teal'
  | 'sky'
  | 'slate'
  | 'lilac';

export interface MinionPalette {
  id: MinionPaletteId;
  label: string;
  outline: string;
  body: string;
  shade: string;
  highlight: string;
  accent: string;
  eye: string;
  glint: string;
  surface: string;
  surfaceDark: string;
}

export const MINION_PALETTES: Record<MinionPaletteId, MinionPalette> = {
  sky: {
    id: 'sky',
    label: 'Sky',
    outline: '#14253D',
    body: '#449FFF',
    shade: '#256FE0',
    highlight: '#9BD9FF',
    accent: '#9BD9FF',
    eye: '#101A42',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    outline: '#2B2009',
    body: '#FFDA49',
    shade: '#D99514',
    highlight: '#FFF2A6',
    accent: '#FFF2A6',
    eye: '#1D1508',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  lilac: {
    id: 'lilac',
    label: 'Lilac',
    outline: '#241736',
    body: '#D4ACFF',
    shade: '#A571DD',
    highlight: '#ECD9FF',
    accent: '#ECD9FF',
    eye: '#1B112B',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  indigo: {
    id: 'indigo',
    label: 'Indigo',
    outline: '#181B3F',
    body: '#7B83FF',
    shade: '#5057D6',
    highlight: '#BFC5FF',
    accent: '#BFC5FF',
    eye: '#111433',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  coral: {
    id: 'coral',
    label: 'Coral',
    outline: '#361614',
    body: '#FF816B',
    shade: '#DE543E',
    highlight: '#FFC0B3',
    accent: '#FFC0B3',
    eye: '#260E0D',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  mint: {
    id: 'mint',
    label: 'Mint',
    outline: '#112E24',
    body: '#4CE0A8',
    shade: '#21B57E',
    highlight: '#A9F5D7',
    accent: '#A9F5D7',
    eye: '#0C211A',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  berry: {
    id: 'berry',
    label: 'Berry',
    outline: '#361326',
    body: '#F774B8',
    shade: '#D1458E',
    highlight: '#FDBCE0',
    accent: '#FDBCE0',
    eye: '#260B1A',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  teal: {
    id: 'teal',
    label: 'Teal',
    outline: '#0F2C2B',
    body: '#39D5C6',
    shade: '#18A89B',
    highlight: '#9EF0E7',
    accent: '#9EF0E7',
    eye: '#0A201F',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    outline: '#1C222D',
    body: '#9AA8BC',
    shade: '#6E7D94',
    highlight: '#D3DCE8',
    accent: '#D3DCE8',
    eye: '#131822',
    glint: '#FFFFFF',
    surface: '#E5E5DF',
    surfaceDark: '#242424',
  },
};

export const MINION_PALETTE_IDS = Object.keys(MINION_PALETTES) as MinionPaletteId[];

export function isMinionPaletteId(value: string): value is MinionPaletteId {
  return Object.prototype.hasOwnProperty.call(MINION_PALETTES, value);
}

export function getMinionPalette(id: string | undefined, fallback: MinionPaletteId = 'sky'): MinionPalette {
  if (id && isMinionPaletteId(id)) {
    return MINION_PALETTES[id];
  }
  return MINION_PALETTES[fallback];
}
