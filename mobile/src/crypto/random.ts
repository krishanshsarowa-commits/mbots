/**
 * Platform-safe cryptographically secure random byte generator:
 * - In React Native / Expo runtime: uses `expo-crypto`'s native OS CSPRNG (`SecureRandom` / `SecRandomCopyBytes`).
 * - In Node / Web / Vitest runtime: uses Web Crypto `globalThis.crypto.getRandomValues`.
 */

type ExpoCryptoModule = {
  getRandomBytes?: (byteCount: number) => Uint8Array;
};

let cachedExpoCrypto: ExpoCryptoModule | null | undefined;

function tryLoadExpoCrypto(): ExpoCryptoModule | null {
  if (cachedExpoCrypto !== undefined) return cachedExpoCrypto;
  try {
    // Only invoke require inside React Native / Hermes where expo-crypto native module exists.
    if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedExpoCrypto = require('expo-crypto') as ExpoCryptoModule;
      return cachedExpoCrypto;
    }
  } catch {
    // Fall through to Web Crypto API
  }
  cachedExpoCrypto = null;
  return null;
}

export function getSecureRandomBytes(length: number): Uint8Array {
  const expoCrypto = tryLoadExpoCrypto();
  if (expoCrypto?.getRandomBytes) {
    return new Uint8Array(expoCrypto.getRandomBytes(length));
  }
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(length);
    globalThis.crypto.getRandomValues(buf);
    return buf;
  }
  throw new Error('No cryptographically secure random source available on this device.');
}
