import {
  MINION_CHARACTERS,
  MINION_PALETTE_IDS,
  type MinionCharacterId,
  type MinionPaletteId,
} from '../minions';
import type { AvatarGroupMember, AvatarStatus, RoleTone } from '../ui';

/**
 * Placeholder data for Bucket B0 (Foundation).
 * Isolated in src/dev/placeholder.ts so Bucket B1 can remove it cleanly
 * when real minions and chats arrive.
 */

export interface PlaceholderPinnedMinion {
  id: string;
  name: string;
  role: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  status?: AvatarStatus;
}

export interface PlaceholderDirectChat {
  id: string;
  kind: 'direct';
  name: string;
  role: string;
  roleTone: RoleTone;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  status?: AvatarStatus;
  preview: string;
  time: string;
}

export interface PlaceholderGroupChat {
  id: string;
  kind: 'group';
  name: string;
  role: string;
  roleTone: RoleTone;
  members: readonly AvatarGroupMember[];
  preview: string;
  time: string;
}

export type PlaceholderChatRow = PlaceholderDirectChat | PlaceholderGroupChat;

export const PLACEHOLDER_PINNED: readonly PlaceholderPinnedMinion[] = [
  {
    id: 'pin-cobalt',
    name: 'Cobalt',
    role: 'CEO',
    characterId: 'cobalt',
    paletteId: 'indigo',
    status: 'online',
  },
  {
    id: 'pin-mochi',
    name: 'Mochi',
    role: 'CFO',
    characterId: 'mochi',
    paletteId: 'mint',
  },
  {
    id: 'pin-saffron',
    name: 'Saffron',
    role: 'Sales',
    characterId: 'saffron',
    paletteId: 'coral',
  },
];

interface DirectTemplate {
  role: string;
  tone: RoleTone;
  preview: string;
}

const DIRECT_TEMPLATES: readonly DirectTemplate[] = [
  {
    role: 'CEO',
    tone: 'accent',
    preview: 'Drafted the Q3 company priorities memo for your review.',
  },
  {
    role: 'CFO',
    tone: 'emerald',
    preview: 'Cash runway updated to 14.2 months after Stripe settlement.',
  },
  {
    role: 'Sales',
    tone: 'amber',
    preview: 'Followed up with 4 warm leads from yesterday’s demo call.',
  },
  {
    role: 'Marketing',
    tone: 'rose',
    preview: 'Scheduled three product launch posts and refreshed landing copy.',
  },
  {
    role: 'Ops',
    tone: 'neutral',
    preview: 'Vendor renewal checklist is ready; two contracts need signatures.',
  },
  {
    role: 'Support',
    tone: 'emerald',
    preview: 'Cleared 11 inbox tickets — average response time under 4 minutes.',
  },
  {
    role: 'HR',
    tone: 'accent',
    preview: 'Compiled shortlist of 5 part-time designers for Friday interviews.',
  },
  {
    role: 'Analyst',
    tone: 'neutral',
    preview: 'Weekly cohort retention rose 3.4% compared to last month.',
  },
  {
    role: 'Legal',
    tone: 'amber',
    preview: 'Flagged two clauses in the partner NDA before you sign.',
  },
  {
    role: 'Product',
    tone: 'accent',
    preview: 'Grouped customer feedback into three quick onboarding wins.',
  },
];

interface GroupTemplate {
  index: number;
  name: string;
  role: string;
  preview: string;
  members: readonly AvatarGroupMember[];
}

