/**
 * Byte-exact TypeScript mirror of M Bots Desktop's `src-tauri/src/lan_crypto.rs`
 * and `src-tauri/src/mobile_gateway.rs` E2EE wire protocol (`mbots-mobile-v1`):
 * - RFC 2104 / RFC 4231 HMAC-SHA256
 * - RFC 5869 HKDF-SHA256
 * - RFC 7748 X25519 (with Section 6.1 all-zero low-order point rejection)
 * - RFC 8439 ChaCha20 (counter = 1, 12-byte nonce) + HMAC-SHA256 Encrypt-then-MAC
 *   with domain separation (`mbots-mobile-v1`) and strict monotonic 64-bit sequence numbers.
 */

import { chacha20 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { expand as hkdfExpandNoble, extract as hkdfExtractNoble } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { MOBILE_PROTOCOL_VERSION } from '../../../shared/mobile-protocol';
import { getSecureRandomBytes } from './random';

export const MAX_FRAME_PLAINTEXT_BYTES = 4 * 1024 * 1024;
export const FRAME_HEADER_OVERHEAD = 8 + 32; // 8-byte u64 BE seq + 32-byte HMAC-SHA256 tag

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const MOBILE_HKDF_INFO = textEncoder.encode('mbots-mobile-v1-session-keys');
export const MOBILE_FRAME_DOMAIN = textEncoder.encode('mbots-mobile-v1');

export function utf8Encode(text: string): Uint8Array {
  return textEncoder.encode(text);
}

export function utf8Decode(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  return constantTimeEqual(utf8Encode(a), utf8Encode(b));
}

export function hexEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function hexDecode(input: string): Uint8Array {
  const clean = input.trim();
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex length.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const hi = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(hi)) {
      throw new Error('Invalid hex character.');
    }
    out[i] = hi;
  }
  return out;
}

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function base64urlEncode(input: Uint8Array): string {
  let out = '';
  for (let i = 0; i < input.length; i += 3) {
    const b0 = input[i]!;
    const hasB1 = i + 1 < input.length;
    const hasB2 = i + 2 < input.length;
    const b1 = hasB1 ? input[i + 1]! : 0;
    const b2 = hasB2 ? input[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64URL_ALPHABET[(triple >>> 18) & 0x3f]!;
    out += B64URL_ALPHABET[(triple >>> 12) & 0x3f]!;
    if (hasB1) out += B64URL_ALPHABET[(triple >>> 6) & 0x3f]!;
    if (hasB2) out += B64URL_ALPHABET[triple & 0x3f]!;
  }
  return out;
}

export function base64urlDecode(input: string): Uint8Array {
  const trimmed = input.trim().replace(/=+$/, '');
  const vals = new Uint8Array(trimmed.length);
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    let v = -1;
    if (code >= 65 && code <= 90) v = code - 65;
    else if (code >= 97 && code <= 122) v = code - 97 + 26;
    else if (code >= 48 && code <= 57) v = code - 48 + 52;
    else if (code === 45) v = 62;
    else if (code === 95) v = 63;
    else throw new Error('Invalid base64url character.');
    vals[i] = v;
  }
  if (vals.length % 4 === 1) {
    throw new Error('Invalid base64url length.');
  }
  const out = new Uint8Array(Math.floor((vals.length * 3) / 4));
  let pos = 0;
  for (let i = 0; i < vals.length; i += 4) {
    const n0 = vals[i]!;
    const n1 = vals[i + 1]!;
    out[pos++] = ((n0 << 2) | (n1 >>> 4)) & 0xff;
    if (i + 2 < vals.length) {
      const n2 = vals[i + 2]!;
      out[pos++] = (((n1 & 0x0f) << 4) | (n2 >>> 2)) & 0xff;
      if (i + 3 < vals.length) {
        const n3 = vals[i + 3]!;
        out[pos++] = (((n2 & 0x03) << 6) | n3) & 0xff;
      }
    }
  }
  return out;
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  return sha256(data);
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  return hmac(sha256, key, data);
}

export function hkdfExtract(salt: Uint8Array, ikm: Uint8Array): Uint8Array {
  const effSalt = salt.length === 0 ? new Uint8Array(32) : salt;
  return hkdfExtractNoble(sha256, ikm, effSalt);
}

export function hkdfExpand(prk: Uint8Array, info: Uint8Array, outLen: number): Uint8Array {
  return hkdfExpandNoble(sha256, prk, info, outLen);
}

export function x25519Basepoint(secret: Uint8Array): Uint8Array {
  if (secret.length !== 32) throw new Error('X25519 secret must be 32 bytes.');
  return x25519.getPublicKey(secret);
}

