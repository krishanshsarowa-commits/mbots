/**
 * Bucket B9 M.08 — Android Share-to-M-Bots (`#8`) JS Bridge & Payload Helpers.
 */

import type {
  MobileAttachmentInput,
  MobileSharePayload,
} from '../../../shared/mobile-protocol';

const MAX_SHARE_ATTACHMENTS = 3;

export function parseRawSharePayload(raw: string | null | undefined): MobileSharePayload | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<MobileSharePayload>;
    const subject = typeof parsed.subject === 'string' ? parsed.subject.trim().slice(0, 240) : '';
    const text = typeof parsed.text === 'string' ? parsed.text.trim().slice(0, 16384) : '';
    const rawAttachments = Array.isArray(parsed.attachments) ? parsed.attachments : [];
    const attachments: MobileAttachmentInput[] = [];
    for (const item of rawAttachments.slice(0, MAX_SHARE_ATTACHMENTS)) {
      if (
        item &&
        typeof item.name === 'string' &&
        typeof item.mimeType === 'string' &&
        typeof item.dataBase64 === 'string' &&
        item.dataBase64.length > 0
      ) {
        attachments.push({
          name: item.name.trim().slice(0, 72) || 'attachment',
          mimeType: item.mimeType.trim() || 'application/octet-stream',
          dataBase64: item.dataBase64,
        });
      }
    }
    if (!subject && !text && attachments.length === 0) {
      return null;
    }
    return {
      subject,
      text,
      attachments,
      receivedAt: typeof parsed.receivedAt === 'number' ? parsed.receivedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function parseShareDeepLink(url: string | null | undefined): MobileSharePayload | null {
  if (!url || !url.startsWith('mbots-mobile://share')) return null;
  try {
    const parsed = new URL(url);
    const subject = (parsed.searchParams.get('subject') ?? '').trim().slice(0, 240);
    const text = (parsed.searchParams.get('text') ?? '').trim().slice(0, 16384);
    if (!subject && !text) return null;
    return {
      subject,
      text,
      attachments: [],
      receivedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

export function composeSharedMessageContent(
  payload: Pick<MobileSharePayload, 'subject' | 'text' | 'attachments'>,
  userNote: string,
): string {
  const parts: string[] = [];
  const note = userNote.trim();
  const subject = payload.subject.trim();
  const text = payload.text.trim();
  if (note) parts.push(note);
  if (subject && (!text || !text.toLowerCase().startsWith(subject.toLowerCase()))) {
    parts.push(`Shared: ${subject}`);
  }
  if (text) parts.push(text);
  if (parts.length === 0 && payload.attachments.length > 0) {
    parts.push(
      `Shared ${payload.attachments.length} file${payload.attachments.length === 1 ? '' : 's'} from Android.`,
    );
  }
  return parts.join('\n\n').trim();
}

export function estimateBase64Bytes(b64: string): number {
  const clean = b64.replace(/=+$/, '');
  return Math.floor((clean.length * 3) / 4);
}

interface NativeShareModule {
  getPendingShare?: () => Promise<string | null>;
  clearPendingShare?: () => Promise<boolean>;
}

function getNativeShareModule(): NativeShareModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      Platform?: { OS?: string };
      NativeModules?: { MbotsShareIntent?: NativeShareModule };
    };
    if (rn.Platform?.OS !== 'android') return null;
    return rn.NativeModules?.MbotsShareIntent ?? null;
  } catch {
    return null;
  }
}

export async function getPendingShareIntent(): Promise<MobileSharePayload | null> {
  const mod = getNativeShareModule();
  if (!mod?.getPendingShare) return null;
  try {
    const raw = await mod.getPendingShare();
    return parseRawSharePayload(raw);
  } catch {
    return null;
  }
}

export async function clearPendingShareIntent(): Promise<void> {
  const mod = getNativeShareModule();
  if (!mod?.clearPendingShare) return;
  try {
    await mod.clearPendingShare();
  } catch {
    // Ignore
  }
}

export function subscribeShareIntents(
  listener: (payload: MobileSharePayload) => void,
): () => void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      Platform?: { OS?: string };
      DeviceEventEmitter?: {
        addListener: (
          event: string,
          cb: (raw: string) => void,
        ) => { remove: () => void };
      };
    };
    if (rn.Platform?.OS !== 'android' || !rn.DeviceEventEmitter) {
      return () => {};
    }
    const sub = rn.DeviceEventEmitter.addListener('mbots:shareIntent', (raw: string) => {
      const parsed = parseRawSharePayload(raw);
      if (parsed) listener(parsed);
    });
    return () => sub.remove();
  } catch {
    return () => {};
  }
}
