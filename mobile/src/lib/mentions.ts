/**
 * Pure `@mention` helpers for M Bots Mobile Group Channels.
 */

export interface MentionCandidate {
  id: string;
  name: string;
}

const MENTION_TOKEN_RE = /(^|[\s(])@([A-Za-z][A-Za-z0-9_-]{0,31})/g;
const TRAILING_MENTION_RE = /(?:^|\s)@([A-Za-z0-9_-]{0,31})$/;

export function extractMentionNames(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  MENTION_TOKEN_RE.lastIndex = 0;
  while ((match = MENTION_TOKEN_RE.exec(text)) !== null) {
    const raw = match[2]?.trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      found.push(raw);
    }
  }
  return found;
}

export function getActiveMentionQuery(draft: string): string | null {
  const match = TRAILING_MENTION_RE.exec(draft);
  if (!match) return null;
  return (match[1] ?? '').toLowerCase();
}

export function filterMentionCandidates<T extends MentionCandidate>(
  draft: string,
  members: T[],
): T[] {
  const query = getActiveMentionQuery(draft);
  if (query === null) return members;
  if (!query) return members;
  return members.filter((m) => m.name.toLowerCase().startsWith(query));
}

export function insertMentionToken(draft: string, botName: string): string {
  const cleanName = botName.trim();
  if (!cleanName) return draft;
  const match = TRAILING_MENTION_RE.exec(draft);
  if (match) {
    const startIdx = match.index + (match[0].startsWith(' ') ? 1 : 0);
    return `${draft.slice(0, startIdx)}@${cleanName} `;
  }
  if (!draft.trim()) {
    return `@${cleanName} `;
  }
  const needsSpace = !/\s$/.test(draft);
  return `${draft}${needsSpace ? ' ' : ''}@${cleanName} `;
}
