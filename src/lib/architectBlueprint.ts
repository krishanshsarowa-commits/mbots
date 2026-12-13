import { MAX_PINNED_MINIONS, type ArchitectProposal, type CliProviderId, type Minion, type ProposedCustomRole, type ProposedMinion, type Role } from './api';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { plainText } from './ownerText';

const BROWSER_ARCHITECT_LOOKS: ReadonlyArray<{
  characterId: MinionCharacterId;
  name: string;
  paletteId: MinionPaletteId;
}> = [
  { characterId: 'cobalt', name: 'Cobalt', paletteId: 'indigo' },
  { characterId: 'mochi', name: 'Mochi', paletteId: 'mint' },
  { characterId: 'bramble', name: 'Bramble', paletteId: 'amber' },
  { characterId: 'zinnia', name: 'Zinnia', paletteId: 'berry' },
  { characterId: 'kip', name: 'Kip', paletteId: 'teal' },
  { characterId: 'saffron', name: 'Saffron', paletteId: 'coral' },
  { characterId: 'fennel', name: 'Fennel', paletteId: 'slate' },
  { characterId: 'wren', name: 'Wren', paletteId: 'amber' },
  { characterId: 'clover', name: 'Clover', paletteId: 'mint' },
  { characterId: 'opal', name: 'Opal', paletteId: 'sky' },
  { characterId: 'tango', name: 'Tango', paletteId: 'berry' },
  { characterId: 'pebble', name: 'Pebble', paletteId: 'coral' },
];

