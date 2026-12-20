import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

const WEB_STORAGE_PREFIX = 'mbots:setting:';

export function isTauriEnvironment(): boolean {
  try {
    return isTauri();
  } catch {
    return false;
  }
}

export async function getSetting(key: string): Promise<string | null> {
  if (isTauriEnvironment()) {
    return invoke<string | null>('get_setting', { key });
  }
  try {
    return window.localStorage.getItem(`${WEB_STORAGE_PREFIX}${key}`);
  } catch {
    return null;
  }
}

export async function setSetting(key: string, value: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('set_setting', { key, value });
    return;
  }
  try {
    window.localStorage.setItem(`${WEB_STORAGE_PREFIX}${key}`, value);
  } catch {
    // Ignore storage quota / privacy errors in browser fallback.
  }
}

export async function setSettingStrict(key: string, value: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('set_setting', { key, value });
    return;
  }
  window.localStorage.setItem(`${WEB_STORAGE_PREFIX}${key}`, value);
}

export function getBrowserSettingSync(key: string): string | null {
  try {
    return window.localStorage.getItem(`${WEB_STORAGE_PREFIX}${key}`);
  } catch {
    return null;
  }
}

/**
 * Synchronously writes a batch of browser localStorage settings with quota-safe rollback.
 * On failure, rollback runs in two reverse-ordered phases:
 * 1) Remove newly-created keys and shrink any keys that grew (monotonically freeing quota).
 * 2) Restore remaining keys back to their pre-call values (never exceeding initial usage).
 */
export function setBrowserSettingsStrictAtomicSync(
  entries: ReadonlyArray<readonly [string, string]>,
): void {
  const originalByKey = new Map<string, string | null>();
  for (const [key] of entries) {
    if (!originalByKey.has(key)) {
      originalByKey.set(key, window.localStorage.getItem(`${WEB_STORAGE_PREFIX}${key}`));
    }
  }
  const writtenOrder: string[] = [];
  const writtenValByKey = new Map<string, string>();
  try {
    for (const [key, value] of entries) {
      window.localStorage.setItem(`${WEB_STORAGE_PREFIX}${key}`, value);
      if (!writtenValByKey.has(key)) {
        writtenOrder.push(key);
      }
      writtenValByKey.set(key, value);
    }
  } catch (err) {
    // Phase 1 (reverse order): free newly created keys and shrink grown keys first so
    // restoring previously shortened keys in Phase 2 never exceeds the original quota.
    for (let i = writtenOrder.length - 1; i >= 0; i -= 1) {
      const key = writtenOrder[i]!;
      const oldVal = originalByKey.get(key) ?? null;
      const newVal = writtenValByKey.get(key) ?? '';
      if (oldVal === null) {
        try {
          window.localStorage.removeItem(`${WEB_STORAGE_PREFIX}${key}`);
        } catch {
          // Best-effort rollback.
        }
      } else if (oldVal.length < newVal.length) {
        try {
          window.localStorage.setItem(`${WEB_STORAGE_PREFIX}${key}`, oldVal);
        } catch {
          // Best-effort rollback.
        }
      }
    }
    // Phase 2 (reverse order): restore remaining keys whose original value was >= written length.
    for (let i = writtenOrder.length - 1; i >= 0; i -= 1) {
      const key = writtenOrder[i]!;
      const oldVal = originalByKey.get(key) ?? null;
      const newVal = writtenValByKey.get(key) ?? '';
      if (oldVal !== null && oldVal.length >= newVal.length) {
        try {
          window.localStorage.setItem(`${WEB_STORAGE_PREFIX}${key}`, oldVal);
        } catch {
          // Best-effort rollback.
        }
      }
    }
    throw err;
  }
}

export async function setSettingsStrictAtomic(
  entries: ReadonlyArray<readonly [string, string]>,
): Promise<void> {
  if (isTauriEnvironment()) {
    for (const [key, value] of entries) {
      await invoke<void>('set_setting', { key, value });
    }
    return;
  }
  setBrowserSettingsStrictAtomicSync(entries);
}

export async function showMainWindow(): Promise<void> {
  if (!isTauriEnvironment()) return;
  const win = getCurrentWindow();
  await win.show();
  try {
    await win.setFocus();
  } catch {
    // Window manager may refuse focus in headless or background runs.
  }
}

export async function reportReady(): Promise<number | null> {
  if (!isTauriEnvironment()) return null;
  return invoke<number>('report_ready');
}
