import { describe, expect, it } from 'vitest';
import {
  buildMobilePairingUri,
  formatPairingCode,
  normalizePairingCode,
  parseMobilePairingUri,
} from '../../shared/mobile-protocol';
import { encodeQrMatrix, qrMatrixToSvgPath } from './qrSvg';

function assertFinderPattern(modules: boolean[][], topR: number, topC: number): void {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const dist = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      const expectedDark = dist !== 2;
      expect(modules[topR + r]?.[topC + c]).toBe(expectedDark);
    }
  }
}

describe('qrSvg ISO/IEC 18004 encoder & mobile pairing URI contract', () => {
  it('encodes short strings into Version 1-M with valid finders, timing, and dark module', () => {
    const qr = encodeQrMatrix('Hello, M Bots!');
    expect(qr.version).toBe(1);
    expect(qr.size).toBe(21);
    assertFinderPattern(qr.modules, 0, 0);
    assertFinderPattern(qr.modules, 0, 14);
    assertFinderPattern(qr.modules, 14, 0);
    // Dark module at (4*V + 9, 8) = (13, 8)
    expect(qr.modules[13]?.[8]).toBe(true);
    // Timing patterns on row 6 and col 6 between separators
    for (let i = 8; i <= 12; i += 1) {
      expect(qr.modules[6]?.[i]).toBe(i % 2 === 0);
      expect(qr.modules[i]?.[6]).toBe(i % 2 === 0);
    }

    const svg = qrMatrixToSvgPath(qr, 4);
    expect(svg.viewBoxSize).toBe(29);
    expect(svg.pathData.startsWith('M')).toBe(true);
    expect(svg.pathData.length).toBeGreaterThan(100);
  });

  it('round-trips a real mbots-mobile://1 pairing URI and renders a valid Version 7+ QR with version blocks', () => {
    const uri = buildMobilePairingUri({
      hostDeviceId: 'dev-1234567890abcdef',
      hostFingerprintPrefix: 'A4F8-29C1',
      pairingCode: 'k7m2-9x4q',
      routeKind: 'lan',
      wsUrl: 'ws://192.168.1.42:48164/ws/mobile',
      hostDisplayName: 'Studio Desktop',
    });
    expect(uri.startsWith('mbots-mobile://1?')).toBe(true);

    const parsed = parseMobilePairingUri(uri);
    expect(parsed).toEqual({
      version: 1,
      hostDeviceId: 'dev-1234567890abcdef',
      hostFingerprintPrefix: 'A4F8-29C1',
      pairingCode: 'K7M29X4Q',
      routeKind: 'lan',
      wsUrl: 'ws://192.168.1.42:48164/ws/mobile',
      hostDisplayName: 'Studio Desktop',
    });

    const qr = encodeQrMatrix(uri);
    expect(qr.version).toBeGreaterThanOrEqual(7);
    expect(qr.size).toBe(21 + (qr.version - 1) * 4);
    assertFinderPattern(qr.modules, 0, 0);
    assertFinderPattern(qr.modules, 0, qr.size - 7);
    assertFinderPattern(qr.modules, qr.size - 7, 0);
    expect(qr.modules[qr.size - 8]?.[8]).toBe(true);
  });

  it('normalizes and formats pairing codes cleanly and rejects malformed URIs', () => {
    expect(normalizePairingCode(' ab12 - cd34 ')).toBe('AB12CD34');
    expect(formatPairingCode('ab12cd34')).toBe('AB12-CD34');
    expect(parseMobilePairingUri('https://example.com')).toBeNull();
    expect(parseMobilePairingUri('mbots-mobile://1?h=onlyhost')).toBeNull();
  });
});
