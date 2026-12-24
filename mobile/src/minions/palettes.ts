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
  eye: string;
  glint: string;
}

export const MINION_PALETTES: Record<MinionPaletteId, MinionPalette> = {
  sky: {
    id: 'sky',
    label: 'Sky',
    outline: '#14253D',
    body: '#449FFF',
    shade: '#256FE0',
    highlight: '#9BD9FF',
    eye: '#101A42',
    glint: '#FFFFFF',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    outline: '#2B2009',
    body: '#FFDA49',
    shade: '#D99514',
    highlight: '#FFF2A6',
    eye: '#1D1508',
    glint: '#FFFFFF',
  },
  lilac: {
    id: 'lilac',
    label: 'Lilac',
    outline: '#241736',
    body: '#D4ACFF',
    shade: '#A571DD',
    highlight: '#ECD9FF',
    eye: '#1B112B',
    glint: '#FFFFFF',
  },
  indigo: {
    id: 'indigo',
    label: 'Indigo',
    outline: '#181B3F',
    body: '#7B83FF',
    shade: '#5057D6',
    highlight: '#BFC5FF',
    eye: '#111433',
    glint: '#FFFFFF',
  },
  coral: {
    id: 'coral',
    label: 'Coral',
    outline: '#361614',
    body: '#FF816B',
    shade: '#DE543E',
    highlight: '#FFC0B3',
    eye: '#260E0D',
    glint: '#FFFFFF',
  },
  mint: {
    id: 'mint',
    label: 'Mint',
    outline: '#112E24',
    body: '#4CE0A8',
    shade: '#21B57E',
    highlight: '#A9F5D7',
    eye: '#0C211A',
    glint: '#FFFFFF',
  },
  berry: {
    id: 'berry',
    label: 'Berry',
    outline: '#361326',
    body: '#F774B8',
    shade: '#D1458E',
    highlight: '#FDBCE0',
    eye: '#260B1A',
    glint: '#FFFFFF',
  },
  teal: {
    id: 'teal',
    label: 'Teal',
    outline: '#0F2C2B',
    body: '#39D5C6',
    shade: '#18A89B',
    highlight: '#9EF0E7',
    eye: '#0A201F',
    glint: '#FFFFFF',
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    outline: '#1C222D',
    body: '#9AA8BC',
    shade: '#6E7D94',
    highlight: '#D3DCE8',
    eye: '#131822',
    glint: '#FFFFFF',
  },
};

export function hexToGrayscale(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  const c = lum.toString(16).padStart(2, '0');
  return `#${c}${c}${c}`;
}

export function getMinionPalette(
  id: string | undefined,
  fallback: MinionPaletteId = 'sky',
  mono = false,
): MinionPalette {
  const base =
    id && Object.prototype.hasOwnProperty.call(MINION_PALETTES, id)
      ? MINION_PALETTES[id as MinionPaletteId]
      : MINION_PALETTES[fallback];
  if (!mono) return base;
  return {
    ...base,
    outline: hexToGrayscale(base.outline),
    body: hexToGrayscale(base.body),
    shade: hexToGrayscale(base.shade),
    highlight: hexToGrayscale(base.highlight),
    eye: hexToGrayscale(base.eye),
    glint: hexToGrayscale(base.glint),
  };
}