const GROUP_TEMPLATES: readonly GroupTemplate[] = [
  {
    index: 1,
    name: 'Leadership Huddle',
    role: 'Channel',
    preview: '@Cobalt: Monday briefing is locked; Mochi added margin targets.',
    members: [
      { characterId: 'cobalt', paletteId: 'indigo', name: 'Cobalt' },
      { characterId: 'mochi', paletteId: 'mint', name: 'Mochi' },
      { characterId: 'saffron', paletteId: 'coral', name: 'Saffron' },
    ],
  },
  {
    index: 5,
    name: 'Revenue Desk',
    role: 'Channel',
    preview: '@Saffron: Enterprise proposal sent to Northwind Supply.',
    members: [
      { characterId: 'saffron', paletteId: 'coral', name: 'Saffron' },
      { characterId: 'tango', paletteId: 'berry', name: 'Tango' },
      { characterId: 'opal', paletteId: 'indigo', name: 'Opal' },
    ],
  },
  {
    index: 11,
    name: 'Launch Crew',
    role: 'Channel',
    preview: '@Zinnia: Assets exported and changelog copy approved.',
    members: [
      { characterId: 'zinnia', paletteId: 'teal', name: 'Zinnia' },
      { characterId: 'kip', paletteId: 'sky', name: 'Kip' },
    ],
  },
  {
    index: 19,
    name: 'Monthly Close',
    role: 'Channel',
    preview: '@Mochi: Reconciled invoices and flagged 2 overdue accounts.',
    members: [
      { characterId: 'mochi', paletteId: 'mint', name: 'Mochi' },
      { characterId: 'fennel', paletteId: 'slate', name: 'Fennel' },
      { characterId: 'bramble', paletteId: 'amber', name: 'Bramble' },
    ],
  },
  {
    index: 29,
    name: 'Customer Pulse',
    role: 'Channel',
    preview: '@Clover: Summarized 28 support threads into top 3 requests.',
    members: [
      { characterId: 'clover', paletteId: 'mint', name: 'Clover' },
      { characterId: 'pebble', paletteId: 'coral', name: 'Pebble' },
    ],
  },
  {
    index: 40,
    name: 'Ops Standup',
    role: 'Channel',
    preview: '@Wren: Shipping labels batched and inventory alerts clear.',
    members: [
      { characterId: 'wren', paletteId: 'amber', name: 'Wren' },
      { characterId: 'cobalt', paletteId: 'sky', name: 'Cobalt' },
      { characterId: 'fennel', paletteId: 'teal', name: 'Fennel' },
    ],
  },
];

const GROUP_BY_INDEX = new Map<number, GroupTemplate>(
  GROUP_TEMPLATES.map((group) => [group.index, group]),
);

function formatPlaceholderTime(index: number): string {
  if (index === 0) return 'now';
  if (index < 6) return `${index * 4}m`;
  if (index < 16) return `${index - 4}h`;
  if (index < 24) return 'Yesterday';
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  if (index < 38) {
    return days[index % days.length] ?? 'Mon';
  }
  const dayOfMonth = Math.max(1, 28 - (index - 38));
  return `Nov ${dayOfMonth}`;
}

const PLACEHOLDER_SUFFIXES = ['', ' · HQ', ' · East', ' · West', ' · Lab'];

export function generatePlaceholderChats(count = 50): PlaceholderChatRow[] {
  const rows: PlaceholderChatRow[] = [];

  for (let i = 0; i < count; i += 1) {
    const groupTemplate = GROUP_BY_INDEX.get(i);
    if (groupTemplate) {
      rows.push({
        id: `placeholder-group-${i + 1}`,
        kind: 'group',
        name: groupTemplate.name,
        role: groupTemplate.role,
        roleTone: 'accent',
        members: groupTemplate.members,
        preview: groupTemplate.preview,
        time: formatPlaceholderTime(i),
      });
      continue;
    }

    const character = MINION_CHARACTERS[i % MINION_CHARACTERS.length]!;
    const cycle = Math.floor(i / MINION_CHARACTERS.length);
    const paletteId: MinionPaletteId =
      cycle === 0
        ? character.defaultPalette
        : (MINION_PALETTE_IDS[(i + cycle * 3) % MINION_PALETTE_IDS.length] ??
          character.defaultPalette);
    const template = DIRECT_TEMPLATES[i % DIRECT_TEMPLATES.length]!;
    const suffix = PLACEHOLDER_SUFFIXES[cycle % PLACEHOLDER_SUFFIXES.length] ?? '';

    rows.push({
      id: `placeholder-chat-${i + 1}`,
      kind: 'direct',
      name: `${character.name}${suffix}`,
      role: template.role,
      roleTone: template.tone,
      characterId: character.id,
      paletteId,
      status: i === 0 ? 'online' : i === 3 ? 'busy' : undefined,
      preview: template.preview,
      time: formatPlaceholderTime(i),
    });
  }

  return rows;
}
