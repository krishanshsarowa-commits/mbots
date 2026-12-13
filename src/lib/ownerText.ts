// Keep workspace implementation details out of owner-facing text.
export function ownerText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/<!--\s*mbots:header:start\s*-->[\s\S]*?<!--\s*mbots:header:end\s*-->/gi, '')
    .replace(/<!--\s*mbots:header:(?:start|end)\s*-->/gi, '')
    .replace(/\bagents\.md\b/gi, 'instructions')
    .replace(/\bmemory\.md\b/gi, 'memory')
    .replace(/\brun-log\.md\b/gi, 'activity log')
    .replace(/\bminion\.json\b/gi, 'minion details')
    .replace(/\.\.[/\\]/g, '')
    .replace(/\.(?:md|json)\b/gi, '')
    .replace(/\bjson\b/gi, 'details')
    .replace(/\bcli\b/gi, 'AI tool')
    .replace(/\bslug\b/gi, 'name')
    .replace(/\bdag\b/gi, 'reporting structure')
    .replace(/\[\[\s*delegate[\s\S]*?(?:\[\[\s*\/\s*delegate\s*\]\]|$)/gi, '')
    .replace(/\[\[\s*\/\s*delegate[^\]]*(?:\]\]|$)/gi, '');
}

export function plainText(raw: string): string {
  return ownerText(raw)
    .replace(/^[ \t]*#+[ \t]*/gm, '')
    .replace(/\*\*(Role|Purpose):\*\*/gi, '$1:');
}

const memoryTitle = /^# Memory — [^\n]*\n+/i;

export function memoryNotes(raw: string): string {
  const notes = raw.replace(/\r\n/g, '\n').replace(memoryTitle, '');
  if (notes.trim() === '## About the business\n\n## Ongoing work\n\n## Things to remember') return '';
  return plainText(notes);
}

// Editing a note must not rewrite unrelated headings or file references that
// the minion relies on. Only restore a line when its display text is unambiguous.
export function applyPlainEdits(raw: string, draft: string, memory = false): string {
  const original = raw.replace(/\r\n/g, '\n');
  const title = memory ? original.match(memoryTitle)?.[0] ?? '' : '';
  if (memory && !memoryNotes(original)) return title + draft;
  const lines = new Map<string, string | null>();
  for (const line of original.slice(title.length).split('\n')) {
    if (!line.trim()) continue;
    const visible = plainText(line);
    lines.set(visible, lines.has(visible) && lines.get(visible) !== line ? null : line);
  }
  return title + draft.split('\n').map((line) => lines.get(line) ?? line).join('\n');
}

// Cut on a word boundary without splitting a Unicode character.
export function wordPreview(raw: string, limit: number): string {
  const text = plainText(raw).replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  const chars = Array.from(text.slice(0, limit * 2 + 2));
  if (chars.length <= limit) return text;
  const head = chars.slice(0, limit - 1).join('');
  const end = head.lastIndexOf(' ');
  return (end > 0 && chars[limit - 1] !== ' ' ? head.slice(0, end) : head.trimEnd()) + '…';
}