export function x25519Keypair(): { secret: Uint8Array; publicKey: Uint8Array } {
  const secret = getSecureRandomBytes(32);
  const publicKey = x25519Basepoint(secret);
  return { secret, publicKey };
}

export function x25519SharedSecret(mySecret: Uint8Array, theirPublic: Uint8Array): Uint8Array {
  if (mySecret.length !== 32 || theirPublic.length !== 32) {
    throw new Error('X25519 keys must be 32 bytes.');
  }
  const shared = x25519.getSharedSecret(mySecret, theirPublic);
  if (constantTimeEqual(shared, new Uint8Array(32))) {
    throw new Error('Rejected invalid low-order key exchange peer key.');
  }
  return shared;
}

export function chacha20Xor(
  key: Uint8Array,
  initialCounter: number,
  nonce: Uint8Array,
  input: Uint8Array,
): Uint8Array {
  return chacha20(key, nonce, input, undefined, initialCounter);
}

function u64ToBeBytes(val: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let v = val;
  for (let i = 7; i >= 0; i -= 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function u64ToLeBytes(val: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let v = val;
  for (let i = 0; i < 8; i += 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function u64FromBeBytes(bytes: Uint8Array, offset = 0): bigint {
  let v = 0n;
  for (let i = 0; i < 8; i += 1) {
    v = (v << 8n) | BigInt(bytes[offset + i]!);
  }
  return v;
}

function u32ToBeBytes(val: number): Uint8Array {
  const out = new Uint8Array(4);
  out[0] = (val >>> 24) & 0xff;
  out[1] = (val >>> 16) & 0xff;
  out[2] = (val >>> 8) & 0xff;
  out[3] = val & 0xff;
  return out;
}

export type SessionRole = 'client' | 'server';

export class MobileSessionCipher {
  private readonly domainTag: Uint8Array;
  private readonly sessionId: Uint8Array;
  private readonly sendEncKey: Uint8Array;
  private readonly sendMacKey: Uint8Array;
  private readonly sendNonceBase: Uint8Array;
  private readonly sendDir: number;
  private sendSeq = 0n;

  private readonly recvEncKey: Uint8Array;
  private readonly recvMacKey: Uint8Array;
  private readonly recvNonceBase: Uint8Array;
  private readonly recvDir: number;
  private recvSeq = 0n;

  private constructor(params: {
    domainTag: Uint8Array;
    sessionId: Uint8Array;
    sendEncKey: Uint8Array;
    sendMacKey: Uint8Array;
    sendNonceBase: Uint8Array;
    sendDir: number;
    recvEncKey: Uint8Array;
    recvMacKey: Uint8Array;
    recvNonceBase: Uint8Array;
    recvDir: number;
  }) {
    this.domainTag = params.domainTag;
    this.sessionId = params.sessionId;
    this.sendEncKey = params.sendEncKey;
    this.sendMacKey = params.sendMacKey;
    this.sendNonceBase = params.sendNonceBase;
    this.sendDir = params.sendDir;
    this.recvEncKey = params.recvEncKey;
    this.recvMacKey = params.recvMacKey;
    this.recvNonceBase = params.recvNonceBase;
    this.recvDir = params.recvDir;
  }

  static derive(
    role: SessionRole,
    sharedSecret: Uint8Array,
    transcriptHash: Uint8Array,
    hkdfInfo: Uint8Array = MOBILE_HKDF_INFO,
    domainTag: Uint8Array = MOBILE_FRAME_DOMAIN,
  ): MobileSessionCipher {
    const prk = hkdfExtract(transcriptHash, sharedSecret);
    const keyMaterial = hkdfExpand(prk, hkdfInfo, 168);

    const sessionId = keyMaterial.slice(0, 16);
    const c2sEnc = keyMaterial.slice(16, 48);
    const c2sMac = keyMaterial.slice(48, 80);
    const s2cEnc = keyMaterial.slice(80, 112);
    const s2cMac = keyMaterial.slice(112, 144);
    const c2sNonce = keyMaterial.slice(144, 156);
    const s2cNonce = keyMaterial.slice(156, 168);

    if (role === 'client') {
      return new MobileSessionCipher({
        domainTag,
        sessionId,
        sendEncKey: c2sEnc,
        sendMacKey: c2sMac,
        sendNonceBase: c2sNonce,
        sendDir: 0x01,
        recvEncKey: s2cEnc,
        recvMacKey: s2cMac,
        recvNonceBase: s2cNonce,
        recvDir: 0x02,
      });
    }
    return new MobileSessionCipher({
      domainTag,
      sessionId,
      sendEncKey: s2cEnc,
      sendMacKey: s2cMac,
      sendNonceBase: s2cNonce,
      sendDir: 0x02,
      recvEncKey: c2sEnc,
      recvMacKey: c2sMac,
      recvNonceBase: c2sNonce,
      recvDir: 0x01,
    });
  }

  private static frameNonce(base: Uint8Array, seq: bigint): Uint8Array {
    const nonce = new Uint8Array(base);
    const seqLe = u64ToLeBytes(seq);
    for (let i = 0; i < 8; i += 1) {
      nonce[4 + i] = nonce[4 + i]! ^ seqLe[i]!;
    }
    return nonce;
  }

  private computeTag(
    macKey: Uint8Array,
    dir: number,
    seq: bigint,
    ciphertext: Uint8Array,
  ): Uint8Array {
    const auth = concatBytes(
      this.domainTag,
      this.sessionId,
      new Uint8Array([dir]),
      u64ToBeBytes(seq),
      u32ToBeBytes(ciphertext.length),
      ciphertext,
    );
    return hmacSha256(macKey, auth);
  }

  encryptFrameBody(plaintext: Uint8Array): Uint8Array {
    if (plaintext.length > MAX_FRAME_PLAINTEXT_BYTES) {
      throw new Error('Encrypted frame exceeds 4 MiB limit.');
    }
    const seq = this.sendSeq;
    this.sendSeq += 1n;
    const nonce = MobileSessionCipher.frameNonce(this.sendNonceBase, seq);
    const ciphertext = chacha20Xor(this.sendEncKey, 1, nonce, plaintext);
    const tag = this.computeTag(this.sendMacKey, this.sendDir, seq, ciphertext);
    return concatBytes(u64ToBeBytes(seq), ciphertext, tag);
  }

  decryptFrameBody(body: Uint8Array): Uint8Array {
    if (body.length < FRAME_HEADER_OVERHEAD) {
      throw new Error('Truncated encrypted frame.');
    }
    const ctLen = body.length - FRAME_HEADER_OVERHEAD;
    if (ctLen > MAX_FRAME_PLAINTEXT_BYTES) {
      throw new Error('Encrypted frame exceeds size cap.');
    }
    const seq = u64FromBeBytes(body, 0);
    if (seq !== this.recvSeq) {
      throw new Error('Encrypted frame sequence mismatch (possible replay or reorder).');
    }
    const ciphertext = body.subarray(8, 8 + ctLen);
    const tag = body.subarray(8 + ctLen);
    const expectedTag = this.computeTag(this.recvMacKey, this.recvDir, seq, ciphertext);
    if (!constantTimeEqual(tag, expectedTag)) {
      throw new Error('Encrypted frame failed authentication.');
    }
    this.recvSeq += 1n;
    const nonce = MobileSessionCipher.frameNonce(this.recvNonceBase, seq);
    return chacha20Xor(this.recvEncKey, 1, nonce, ciphertext);
  }
}

// ---- Handshake Proof & Transcript Helpers (mirroring `src-tauri/src/mobile_gateway.rs`) ----

export function computeClientPairProof(
  normalizedCode: string,
  clientEphPub: string,
  clientNonce: string,
  phoneId: string,
  routeKind: string,
): string {
  const msg = `pair|${clientEphPub}|${clientNonce}|${phoneId}|${routeKind}`;
  return hexEncode(hmacSha256(utf8Encode(normalizedCode), utf8Encode(msg)));
}

export function computeClientSessionProof(
  deviceToken: string,
  clientEphPub: string,
  clientNonce: string,
  phoneId: string,
): string {
  const msg = `session|${clientEphPub}|${clientNonce}|${phoneId}`;
  return hexEncode(hmacSha256(utf8Encode(deviceToken), utf8Encode(msg)));
}

export function computeHandshakeTranscriptHash(params: {
  mode: 'pair' | 'session';
  phoneId: string;
  routeKind: string;
  clientEphPub: string;
  clientNonce: string;
  hostDeviceId: string;
  hostFingerprint: string;
  serverEphPub: string;
  serverNonce: string;
}): Uint8Array {
  const transcript = [
    MOBILE_PROTOCOL_VERSION,
    params.mode,
    params.phoneId,
    params.routeKind,
    params.clientEphPub,
    params.clientNonce,
    params.hostDeviceId,
    params.hostFingerprint,
    params.serverEphPub,
    params.serverNonce,
  ].join('|');
  return sha256Bytes(utf8Encode(transcript));
}

export function computeServerProof(authSecret: string, transcriptHash: Uint8Array): string {
  const msg = concatBytes(utf8Encode('server|'), transcriptHash);
  return hexEncode(hmacSha256(utf8Encode(authSecret), msg));
}
