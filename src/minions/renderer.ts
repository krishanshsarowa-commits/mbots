import type { MinionPalette } from './palettes';

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
}

function resolvePixelColor(token: string, palette: MinionPalette): string | null {
  switch (token) {
    case 'B':
      return palette.body;
    case 'S':
      return palette.shade;
    case 'H':
      return palette.highlight;
    case 'E':
      return palette.eye;
    case 'A':
      return palette.accent;
    default:
      return null;
  }
}

/**
 * Converts a character's pixel grid into run-length merged SVG rects.
 */
export function buildMinionRects(
  grid: readonly string[],
  palette: MinionPalette,
): PixelRect[] {
  const rects: PixelRect[] = [];

  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y] ?? '';
    let x = 0;
    while (x < row.length) {
      const token = row[x] ?? '.';
      const fill = resolvePixelColor(token, palette);
      if (!fill) {
        x += 1;
        continue;
      }
      let runWidth = 1;
      while (x + runWidth < row.length && row[x + runWidth] === token) {
        runWidth += 1;
      }
      rects.push({ x, y, width: runWidth, height: 1, fill });
      x += runWidth;
    }
  }

  return rects;
}
