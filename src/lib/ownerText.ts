// Keep workspace implementation details out of owner-facing text.
export function ownerText(raw: string): string {
  return raw
    .replace(/<!--\s*mbots:header:start\s*-->[\s\S]*?<!--\s*mbots:header:end\s*-->/gi, '')
    .replace(/<!--\s*mbots:header:(?:start|end)\s*-->/gi, '')
    .replace(/\bagents\.md\b/gi, 'instructions')
    .replace(/\bmemory\.md\b/gi, 'memory')
    .replace(/\brun-log\.md\b/gi, 'activity log')
    .replace(/\bminion\.json\b/gi, 'minion details');
}

export function plainText(raw: string): string {
  return ownerText(raw)
    .replace(/^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/gm, '')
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
