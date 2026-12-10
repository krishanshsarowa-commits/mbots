export type MinionPaletteId =
  | 'indigo'
  | 'coral'
  | 'mint'
  | 'amber'
  | 'berry'
  | 'teal'
  | 'sky'
  | 'slate';

export interface MinionPalette {
  id: MinionPaletteId;
  label: string;
  body: string;
  shade: string;
  highlight: string;
  accent: string;
  eye: string;
  surface: string;
  surfaceDark: string;
}

export const MINION_PALETTES: Record<MinionPaletteId, MinionPalette> = {
  indigo: {
    id: 'indigo',
    label: 'Indigo',
    body: '#6366F1',
    shade: '#4338CA',
    highlight: '#A5B4FC',
    accent: '#FDE047',
    eye: '#111827',
    surface: '#EEF2FF',
    surfaceDark: '#23284A',
  },
  coral: {
    id: 'coral',
    label: 'Coral',
    body: '#F9735B',
    shade: '#D64531',
    highlight: '#FDBA9F',
    accent: '#FEF08A',
    eye: '#1F1315',
    surface: '#FFF1EE',
    surfaceDark: '#3A2324',
  },
  mint: {
    id: 'mint',
    label: 'Mint',
    body: '#22C58B',
    shade: '#0F9467',
    highlight: '#86EFCA',
    accent: '#FDE68A',
    eye: '#0F1F1A',
    surface: '#ECFDF5',
    surfaceDark: '#19332A',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    body: '#F59E0B',
    shade: '#C26D05',
    highlight: '#FCD34D',
    accent: '#FFEDD5',
    eye: '#1F1608',
    surface: '#FFFBEB',
    surfaceDark: '#362B19',
  },
  berry: {
    id: 'berry',
    label: 'Berry',
    body: '#EC4899',
    shade: '#BE185D',
    highlight: '#F9A8D4',
    accent: '#FDE047',
    eye: '#1F0F1A',
    surface: '#FDF2F8',
    surfaceDark: '#382032',
  },
  teal: {
    id: 'teal',
    label: 'Teal',
    body: '#14B8A6',
    shade: '#0F766E',
    highlight: '#99F6E4',
    accent: '#FDBA74',
    eye: '#0B1F1E',
    surface: '#F0FDFA',
    surfaceDark: '#183333',
  },
  sky: {
    id: 'sky',
    label: 'Sky',
    body: '#38BDF8',
    shade: '#0284C7',
    highlight: '#BAE6FD',
    accent: '#FDE047',
    eye: '#0C1A2A',
    surface: '#F0F9FF',
    surfaceDark: '#1A2E40',
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    body: '#64748B',
    shade: '#334155',
    highlight: '#CBD5E1',
    accent: '#38BDF8',
    eye: '#0F172A',
    surface: '#F1F5F9',
    surfaceDark: '#232A38',
  },
};

export const MINION_PALETTE_IDS = Object.keys(MINION_PALETTES) as MinionPaletteId[];
