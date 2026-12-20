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

export async function setSettingsStrictAtomic(
  entries: ReadonlyArray<readonly [string, string]>,
): Promise<void> {
  if (isTauriEnvironment()) {
    for (const [key, value] of entries) {
      await invoke<void>('set_setting', { key, value });
    }
    return;
  }
  const previous: Array<[string, string | null]> = entries.map(([key]) => [
    key,
    window.localStorage.getItem(`${WEB_STORAGE_PREFIX}${key}`),
  ]);
  try {
    for (const [key, value] of entries) {
      window.localStorage.setItem(`${WEB_STORAGE_PREFIX}${key}`, value);
    }
  } catch (err) {
    for (const [key, oldVal] of previous) {
      try {
        if (oldVal === null) {
          window.localStorage.removeItem(`${WEB_STORAGE_PREFIX}${key}`);
        } else {
          window.localStorage.setItem(`${WEB_STORAGE_PREFIX}${key}`, oldVal);
        }
      } catch {
        // Best-effort rollback if storage remains unavailable.
      }
    }
    throw err;
  }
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
