/**
 * Pure-TypeScript, zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, EC Level M, Versions 1–14).
 *
 * Designed specifically for `mbots-mobile://1?...` pairing URIs (typically 120–240 UTF-8 bytes) so
 * any phone camera or ML Kit barcode scanner reads the rendered SVG reliably in one glance.
 */

export interface QrMatrix {
  version: number;
  size: number;
  modules: boolean[][];
}

// EC Level M tables for Versions 1..14 from ISO/IEC 18004 Table 9.
// Format: [version, ecPerBlock, g1Blocks, g1DataCodewords, g2Blocks, g2DataCodewords]
const VERSION_M_SPECS: ReadonlyArray<
  readonly [number, number, number, number, number, number]
> = [
  [1, 10, 1, 16, 0, 0],
  [2, 16, 1, 28, 0, 0],
  [3, 26, 1, 44, 0, 0],
  [4, 18, 2, 32, 0, 0],
  [5, 24, 2, 43, 0, 0],
  [6, 16, 4, 27, 0, 0],
  [7, 18, 4, 31, 0, 0],
  [8, 22, 2, 38, 2, 39],
  [9, 22, 3, 36, 2, 37],
  [10, 26, 4, 43, 1, 44],
  [11, 30, 1, 50, 4, 51],
  [12, 22, 6, 36, 2, 37],
  [13, 22, 8, 37, 1, 38],
  [14, 24, 4, 40, 5, 41],
];

// Alignment pattern center coordinates for Versions 1..14 (ISO/IEC 18004 Annex E).
const ALIGNMENT_POSITIONS: ReadonlyArray<readonly number[]> = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
];

// ---- GF(256) arithmetic with primitive polynomial 0x11D ----
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff;
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        rem[j] = (rem[j]! ^ gfMul(gen[j + 1]!, factor)) & 0xff;
      }
    }
  }
  return rem;
}

// ---- Bit buffer & Data Codewords ----

function appendBits(bits: number[], value: number, count: number): void {
  for (let i = count - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
}

function chooseVersion(byteLen: number): (typeof VERSION_M_SPECS)[number] {
  for (const spec of VERSION_M_SPECS) {
    const [ver, , g1b, g1d, g2b, g2d] = spec;
    const totalDataCodewords = g1b * g1d + g2b * g2d;
    const charCountBits = ver <= 9 ? 8 : 16;
    const neededBits = 4 + charCountBits + byteLen * 8;
    if (neededBits <= totalDataCodewords * 8) {
      return spec;
    }
  }
  throw new Error('QR payload exceeds supported length (max 411 bytes for Version 14-M).');
}

function buildCodewords(utf8Bytes: Uint8Array, spec: (typeof VERSION_M_SPECS)[number]): Uint8Array {
  const [ver, ecPerBlock, g1b, g1d, g2b, g2d] = spec;
  const totalDataCodewords = g1b * g1d + g2b * g2d;
  const totalDataBits = totalDataCodewords * 8;

  const bits: number[] = [];
  // Byte mode indicator = 0100
  appendBits(bits, 0b0100, 4);
  appendBits(bits, utf8Bytes.length, ver <= 9 ? 8 : 16);
  for (let i = 0; i < utf8Bytes.length; i += 1) {
    appendBits(bits, utf8Bytes[i]!, 8);
  }

  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, totalDataBits - bits.length);
  appendBits(bits, 0, terminatorLen);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(totalDataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) {
      b = (b << 1) | bits[i + j]!;
    }
    dataBytes[byteIdx] = b;
    byteIdx += 1;
  }
  // Alternate pad codewords 0xEC, 0x11
  let padToggle = 0;
  while (byteIdx < totalDataCodewords) {
    dataBytes[byteIdx] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
    byteIdx += 1;
  }

  // Split into blocks and compute Reed-Solomon EC blocks
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1b; i += 1) {
    const slice = dataBytes.subarray(offset, offset + g1d);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
    offset += g1d;
  }
  for (let i = 0; i < g2b; i += 1) {
    const slice = dataBytes.subarray(offset, offset + g2d);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
    offset += g2d;
  }

  // Interleave data codewords, then EC codewords
  const maxDataLen = Math.max(g1d, g2d);
  const totalOut = totalDataCodewords + (g1b + g2b) * ecPerBlock;
  const out = new Uint8Array(totalOut);
  let outPos = 0;
  for (let col = 0; col < maxDataLen; col += 1) {
    for (let b = 0; b < dataBlocks.length; b += 1) {
      const block = dataBlocks[b]!;
      if (col < block.length) {
        out[outPos] = block[col]!;
        outPos += 1;
      }
    }
  }
  for (let col = 0; col < ecPerBlock; col += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      out[outPos] = ecBlocks[b]![col]!;
      outPos += 1;
    }
  }
  return out;
}

// ---- Format & Version Info BCH/Golay Bits ----

function computeFormatBits(mask: number): number {
  // EC Level M = 00 in format info (ISO/IEC 18004 Table 25: L=01, M=00, Q=11, H=10)
  const data = (0b00 << 3) | (mask & 0x7);
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= poly << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= poly << (i - 12);
    }
  }
  return (version << 12) | rem;
}

// ---- Matrix Construction & Mask Selection ----

