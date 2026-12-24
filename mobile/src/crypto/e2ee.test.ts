import { describe, expect, it } from 'vitest';
import {
  buildMobilePairingUri,
  formatPairingCode,
  normalizePairingCode,
  parseMobilePairingUri,
} from '../../../shared/mobile-protocol';
import {
  base64urlDecode,
  base64urlEncode,
  chacha20Xor,
  computeClientPairProof,
  computeHandshakeTranscriptHash,
  computeServerProof,
  hexDecode,
  hexEncode,
  hkdfExpand,
  hkdfExtract,
  hmacSha256,
  MobileSessionCipher,
  utf8Decode,
  utf8Encode,
  x25519Basepoint,
  x25519Keypair,
  x25519SharedSecret,
} from './e2ee';
import { deriveHealthUrlFromWsUrl, normalizeGatewayWsUrl } from '../net/gatewayClient';

describe('M Bots Mobile E2EE Crypto (byte-exact mirror of src-tauri/src/lan_crypto.rs)', () => {
  it('matches RFC 4231 HMAC-SHA256 test vectors', () => {
    const k1 = new Uint8Array(20).fill(0x0b);
    expect(hexEncode(hmacSha256(k1, utf8Encode('Hi There')))).toBe(
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    );
    expect(
      hexEncode(hmacSha256(utf8Encode('Jefe'), utf8Encode('what do ya want for nothing?'))),
    ).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
    const k6 = new Uint8Array(131).fill(0xaa);
    expect(
      hexEncode(
        hmacSha256(
          k6,
          utf8Encode('Test Using Larger Than Block-Size Key - Hash Key First'),
        ),
      ),
    ).toBe('60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54');
  });

  it('matches RFC 5869 HKDF-SHA256 test vector', () => {
    const ikm = hexDecode('0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b');
    const salt = hexDecode('000102030405060708090a0b0c');
    const info = hexDecode('f0f1f2f3f4f5f6f7f8f9');
    const prk = hkdfExtract(salt, ikm);
    expect(hexEncode(prk)).toBe(
      '077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5',
    );
    const okm = hkdfExpand(prk, info, 42);
    expect(hexEncode(okm)).toBe(
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    );
  });

  it('matches RFC 7748 X25519 Alice/Bob vector and rejects all-zero low-order point', () => {
    const alicePriv = hexDecode('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
    const alicePub = x25519Basepoint(alicePriv);
    expect(hexEncode(alicePub)).toBe(
      '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
    );

    const bobPriv = hexDecode('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
    const bobPub = x25519Basepoint(bobPriv);
    expect(hexEncode(bobPub)).toBe(
      'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
    );

    const sharedAb = x25519SharedSecret(alicePriv, bobPub);
    const sharedBa = x25519SharedSecret(bobPriv, alicePub);
    expect(hexEncode(sharedAb)).toBe(hexEncode(sharedBa));
    expect(hexEncode(sharedAb)).toBe(
      '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742',
    );

    expect(() => x25519SharedSecret(alicePriv, new Uint8Array(32))).toThrow();
  });

  it('matches RFC 8439 ChaCha20 encryption vector (counter = 1)', () => {
    const key = hexDecode('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
    const nonce = hexDecode('000000000000004a00000000');
    const pt = utf8Encode(
      "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
    );
    const ct = chacha20Xor(key, 1, nonce, pt);
    expect(hexEncode(ct)).toBe(
      '6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0b' +
        'f91b65c5524733ab8f593dabcd62b3571639d624e65152ab8f530c359f0861d8' +
        '07ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab7793736' +
        '5af90bbf74a35be6b40b8eedf2785e42874d',
    );
  });

  it('encrypts/decrypts framed messages across client & server and rejects tamper, replay, and reorder', () => {
    const c = x25519Keypair();
    const s = x25519Keypair();
    const shared = x25519SharedSecret(c.secret, s.publicKey);
    const transcript = computeHandshakeTranscriptHash({
      mode: 'pair',
      phoneId: 'phone-1',
      routeKind: 'lan',
      clientEphPub: base64urlEncode(c.publicKey),
      clientNonce: base64urlEncode(new Uint8Array(16).fill(1)),
      hostDeviceId: 'host-1',
      hostFingerprint: 'AAAA-BBBB-CCCC-DDDD',
      serverEphPub: base64urlEncode(s.publicKey),
      serverNonce: base64urlEncode(new Uint8Array(16).fill(2)),
    });

    const clientCipher = MobileSessionCipher.derive('client', shared, transcript);
    const serverCipher = MobileSessionCipher.derive('server', shared, transcript);

    const frame0 = clientCipher.encryptFrameBody(utf8Encode('{"kind":"rpc_request","id":"1"}'));
    const frame1 = clientCipher.encryptFrameBody(utf8Encode('{"kind":"rpc_request","id":"2"}'));

    // Reordered frame 1 before frame 0 must fail
    expect(() => serverCipher.decryptFrameBody(frame1)).toThrow(/sequence mismatch/i);

    // Valid order decrypts cleanly
    expect(utf8Decode(serverCipher.decryptFrameBody(frame0))).toBe('{"kind":"rpc_request","id":"1"}');

    // Replay of frame 0 must fail
    expect(() => serverCipher.decryptFrameBody(frame0)).toThrow(/sequence mismatch/i);

    // Tampered ciphertext on frame 1 must fail authentication without advancing recv_seq
    const tampered = new Uint8Array(frame1);
    tampered[12] = tampered[12]! ^ 0xff;
    expect(() => serverCipher.decryptFrameBody(tampered)).toThrow(/authentication/i);

    // Genuine frame 1 still succeeds right after rejected tamper
    expect(utf8Decode(serverCipher.decryptFrameBody(frame1))).toBe('{"kind":"rpc_request","id":"2"}');

    // Proof helpers produce deterministic 64-hex digests
    expect(
      computeClientPairProof('ABCD1234', 'pub', 'nonce', 'phone-1', 'lan'),
    ).toHaveLength(64);
    expect(computeServerProof('ABCD1234', transcript)).toHaveLength(64);
    expect(hexEncode(base64urlDecode(base64urlEncode(shared)))).toBe(hexEncode(shared));
  });

  it('builds and parses compact mbots-mobile://1 QR pairing URIs and normalizes endpoints', () => {
    const uri = buildMobilePairingUri({
      hostDeviceId: 'dev-home-1',
      hostFingerprintPrefix: 'A1B2-C3D4',
      pairingCode: 'ab12cd34',
      routeKind: 'lan',
      wsUrl: 'ws://192.168.1.42:48164/ws/mobile',
      hostDisplayName: 'Home Studio PC',
    });
    const parsed = parseMobilePairingUri(uri);
    expect(parsed).not.toBeNull();
    expect(parsed?.hostDeviceId).toBe('dev-home-1');
    expect(parsed?.hostFingerprintPrefix).toBe('A1B2-C3D4');
    expect(parsed?.pairingCode).toBe('AB12CD34');
    expect(formatPairingCode(parsed!.pairingCode)).toBe('AB12-CD34');
    expect(normalizePairingCode('ab12-cd34')).toBe('AB12CD34');
    expect(parsed?.wsUrl).toBe('ws://192.168.1.42:48164/ws/mobile');

    expect(normalizeGatewayWsUrl('192.168.1.42', 'lan')).toBe('ws://192.168.1.42:48164/ws/mobile');
    expect(normalizeGatewayWsUrl('https://mbots.example.com', 'cloudflare')).toBe(
      'wss://mbots.example.com/ws/mobile',
    );
    expect(() => normalizeGatewayWsUrl('ws://192.168.1.42:0/ws/mobile', 'lan')).toThrow(
      /invalid computer port/i,
    );
    expect(deriveHealthUrlFromWsUrl('ws://192.168.1.42:48164/ws/mobile')).toBe(
      'http://192.168.1.42:48164/health',
    );
  });
});