export function buildBrowserBlueprint(
  db: { roles: Role[]; minions: Minion[] },
  description: string,
  teamSize: number,
  source: 'ai' | 'blueprint',
  providerId: CliProviderId | null,
  providerName: string | null,
): ArchitectProposal {
  const cleanDesc = description.trim();
  const lower = cleanDesc.toLowerCase();
  const count = Math.max(1, Math.min(10, teamSize));

  let domainLabel = 'business';
  let specialist: ProposedCustomRole = {
    name: 'Chief of Staff',
    purpose: 'Turns owner priorities into tidy weekly plans, drafts, and follow-ups',
    tone: 'violet',
    instructions:
      'You are the Chief of Staff for this business. Help the owner stay organized, clear their inbox faster, and follow through on top priorities.\n\nResponsibilities:\n- Turn rough notes into crisp weekly action plans.\n- Draft internal memos, checklists, and decision summaries.\n\nAlways ask the owner before:\n- Contacting anyone outside the business or committing to spend.',
  };
  let roleOrder: string[] = ['ceo', 'custom', 'ops', 'cfo', 'sales', 'marketing', 'support'];

  if (lower.includes('saas') || lower.includes('software') || /\bapps?\b/.test(lower) || lower.includes('startup')) {
    domainLabel = 'software business';
    specialist = {
      name: 'Product Strategist',
      purpose: 'Shapes the roadmap, customer feedback, and launch priorities',
      tone: 'violet',
      instructions:
        'You are the Product Strategist for this software business. Turn customer feedback into focused roadmap priorities and clear launch checklists.\n\nAlways ask the owner before:\n- Promising dates or pricing to customers.',
    };
    roleOrder = ['ceo', 'custom', 'sales', 'marketing', 'support', 'cfo', 'analyst'];
  } else if (lower.includes('agency') || lower.includes('consult') || lower.includes('client') || lower.includes('studio')) {
    domainLabel = 'client services agency';
    specialist = {
      name: 'Client Success Lead',
      purpose: 'Keeps client onboarding, weekly updates, and renewals running smoothly',
      tone: 'teal',
      instructions:
        'You are the Client Success Lead for this agency. Draft crisp weekly client updates, smooth onboarding checklists, and renewal prep notes.\n\nAlways ask the owner before:\n- Sending emails or scope changes directly to clients.',
    };
    roleOrder = ['ceo', 'sales', 'custom', 'ops', 'cfo', 'marketing', 'hr'];
  } else if (
    lower.includes('shop') ||
    lower.includes('store') ||
    lower.includes('ecommerce') ||
    lower.includes('product') || lower.includes('e-commerce')
  ) {
    domainLabel = 'e-commerce store';
    specialist = {
      name: 'Store Merchandiser',
      purpose: 'Improves product listings, bundles, inventory plans, and conversion',
      tone: 'rose',
      instructions:
        'You are the Store Merchandiser for this online store. Improve product copy, bundle offers, and reorder timing.\n\nAlways ask the owner before:\n- Changing live prices, discounts, or supplier orders.',
    };
    roleOrder = ['marketing', 'custom', 'support', 'cfo', 'ops', 'analyst', 'ceo'];
  } else if (
    lower.includes('local') ||
    lower.includes('clinic') ||
    lower.includes('salon') ||
    lower.includes('restaurant') ||
    lower.includes('bakery') || lower.includes('repair') || lower.includes('service')
  ) {
    domainLabel = 'local service business';
    specialist = {
      name: 'Booking & Front Desk',
      purpose: 'Organizes inquiries, appointment follow-ups, reviews, and scheduling',
      tone: 'sky',
      instructions:
        'You are the Booking & Front Desk coordinator. Draft warm quote replies, appointment reminders, and customer review follow-ups.\n\nAlways ask the owner before:\n- Confirming bookings or messaging customers directly.',
    };
    roleOrder = ['custom', 'ops', 'marketing', 'cfo', 'support', 'sales', 'ceo'];
  } else if (['creator', 'newsletter', 'youtube', 'podcast', 'media'].some((word) => lower.includes(word))) {
    domainLabel = 'creator business';
    specialist = {
      name: 'Content Producer',
      purpose: 'Plans stories, publishing schedules and sponsor updates',
      tone: 'rose',
      instructions: 'Turn ideas into outlines and drafts. Ask the owner before publishing or contacting sponsors.',
    };
    roleOrder = ['custom', 'marketing', 'sales', 'ops', 'cfo', 'analyst', 'ceo'];
  }

  const slots = Math.max(0, MAX_PINNED_MINIONS - db.minions.filter((m) => m.pinnedAt !== null).length);
  const existingRoleIds = new Set(db.minions.map((m) => m.roleId));
  const usedNames = new Set(db.minions.map((m) => m.name.toLowerCase()));
  const existingChars = new Set(db.minions.map((m) => m.characterId));
  const characterPool = [
    ...BROWSER_ARCHITECT_LOOKS.filter((look) => !existingChars.has(look.characterId)),
    ...BROWSER_ARCHITECT_LOOKS.filter((look) => existingChars.has(look.characterId)),
  ];
  const specialistId = db.roles.find((r) =>
    plainText(r.name).trim().toLowerCase() === specialist.name.toLowerCase(),
  )?.id ?? 'custom';
  const prioritized = Array.from(new Set([
    ...roleOrder.map((id) => id === 'custom' ? specialistId : id),
    ...db.roles.map((role) => role.id),
  ])).filter((id) => id === 'custom' || db.roles.some((r) => r.id === id))
    .sort((a, b) => Number(existingRoleIds.has(a)) - Number(existingRoleIds.has(b)));

  const minions: ProposedMinion[] = [];
  for (let i = 0; i < Math.min(count, prioritized.length); i += 1) {
    const slot = prioritized[i]!;
    const look = characterPool[i % characterPool.length]!;
    let name = look.name;
    let suffix = 2;
    while (usedNames.has(name.toLowerCase())) {
      name = `${look.name} ${suffix}`;
      suffix += 1;
    }
    usedNames.add(name.toLowerCase());

    if (slot === 'custom') {
      minions.push({
        id: `prop-${i + 1}`,
        name,
        characterId: look.characterId,
        paletteId: look.paletteId,
        existingRoleId: null,
        customRole: specialist,
        roleName: specialist.name,
        roleTone: specialist.tone,
        rolePurpose: specialist.purpose,
        rationale: specialist.purpose + '.',
        instructions: specialist.instructions,
        recommendedPin: i < slots,
      });
    } else {
      const role = db.roles.find((r) => r.id === slot);
      if (!role) continue;
      minions.push({
        id: `prop-${i + 1}`,
        name,
        characterId: look.characterId,
        paletteId: look.paletteId,
        existingRoleId: role.id,
        customRole: null,
        roleName: plainText(role.name),
        roleTone: role.tone,
        rolePurpose: plainText(role.purpose),
        rationale: `${plainText(role.purpose).trim().replace(/\.+$/, '')}.`,
        instructions: Array.from(plainText(role.instructions)).slice(0, 8000).join(''),
        recommendedPin: i < slots,
      });
    }
  }

  return {
    source,
    providerId,
    providerName,
    summary: 'These ' + minions.length + ' teammates can share the day-to-day work of your ' + domainLabel + '.',
    businessBrief: `- About our business: ${cleanDesc}\n- Working style: Keep updates concise and always confirm before spending money or contacting customers.`,
    minions,
  };
}
