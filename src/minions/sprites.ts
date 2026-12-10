import type { MinionPaletteId } from './palettes';

export const SPRITE_GRID_SIZE = 12;

export type MinionCharacterId =
  | 'bramble'
  | 'kip'
  | 'mochi'
  | 'cobalt'
  | 'zinnia'
  | 'pebble'
  | 'tango'
  | 'fennel'
  | 'opal'
  | 'wren'
  | 'clover'
  | 'saffron';

export interface MinionCharacter {
  id: MinionCharacterId;
  name: string;
  silhouette: string;
  defaultPalette: MinionPaletteId;
  /** 12x12 pixel grid: '.' empty, 'B' body, 'S' shade, 'H' highlight, 'E' eye, 'A' accent */
  grid: readonly string[];
}

export const MINION_CHARACTERS: readonly MinionCharacter[] = [
  {
    id: 'bramble',
    name: 'Bramble',
    silhouette: 'Bear-eared rounded buddy',
    defaultPalette: 'amber',
    grid: [
      '............',
      '..BB....BB..',
      '.BAABBBBAAB.',
      '.BBHBBBBBBB.',
      '.BBBBBBBBBB.',
      '.BBEBBBBEBB.',
      '.BBABBBBABB.',
      '.BBBBBBBBBB.',
      '..SBBBBBBBS.',
      '..SSBBBBSS..',
      '...SS..SS...',
      '............',
    ],
  },
  {
    id: 'kip',
    name: 'Kip',
    silhouette: 'Tall bunny-eared helper',
    defaultPalette: 'sky',
    grid: [
      '...B....B...',
      '...BA..AB...',
      '...BA..AB...',
      '...BBBBBB...',
      '..BHHBBBBB..',
      '..BBBBBBBB..',
      '..BBEBBEBB..',
      '..BABBBBAB..',
      '..SBBBBBBS..',
      '...SSBBSS...',
      '...S....S...',
      '............',
    ],
  },
  {
    id: 'mochi',
    name: 'Mochi',
    silhouette: 'Squishy droplet sprite',
    defaultPalette: 'mint',
    grid: [
      '.....BB.....',
      '....BHHB....',
      '...BHBBBB...',
      '..BBBBBBBB..',
      '..BBBBBBBB..',
      '.BBBEBBBEBB.',
      '.BBABBBBABB.',
      '.BBBBBBBBBB.',
      '.SBBBBBBBBS.',
      '..SSBBBBSS..',
      '....SSSS....',
      '............',
    ],
  },
  {
    id: 'cobalt',
    name: 'Cobalt',
    silhouette: 'Boxy retro-monitor bot with antenna',
    defaultPalette: 'indigo',
    grid: [
      '.....AA.....',
      '.....SS.....',
      '.SBBBBBBBBS.',
      '.BHHBBBBBBB.',
      '.BBBBBBBBBB.',
      '.BBEBBBBEBB.',
      '.BBBBBBBBBB.',
      '.BBAHBBHABB.',
      '.SBBBBBBBBS.',
      '..SSSSSSSS..',
      '...SS..SS...',
      '............',
    ],
  },
  {
    id: 'zinnia',
    name: 'Zinnia',
    silhouette: 'Leaf-sprout garden minion',
    defaultPalette: 'teal',
    grid: [
      '...AA..AA...',
      '....AAAA....',
      '.....SS.....',
      '..BBBBBBBB..',
      '.BHHBBBBBBB.',
      '.BBBBBBBBBB.',
      '.BBBEBBBEBB.',
      '.BBABBBBABB.',
      '.SBBBBBBBBS.',
      '..SSBBBBSS..',
      '...SS..SS...',
      '............',
    ],
  },
  {
    id: 'pebble',
    name: 'Pebble',
    silhouette: 'Domed mushroom-cap minion',
    defaultPalette: 'coral',
    grid: [
      '...BBBBBB...',
      '.BBHHBBHHBB.',
      'BBBBABBBABBB',
      'BBBBBBBBBBBB',
      'SSSSSSSSSSSS',
      '..BBBBBBBB..',
      '..BBEBBEBB..',
      '..BABBBBAB..',
      '..SBBBBBBS..',
      '...SSSSSS...',
      '....S..S....',
      '............',
    ],
  },
  {
    id: 'tango',
    name: 'Tango',
    silhouette: 'Twin-horned imp minion',
    defaultPalette: 'berry',
    grid: [
      '.AA......AA.',
      '..AB....BA..',
      '..BBBBBBBB..',
      '.BHHBBBBBBB.',
      '.BBBBBBBBBB.',
      '.BBEBBBBEBB.',
      '.BBBBBBBBBB.',
      '.BBABBBBABB.',
      '..SBBBBBBS..',
      '...SSBBSS...',
      '..SS....SS..',
      '............',
    ],
  },
  {
    id: 'fennel',
    name: 'Fennel',
    silhouette: 'Cat-eared cozy minion',
    defaultPalette: 'slate',
    grid: [
      '.B........B.',
      '.BB......BB.',
      '.BABBBBBBAB.',
      '.BHHBBBBBBB.',
      '.BBBBBBBBBB.',
      '.BBEBBBBEBB.',
      '.BBABBBBABB.',
      '.BBBBBBBBBB.',
      '.SBBBBBBBBS.',
      '..SSBBBBSS..',
      '...S....S...',
      '............',
    ],
  },
  {
    id: 'opal',
    name: 'Opal',
    silhouette: 'Faceted gem-crowned minion',
    defaultPalette: 'indigo',
    grid: [
      '.....AA.....',
      '....AHHA....',
      '...BBBBBB...',
      '..BHHBBBBB..',
      '.BBBBBBBBBB.',
      '.BBEBBBBEBB.',
      '.BBBBBBBBBB.',
      '..SBBBBBBS..',
      '...SBBBBS...',
      '....SSSS....',
      '.....SS.....',
      '............',
    ],
  },
  {
    id: 'wren',
    name: 'Wren',
    silhouette: 'Tufted crest & wing-cheek minion',
    defaultPalette: 'amber',
    grid: [
      '....B..B....',
      '....BBBB....',
      '...BHHBBB...',
      '..BBBBBBBB..',
      '.SBBBBBBBBS.',
      'SSBEBBBBEBSS',
      '.SBBAAAABBS.',
      '..BBBBBBBB..',
      '..SBBBBBBS..',
      '...SS..SS...',
      '............',
      '............',
    ],
  },
  {
    id: 'clover',
    name: 'Clover',
    silhouette: 'Twin-antenna bouncy blob',
    defaultPalette: 'mint',
    grid: [
      '..A......A..',
      '...S....S...',
      '...BBBBBB...',
      '..BHHBBBBB..',
      '.BBBBBBBBBB.',
      '.BBBEBBBEBB.',
      '.BBABBBBABB.',
      '.BBBBBBBBBB.',
      '.SBBBBBBBBS.',
      '..SSSSSSSS..',
      '............',
      '............',
    ],
  },
  {
    id: 'saffron',
    name: 'Saffron',
    silhouette: 'Crown-topped wide square minion',
    defaultPalette: 'coral',
    grid: [
      '..A..AA..A..',
      '..AAAAAAAA..',
      '.BBBBBBBBBB.',
      '.BHHBBBBBBB.',
      '.BBBBBBBBBB.',
      '.BBEBBBBEBB.',
      '.BBABBBBABB.',
      '.BBBBBBBBBB.',
      '.SBBBBBBBBS.',
      '..SSBBBBSS..',
      '...SS..SS...',
      '............',
    ],
  },
];

export const MINION_CHARACTER_MAP: Record<MinionCharacterId, MinionCharacter> =
  MINION_CHARACTERS.reduce(
    (acc, character) => {
      acc[character.id] = character;
      return acc;
    },
    {} as Record<MinionCharacterId, MinionCharacter>,
  );

export function getMinionCharacter(id: MinionCharacterId): MinionCharacter {
  return MINION_CHARACTER_MAP[id];
}
