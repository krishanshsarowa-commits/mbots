/**
 * Android Keystore / iOS Keychain vault for M Bots Mobile (`expo-secure-store`).
 *
 * Security invariant (D-M5):
 * - Long-lived device session tokens live EXCLUSIVELY in OS-encrypted SecureStore.
 * - Never written to SQLite, AsyncStorage, or logs.
 * - Zero desktop secrets (provider API keys, Connected App OAuth, browser cookies,
 *   Telegram/WhatsApp/Voice tokens) are ever stored on the phone.
 */

import { hexEncode } from '../crypto/e2ee';
import { getSecureRandomBytes } from '../crypto/random';

export interface SecureKeyValueBackend {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const PHONE_ID_KEY = 'mbots_mobile_phone_id';
const TOKEN_PREFIX = 'mbots_tok_';

function sanitizeKeySegment(raw: string): string {
  // expo-secure-store keys allow alphanumeric, '.', '-', and '_' only.
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

function tokenKeyForHost(hostDeviceId: string): string {
  return `${TOKEN_PREFIX}${sanitizeKeySegment(hostDeviceId)}`;
}

let cachedNativeBackend: SecureKeyValueBackend | null | undefined;

function getNativeSecureStore(): SecureKeyValueBackend {
  if (cachedNativeBackend) return cachedNativeBackend;
  if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const SecureStore = require('expo-secure-store') as SecureKeyValueBackend;
    cachedNativeBackend = SecureStore;
    return SecureStore;
  }
  const mem = new Map<string, string>();
  cachedNativeBackend = {
    async getItemAsync(key: string) {
      return mem.get(key) ?? null;
    },
    async setItemAsync(key: string, value: string) {
      mem.set(key, value);
    },
    async deleteItemAsync(key: string) {
      mem.delete(key);
    },
  };
  return cachedNativeBackend;
}

export class TokenVault {
  private readonly backend: SecureKeyValueBackend;

  constructor(backend?: SecureKeyValueBackend) {
    this.backend = backend ?? getNativeSecureStore();
  }

  async getOrCreatePhoneId(): Promise<string> {
    const existing = await this.backend.getItemAsync(PHONE_ID_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing.trim();
    }
    const generated = `mphone-${hexEncode(getSecureRandomBytes(12))}`;
    await this.backend.setItemAsync(PHONE_ID_KEY, generated);
    return generated;
  }

  async saveDeviceToken(hostDeviceId: string, deviceToken: string): Promise<void> {
    await this.backend.setItemAsync(tokenKeyForHost(hostDeviceId), deviceToken);
  }

  async getDeviceToken(hostDeviceId: string): Promise<string | null> {
    return this.backend.getItemAsync(tokenKeyForHost(hostDeviceId));
  }

  async deleteDeviceToken(hostDeviceId: string): Promise<void> {
    await this.backend.deleteItemAsync(tokenKeyForHost(hostDeviceId));
  }
}

export const defaultTokenVault = new TokenVault();
