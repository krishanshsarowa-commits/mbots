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
