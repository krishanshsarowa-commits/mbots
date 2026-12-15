import { memo, useMemo } from 'react';
import { cn } from './cn';

/**
 * Local 5×7 Nothing OS dot-matrix glyph table (zero external fonts).
 * Intended strictly for short headings, wordmarks, and hero numeric counts.
 */
const DOT_FONT: Record<string, readonly string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  ',': ['000', '000', '000', '000', '010', '010', '100'],
  '.': ['000', '000', '000', '000', '000', '010', '010'],
  ':': ['000', '010', '010', '000', '010', '010', '000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
};

const PITCH = 2.6;
const RADIUS = 1.06;
const TOTAL_H = 6 * PITCH + 2 * RADIUS;
const MAX_DOT_LENGTH = 32;

export interface DotTextProps {
  /** Short heading, label, or count rendered in dot-matrix dots. */
  text: string;
  /** Accessible plain-text label (defaults to `text`). */
  label?: string;
  /** Rendered SVG height in pixels. */
  height?: number;
  /** Omit screen-reader text when an adjacent accessible label already exists. */
  decorative?: boolean;
  className?: string;
}

export const DotText = memo(function DotText({
  text,
  label,
  height = 18,
  decorative = false,
  className,
}: DotTextProps) {
  const rendered = useMemo(() => {
    const raw = String(text);
    const upper = raw.toUpperCase();
    const chars = Array.from(upper);
    if (chars.length === 0 || chars.length > MAX_DOT_LENGTH) {
      return null;
    }
    for (const ch of chars) {
      if (!(ch in DOT_FONT)) {
        return null;
      }
    }

    const out: Array<{ cx: number; cy: number }> = [];
    let cursorX = 0;

    for (const ch of chars) {
      const glyph = DOT_FONT[ch]!;
      const cols = glyph[0]?.length ?? 3;
      for (let r = 0; r < glyph.length; r++) {
        const row = glyph[r] ?? '';
        for (let c = 0; c < cols; c++) {
          if (row[c] === '1') {
            out.push({
              cx: Number((cursorX + c * PITCH + RADIUS).toFixed(2)),
              cy: Number((r * PITCH + RADIUS).toFixed(2)),
            });
          }
        }
      }
      cursorX += (cols + 1.15) * PITCH;
    }

    return {
      dots: out,
      totalW: Math.max(cursorX - 1.15 * PITCH, PITCH),
    };
  }, [text]);

  if (!rendered) {
    return (
      <span
        className={cn(
          'inline-flex items-center align-middle font-mono font-semibold tracking-wide leading-tight max-w-full break-words',
          className,
        )}
        style={{ fontSize: `${Math.max(13, Math.round(height * 0.95))}px` }}
        aria-hidden={decorative ? 'true' : undefined}
        aria-label={!decorative && label && label !== text ? label : undefined}
      >
        {label && !decorative && label !== text ? (
          <>
            <span aria-hidden="true">{text}</span>
            <span className="sr-only">{label}</span>
          </>
        ) : (
          text
        )}
      </span>
    );
  }

  const widthPx = Number(((rendered.totalW / TOTAL_H) * height).toFixed(1));

  return (
    <span className={cn('inline-flex items-center align-middle leading-none max-w-full', className)}>
      <svg
        width={widthPx}
        height={height}
        viewBox={`0 0 ${rendered.totalW.toFixed(1)} ${TOTAL_H.toFixed(1)}`}
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
        className="max-w-full shrink-0"
      >
        {rendered.dots.map((d, idx) => (
          <circle key={idx} cx={d.cx} cy={d.cy} r={RADIUS} />
        ))}
      </svg>
      {!decorative ? <span className="sr-only">{label ?? text}</span> : null}
    </span>
  );
});