function drawFunctionPatterns(version: number, size: number): {
  modules: boolean[][];
  isFunction: boolean[][];
} {
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r]![c] = dark;
      isFunction[r]![c] = true;
    }
  };

  // Timing patterns
  for (let i = 0; i < size; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Three finder patterns + 1-module white separator
  const drawFinder = (centerR: number, centerC: number) => {
    for (let dr = -4; dr <= 4; dr += 1) {
      for (let dc = -4; dc <= 4; dc += 1) {
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        const dark = dist !== 2 && dist !== 4;
        setFunc(centerR + dr, centerC + dc, dark);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(3, size - 4);
  drawFinder(size - 4, 3);

  // Alignment patterns (Version >= 2)
  const align = ALIGNMENT_POSITIONS[version - 1] ?? [];
  for (let i = 0; i < align.length; i += 1) {
    for (let j = 0; j < align.length; j += 1) {
      const r = align[i]!;
      const c = align[j]!;
      // Skip the three corners occupied by finder patterns
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info areas (filled per mask later) & dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunc(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    setFunc(size - 1 - i, 8, false);
  }
  // Dark module at (4*V + 9, 8) = (size - 8, 8)
  setFunc(size - 8, 8, true);

  // Version info blocks (Version >= 7)
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((vBits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, dark);
      setFunc(a, b, dark);
    }
  }

  return { modules, isFunction };
}

function drawFormatBits(modules: boolean[][], size: number, mask: number): void {
  const bits = computeFormatBits(mask);
  // First copy around top-left finder
  for (let i = 0; i <= 5; i += 1) {
    modules[i]![8] = ((bits >>> i) & 1) !== 0;
  }
  modules[7]![8] = ((bits >>> 6) & 1) !== 0;
  modules[8]![8] = ((bits >>> 7) & 1) !== 0;
  modules[8]![7] = ((bits >>> 8) & 1) !== 0;
  for (let i = 9; i < 15; i += 1) {
    modules[8]![14 - i] = ((bits >>> i) & 1) !== 0;
  }
  // Second copy (top-right and bottom-left)
  for (let i = 0; i < 8; i += 1) {
    modules[8]![size - 1 - i] = ((bits >>> i) & 1) !== 0;
  }
  for (let i = 8; i < 15; i += 1) {
    modules[size - 15 + i]![8] = ((bits >>> i) & 1) !== 0;
  }
  modules[size - 8]![8] = true;
}

function drawCodewords(
  modules: boolean[][],
  isFunction: boolean[][],
  size: number,
  codewords: Uint8Array,
): void {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row]![col]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx += 1;
          }
          modules[row]![col] = dark;
        }
      }
    }
  }
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(modules: boolean[][], isFunction: boolean[][], size: number, mask: number): boolean[][] {
  const out = modules.map((row) => row.slice());
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (!isFunction[r]![c] && maskBit(mask, r, c)) {
        out[r]![c] = !out[r]![c];
      }
    }
  }
  drawFormatBits(out, size, mask);
  return out;
}

function penaltyScore(modules: boolean[][], size: number): number {
  let score = 0;
  // Rule 1: adjacent runs of 5+ same-color modules in rows & cols
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r]![0]!;
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r]![c] === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = modules[r]![c]!;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0]![c]!;
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r]![c] === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = modules[r]![c]!;
        runLen = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r]![c];
      if (v === modules[r]![c + 1] && v === modules[r + 1]![c] && v === modules[r + 1]![c + 1]) {
        score += 3;
      }
    }
  }
  // Rule 3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const checkPattern = (line: boolean[]): number => {
    let hits = 0;
    for (let i = 0; i <= line.length - 11; i += 1) {
      const p1 =
        line[i] &&
        !line[i + 1] &&
        line[i + 2] &&
        line[i + 3] &&
        line[i + 4] &&
        !line[i + 5] &&
        line[i + 6] &&
        !line[i + 7] &&
        !line[i + 8] &&
        !line[i + 9] &&
        !line[i + 10];
      const p2 =
        !line[i] &&
        !line[i + 1] &&
        !line[i + 2] &&
        !line[i + 3] &&
        line[i + 4] &&
        !line[i + 5] &&
        line[i + 6] &&
        line[i + 7] &&
        line[i + 8] &&
        !line[i + 9] &&
        line[i + 10];
      if (p1 || p2) hits += 40;
    }
    return hits;
  };
  for (let r = 0; r < size; r += 1) {
    score += checkPattern(modules[r]!);
  }
  for (let c = 0; c < size; c += 1) {
    const col: boolean[] = [];
    for (let r = 0; r < size; r += 1) col.push(modules[r]![c]!);
    score += checkPattern(col);
  }
  // Rule 4: balance of dark vs light modules
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r]![c]) darkCount += 1;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const diff = Math.floor(Math.abs(pct - 50) / 5);
  score += diff * 10;
  return score;
}

/** Encodes a UTF-8 string into an ISO/IEC 18004 QR Code matrix (EC Level M). */
export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = chooseVersion(bytes.length);
  const version = spec[0];
  const size = 21 + (version - 1) * 4;
  const codewords = buildCodewords(bytes, spec);
  const { modules: base, isFunction } = drawFunctionPatterns(version, size);
  drawCodewords(base, isFunction, size, codewords);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = base;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(base, isFunction, size, mask);
    const s = penaltyScore(candidate, size);
    if (s < bestScore) {
      bestScore = s;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;
  return { version, size, modules: bestModules };
}

/** Converts a QR matrix into a compact SVG `<path>` string with quiet-zone margin. */
export function qrMatrixToSvgPath(matrix: QrMatrix, quietZone = 4): {
  viewBoxSize: number;
  pathData: string;
} {
  const parts: string[] = [];
  for (let r = 0; r < matrix.size; r += 1) {
    const row = matrix.modules[r]!;
    let c = 0;
    while (c < matrix.size) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < matrix.size && row[c]) c += 1;
      const run = c - start;
      parts.push(`M${start + quietZone},${r + quietZone}h${run}v1h-${run}z`);
    }
  }
  return {
    viewBoxSize: matrix.size + quietZone * 2,
    pathData: parts.join(''),
  };
}
