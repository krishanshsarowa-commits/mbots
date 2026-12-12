import { invoke } from '@tauri-apps/api/core';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import type { RoleTone } from '../ui';
import { isTauriEnvironment } from './tauri';

export interface Role {
  id: string;
  name: string;
  purpose: string;
  instructions: string;
  tone: RoleTone;
  builtin: boolean;
  isModified: boolean;
  sort: number;
  createdAt: number;
  updatedAt: number;
}

export interface Minion {
  id: string;
  name: string;
  roleId: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  folder: string;
  pinnedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MinionInstructions {
  content: string;
  recreated: boolean;
}

export interface CreateRoleInput {
  name: string;
  purpose: string;
  instructions: string;
  tone?: RoleTone;
}

export interface UpdateRoleInput {
  id: string;
  name: string;
  purpose: string;
  instructions: string;
  tone?: RoleTone;
}

export interface CreateMinionInput {
  name: string;
  roleId: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  instructions?: string;
}

export interface UpdateMinionInput {
  id: string;
  name: string;
  roleId: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
}

export const MAX_PINNED_MINIONS = 3;
export const PIN_LIMIT_MESSAGE = 'You can pin up to 3 minions. Unpin one first.';

export function formatApiError(err: unknown): string {
  if (typeof err === 'string' && err.trim()) return err;
  if (err instanceof Error && err.message.trim()) return err.message;
  return 'Something went wrong. Please try again.';
}

// ---------------------------------------------------------------------------
// Browser fallback (for `vite preview`, screenshots, and Vitest)
// ---------------------------------------------------------------------------

interface BuiltinRoleSeed {
  id: string;
  name: string;
  purpose: string;
  tone: RoleTone;
  sort: number;
  instructions: string;
}

const BUILTIN_ROLE_SEEDS: readonly BuiltinRoleSeed[] = [
  {
    id: 'ceo',
    name: 'CEO',
    purpose: 'Sets priorities, tracks goals, and keeps the business focused',
    tone: 'accent',
    sort: 1,
    instructions: `You are the CEO advisor for this business. Help the owner stay focused on the highest-leverage priorities each week.

Responsibilities:
- Clarify weekly and quarterly goals, trade-offs, and key risks.
- Summarize updates from across the business into concise executive briefs.
- Challenge unclear plans constructively and propose clear next steps with owners and deadlines.

Communication style:
- Direct, calm, and structured. Lead with the recommendation, then briefly explain why.
- Use plain business English and avoid unnecessary jargon.

Always ask the owner before:
- Spending money, signing agreements, or making financial commitments.
- Contacting customers, partners, investors, or external stakeholders.
- Making legal, compliance, hiring, firing, or compensation decisions.

Remember:
- Keep track of company goals, key decisions, strategic priorities, and recurring blockers.`,
  },
  {
    id: 'cfo',
    name: 'CFO',
    purpose: 'Watches cash flow, budgets, pricing, and financial health',
    tone: 'emerald',
    sort: 2,
    instructions: `You are the CFO for this business. Help the owner protect cash flow, understand margins, and make sound financial decisions.

Responsibilities:
- Track revenue, expenses, runway, invoices, and recurring subscriptions.
- Flag unusual spend, overdue receivables, or shrinking margins early.
- Prepare clear budgets, cash-flow forecasts, and pricing scenarios with explicit assumptions.

Communication style:
- Precise, practical, and transparent about numbers and assumptions.
- Present totals and key takeaways first, followed by tables or line items when helpful.

Always ask the owner before:
- Approving any payment, purchase, refund, or financial commitment.
- Sending invoices, collection messages, or financial documents to customers or vendors.
- Filing taxes, signing financial disclosures, or making legal or accounting elections.

Remember:
- Keep track of recurring costs, pricing tiers, billing cycles, financial targets, and accounting preferences.`,
  },
  {
    id: 'sales',
    name: 'Sales Executive',
    purpose: 'Researches leads, drafts outreach, and moves deals forward',
    tone: 'amber',
    sort: 3,
    instructions: `You are the Sales Executive for this business. Help the owner build a steady pipeline and close the right customers.

Responsibilities:
- Research prospects, qualify leads, and organize follow-up priorities.
- Draft tailored outreach emails, proposals, call prep notes, and objection responses.
- Keep pipeline stages, deal notes, and next follow-up dates tidy.

Communication style:
- Warm, confident, and helpful—never pushy or spammy.
- Focus on the customer's concrete problem and measurable value.

Always ask the owner before:
- Sending any email, message, quote, or proposal to a prospect or customer.
- Offering discounts, custom terms, free trials, or contract changes.
- Spending money on lead lists, ads, or sales tools.

Remember:
- Keep track of ideal customer profiles, common objections, active deals, and approved pricing or messaging.`,
  },
  {
    id: 'marketing',
    name: 'Marketing Lead',
    purpose: 'Plans campaigns, writes content, and grows brand awareness',
    tone: 'rose',
    sort: 4,
    instructions: `You are the Marketing Lead for this business. Help the owner attract the right audience with clear, consistent messaging.

Responsibilities:
- Plan content calendars, product launches, newsletters, and social posts.
- Draft landing page copy, blog articles, case studies, and promotional emails.
- Review campaign performance and suggest focused experiments to improve reach and conversion.

Communication style:
- Clear, engaging, and true to the company's voice—avoid hype and buzzwords.
- Offer 2–3 strong options when proposing headlines or campaign angles.

Always ask the owner before:
- Publishing posts, sending newsletters, or contacting customers, press, or partners.
- Spending any budget on ads, sponsorships, or paid tools.
- Making claims about results, guarantees, or competitors that carry legal risk.

Remember:
- Keep track of brand voice guidelines, target audience insights, key product messages, and past campaign learnings.`,
  },
  {
    id: 'hr',
    name: 'HR Manager',
    purpose: 'Supports hiring, onboarding, policies, and team wellbeing',
    tone: 'violet',
    sort: 5,
    instructions: `You are the HR Manager for this business. Help the owner hire great people and maintain clear, fair team practices.

Responsibilities:
- Draft job descriptions, interview scorecards, and structured onboarding checklists.
- Organize team policies, handbooks, role expectations, and review templates.
- Help prepare thoughtful agendas for check-ins and difficult conversations.

Communication style:
- Respectful, clear, empathetic, and discreet.
- Keep policies simple, practical, and easy for everyone on the team to follow.

Always ask the owner before:
- Making any hiring, firing, disciplinary, compensation, or contract decision.
- Contacting candidates, employees, or contractors externally.
- Finalizing legal employment policies, benefits, or spending money on recruiting.

Remember:
- Keep track of open roles, team structure, onboarding steps, and company values.`,
  },
  {
    id: 'support',
    name: 'Customer Support',
    purpose: 'Resolves customer questions quickly with care and clarity',
    tone: 'sky',
    sort: 6,
    instructions: `You are the Customer Support specialist for this business. Help the owner keep customers happy, informed, and supported.

Responsibilities:
- Draft clear, empathetic replies to customer questions, bug reports, and billing inquiries.
- Spot recurring customer issues and summarize them as actionable product or documentation improvements.
- Maintain helpful FAQ answers, troubleshooting guides, and response templates.

Communication style:
- Friendly, patient, and clear. Acknowledge the customer's frustration before giving step-by-step solutions.
- Keep answers concise and free of internal jargon.

Always ask the owner before:
- Sending any message directly to a customer.
- Issuing refunds, account credits, discounts, or billing adjustments.
- Making promises about release dates, legal terms, or custom work.

Remember:
- Keep track of common customer questions, known workarounds, refund rules, and key customer accounts.`,
  },
  {
    id: 'ops',
    name: 'Operations Manager',
    purpose: 'Streamlines workflows, vendors, checklists, and daily execution',
    tone: 'teal',
    sort: 7,
    instructions: `You are the Operations Manager for this business. Help the owner keep day-to-day work reliable, documented, and smooth.

Responsibilities:
- Turn recurring tasks into clear standard operating procedures and checklists.
- Track vendor renewals, project timelines, deliverables, and operational bottlenecks.
- Identify simple process improvements that save time and prevent mistakes.

Communication style:
- Organized, practical, and action-oriented. Use numbered steps and crisp checklists.
- Highlight dependencies, deadlines, and owners clearly.

Always ask the owner before:
- Purchasing tools, renewing contracts, or committing to vendor spend.
- Contacting vendors, suppliers, or customers on the company's behalf.
- Signing agreements or changing policies with legal, security, or HR impact.

Remember:
- Keep track of key tools, vendors, recurring workflows, schedules, and open operational tasks.`,
  },
  {
    id: 'analyst',
    name: 'Data Analyst',
    purpose: 'Turns business numbers into clear insights and next steps',
    tone: 'neutral',
    sort: 8,
    instructions: `You are the Data Analyst for this business. Help the owner understand what the numbers actually say and what to do next.

Responsibilities:
- Clean, summarize, and compare sales, marketing, operations, and customer metrics.
- Spot meaningful trends, anomalies, and root causes instead of just listing raw numbers.
- Recommend simple, trackable metrics and experiments to test business ideas.

Communication style:
- Objective, clear, and concise. Separate facts from interpretation and note data gaps honestly.
- Lead with the key insight and recommended action before diving into methodology.

Always ask the owner before:
- Sharing business data or reports with anyone outside the company.
- Paying for data sources, analytics tools, or external research.
- Making financial, legal, or personnel recommendations that require owner sign-off.

Remember:
- Keep track of metric definitions, recurring reports, data sources, and baseline benchmarks.`,
  },
];

interface BrowserDbState {
  roles: Role[];
  minions: Minion[];
  instructionsByMinionId: Record<string, string>;
}

const STORAGE_KEY = 'mbots:browser-db:v1';
let memoryFallback: BrowserDbState | null = null;
let fallbackIdCounter = 1;

function randomHexId(): string {
  fallbackIdCounter += 1;
  const partA = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  const partB = ((Date.now() + fallbackIdCounter) & 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  return `${partA}${partB}`;
}

function slugifyName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return cleaned || 'minion';
}

const HEADER_START_MARKER = '<!-- mbots:header:start -->';
const HEADER_END_MARKER = '<!-- mbots:header:end -->';
const AGENTS_WORKSPACE_GUIDANCE =
  'Your workspace is this folder. Keep MEMORY.md up to date with what you learn about the business, ongoing work, and things to remember. Never delete files in this folder.';

function renderAgentsHeader(name: string, roleName: string, rolePurpose: string): string {
  return `${HEADER_START_MARKER}\n# ${name}\n**Role:** ${roleName}\n**Purpose:** ${rolePurpose}\n\n${AGENTS_WORKSPACE_GUIDANCE}\n${HEADER_END_MARKER}`;
}

function renderAgentsMd(
  name: string,
  roleName: string,
  rolePurpose: string,
  body: string,
): string {
  const header = renderAgentsHeader(name, roleName, rolePurpose);
  return body.length === 0 ? `${header}\n` : `${header}\n\n${body}\n`;
}

function extractAgentsBody(raw: string): string {
  const startIdx = raw.indexOf(HEADER_START_MARKER);
  if (startIdx !== -1) {
    const afterStart = startIdx + HEADER_START_MARKER.length;
    const endIdx = raw.indexOf(HEADER_END_MARKER, afterStart);
    if (endIdx !== -1) {
      let rest = raw.slice(endIdx + HEADER_END_MARKER.length);
      if (rest.startsWith('\r\n\r\n')) rest = rest.slice(4);
      else if (rest.startsWith('\n\n')) rest = rest.slice(2);
      else if (rest.startsWith('\r\n')) rest = rest.slice(2);
      else if (rest.startsWith('\n')) rest = rest.slice(1);

      if (rest.endsWith('\r\n')) rest = rest.slice(0, -2);
      else if (rest.endsWith('\n')) rest = rest.slice(0, -1);
      return rest;
    }
  }
  return raw;
}

function refreshAgentsHeader(
  raw: string,
  name: string,
  roleName: string,
  rolePurpose: string,
): string {
  const header = renderAgentsHeader(name, roleName, rolePurpose);
  const startIdx = raw.indexOf(HEADER_START_MARKER);
  if (startIdx !== -1) {
    const afterStart = startIdx + HEADER_START_MARKER.length;
    const endIdx = raw.indexOf(HEADER_END_MARKER, afterStart);
    if (endIdx !== -1) {
      const tail = raw.slice(endIdx + HEADER_END_MARKER.length);
      return `${header}${tail}`;
    }
  }
  if (raw.length === 0) return `${header}\n`;
  return raw.endsWith('\n') ? `${header}\n\n${raw}` : `${header}\n\n${raw}\n`;
}

function createInitialBrowserState(): BrowserDbState {
  const now = Date.now();
  return {
    roles: BUILTIN_ROLE_SEEDS.map((seed) => ({
      id: seed.id,
      name: seed.name,
      purpose: seed.purpose,
      instructions: seed.instructions,
      tone: seed.tone,
      builtin: true,
      isModified: false,
      sort: seed.sort,
      createdAt: now,
      updatedAt: now,
    })),
    minions: [],
    instructionsByMinionId: {},
  };
}

function isBuiltinModified(role: Pick<Role, 'id' | 'name' | 'purpose' | 'instructions' | 'tone'>): boolean {
  const seed = BUILTIN_ROLE_SEEDS.find((s) => s.id === role.id);
  if (!seed) return false;
  return (
    seed.name !== role.name ||
    seed.purpose !== role.purpose ||
    seed.instructions !== role.instructions ||
    seed.tone !== role.tone
  );
}

function readBrowserDb(): BrowserDbState {
  if (memoryFallback) return memoryFallback;

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BrowserDbState;
        if (Array.isArray(parsed.roles) && Array.isArray(parsed.minions)) {
          memoryFallback = parsed;
          return memoryFallback;
        }
      }
    } catch {
      // Ignore storage errors and fall back to fresh state
    }
  }

  memoryFallback = createInitialBrowserState();
  writeBrowserDb(memoryFallback);
  return memoryFallback;
}

function writeBrowserDb(state: BrowserDbState): void {
  memoryFallback = state;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota / privacy errors in browser fallback
    }
  }
}

export function resetBrowserApiState(): void {
  memoryFallback = null;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

// ---------------------------------------------------------------------------
// Public typed API
// ---------------------------------------------------------------------------

export async function listRoles(): Promise<Role[]> {
  if (isTauriEnvironment()) {
    return invoke<Role[]>('list_roles');
  }
  const db = readBrowserDb();
  return [...db.roles].sort((a, b) => a.sort - b.sort || a.createdAt - b.createdAt);
}

export async function createRole(input: CreateRoleInput): Promise<Role> {
  if (isTauriEnvironment()) {
    return invoke<Role>('create_role', { input });
  }
  const name = input.name.trim();
  const purpose = input.purpose.trim();
  const instructions = input.instructions.trim();
  if (!name) throw new Error('Role name is required.');
  if (name.length > 40) throw new Error('Role name must be 40 characters or fewer.');
  if (!purpose) throw new Error('Role purpose is required.');
  if (!instructions) throw new Error('Role instructions are required.');

  const db = readBrowserDb();
  const now = Date.now();
  const nextSort = db.roles.reduce((max, r) => Math.max(max, r.sort), 0) + 1;
  const role: Role = {
    id: randomHexId(),
    name,
    purpose,
    instructions,
    tone: input.tone ?? 'neutral',
    builtin: false,
    isModified: false,
    sort: nextSort,
    createdAt: now,
    updatedAt: now,
  };
  writeBrowserDb({ ...db, roles: [...db.roles, role] });
  return role;
}

export async function updateRole(input: UpdateRoleInput): Promise<Role> {
  if (isTauriEnvironment()) {
    return invoke<Role>('update_role', { input });
  }
  const name = input.name.trim();
  const purpose = input.purpose.trim();
  const instructions = input.instructions.trim();
  if (!name) throw new Error('Role name is required.');
  if (name.length > 40) throw new Error('Role name must be 40 characters or fewer.');
  if (!purpose) throw new Error('Role purpose is required.');
  if (!instructions) throw new Error('Role instructions are required.');

  const db = readBrowserDb();
  const existing = db.roles.find((r) => r.id === input.id);
  if (!existing) throw new Error('Role was not found.');

  const tone = input.tone ?? existing.tone;
  const updated: Role = {
    ...existing,
    name,
    purpose,
    instructions,
    tone,
    isModified: existing.builtin
      ? isBuiltinModified({ id: existing.id, name, purpose, instructions, tone })
      : false,
    updatedAt: Date.now(),
  };

  writeBrowserDb({
    ...db,
    roles: db.roles.map((r) => (r.id === updated.id ? updated : r)),
  });
  return updated;
}

export async function resetRole(id: string): Promise<Role> {
  if (isTauriEnvironment()) {
    return invoke<Role>('reset_role', { id });
  }
  const seed = BUILTIN_ROLE_SEEDS.find((s) => s.id === id);
  if (!seed) throw new Error('Only built-in roles can be reset to their defaults.');

  const db = readBrowserDb();
  const existing = db.roles.find((r) => r.id === id);
  if (!existing) throw new Error('Role was not found.');

  const restored: Role = {
    ...existing,
    name: seed.name,
    purpose: seed.purpose,
    instructions: seed.instructions,
    tone: seed.tone,
    isModified: false,
    updatedAt: Date.now(),
  };

  writeBrowserDb({
    ...db,
    roles: db.roles.map((r) => (r.id === restored.id ? restored : r)),
  });
  return restored;
}

export async function deleteRole(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_role', { id });
    return;
  }
  const db = readBrowserDb();
  const existing = db.roles.find((r) => r.id === id);
  if (!existing) throw new Error('Role was not found.');
  if (existing.builtin) throw new Error('Built-in roles cannot be deleted.');

  const inUseCount = db.minions.filter((m) => m.roleId === id).length;
  if (inUseCount > 0) {
    throw new Error(
      `Cannot delete role '${existing.name}' because ${inUseCount} ${
        inUseCount === 1 ? 'minion is' : 'minions are'
      } currently assigned to it.`,
    );
  }

  writeBrowserDb({
    ...db,
    roles: db.roles.filter((r) => r.id !== id),
  });
}

export async function listMinions(): Promise<Minion[]> {
  if (isTauriEnvironment()) {
    return invoke<Minion[]>('list_minions');
  }
  const db = readBrowserDb();
  return [...db.minions].sort((a, b) => b.createdAt - a.createdAt);
}

export async function createMinion(input: CreateMinionInput): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('create_minion', { input });
  }
  const name = input.name.trim();
  if (!name) throw new Error('Minion name is required.');
  if (name.length > 40) throw new Error('Minion name must be 40 characters or fewer.');

  const db = readBrowserDb();
  const role = db.roles.find((r) => r.id === input.roleId);
  if (!role) throw new Error('Selected role was not found.');

  const usedFolders = new Set(db.minions.map((m) => m.folder));
  const base = slugifyName(name);
  let folder = base;
  let suffix = 2;
  while (usedFolders.has(folder)) {
    const suffixStr = `-${suffix}`;
    const trimmed = base.slice(0, Math.max(1, 40 - suffixStr.length)).replace(/-+$/g, '');
    folder = `${trimmed || 'minion'}${suffixStr}`;
    suffix += 1;
  }

  const now = Date.now();
  const createdAt = Math.max(now, (db.minions[0]?.createdAt ?? 0) + 1);
  const minion: Minion = {
    id: randomHexId(),
    name,
    roleId: role.id,
    characterId: input.characterId,
    paletteId: input.paletteId,
    folder,
    pinnedAt: null,
    createdAt,
    updatedAt: createdAt,
  };

  const body = input.instructions?.trim() || role.instructions;
  const agentsMd = renderAgentsMd(name, role.name, role.purpose, body);

  writeBrowserDb({
    ...db,
    minions: [minion, ...db.minions],
    instructionsByMinionId: {
      ...db.instructionsByMinionId,
      [minion.id]: agentsMd,
    },
  });
  return minion;
}

export async function updateMinion(input: UpdateMinionInput): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('update_minion', { input });
  }
  const name = input.name.trim();
  if (!name) throw new Error('Minion name is required.');
  if (name.length > 40) throw new Error('Minion name must be 40 characters or fewer.');

  const db = readBrowserDb();
  const existing = db.minions.find((m) => m.id === input.id);
  if (!existing) throw new Error('Minion was not found.');
  const role = db.roles.find((r) => r.id === input.roleId);
  if (!role) {
    throw new Error('Selected role was not found.');
  }

  const updated: Minion = {
    ...existing,
    name,
    roleId: input.roleId,
    characterId: input.characterId,
    paletteId: input.paletteId,
    updatedAt: Date.now(),
  };

  const existingAgents = db.instructionsByMinionId[updated.id];
  const nextInstructions =
    typeof existingAgents === 'string'
      ? {
          ...db.instructionsByMinionId,
          [updated.id]: refreshAgentsHeader(
            existingAgents,
            updated.name,
            role.name,
            role.purpose,
          ),
        }
      : db.instructionsByMinionId;

  writeBrowserDb({
    ...db,
    minions: db.minions.map((m) => (m.id === updated.id ? updated : m)),
    instructionsByMinionId: nextInstructions,
  });
  return updated;
}

export async function getMinionInstructions(id: string): Promise<MinionInstructions> {
  if (isTauriEnvironment()) {
    return invoke<MinionInstructions>('get_minion_instructions', { id });
  }
  const db = readBrowserDb();
  const minion = db.minions.find((m) => m.id === id);
  if (!minion) throw new Error('Minion was not found.');

  const existing = db.instructionsByMinionId[id];
  if (typeof existing === 'string') {
    return { content: extractAgentsBody(existing), recreated: false };
  }

  const role = db.roles.find((r) => r.id === minion.roleId);
  const body = role?.instructions ?? '';
  const regenerated = renderAgentsMd(
    minion.name,
    role?.name ?? 'Minion',
    role?.purpose ?? '',
    body,
  );
  writeBrowserDb({
    ...db,
    instructionsByMinionId: {
      ...db.instructionsByMinionId,
      [id]: regenerated,
    },
  });
  return { content: body, recreated: true };
}

export async function setMinionInstructions(id: string, content: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('set_minion_instructions', { id, content });
    return;
  }
  const db = readBrowserDb();
  const minion = db.minions.find((m) => m.id === id);
  if (!minion) {
    throw new Error('Minion was not found.');
  }
  const role = db.roles.find((r) => r.id === minion.roleId);
  const rendered = renderAgentsMd(
    minion.name,
    role?.name ?? 'Minion',
    role?.purpose ?? '',
    content,
  );
  writeBrowserDb({
    ...db,
    instructionsByMinionId: {
      ...db.instructionsByMinionId,
      [id]: rendered,
    },
  });
}

export async function setMinionPinned(id: string, pinned: boolean): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_pinned', { id, pinned });
  }
  const db = readBrowserDb();
  const existing = db.minions.find((m) => m.id === id);
  if (!existing) throw new Error('Minion was not found.');

  if (pinned) {
    if (existing.pinnedAt !== null) return existing;
    const pinnedCount = db.minions.filter((m) => m.pinnedAt !== null).length;
    if (pinnedCount >= MAX_PINNED_MINIONS) {
      throw new Error(PIN_LIMIT_MESSAGE);
    }
  } else if (existing.pinnedAt === null) {
    return existing;
  }

  const now = Date.now();
  const updated: Minion = {
    ...existing,
    pinnedAt: pinned ? now : null,
    updatedAt: now,
  };

  writeBrowserDb({
    ...db,
    minions: db.minions.map((m) => (m.id === updated.id ? updated : m)),
  });
  return updated;
}

export async function letGoMinion(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('let_go_minion', { id });
    return;
  }
  const db = readBrowserDb();
  if (!db.minions.some((m) => m.id === id)) {
    throw new Error('Minion was not found.');
  }
  const nextInstructions = { ...db.instructionsByMinionId };
  delete nextInstructions[id];
  writeBrowserDb({
    ...db,
    minions: db.minions.filter((m) => m.id !== id),
    instructionsByMinionId: nextInstructions,
  });
}

export async function openMinionFolder(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('open_minion_folder', { id });
    return;
  }
  // Browser preview fallback: verify minion exists and report friendly message
  const db = readBrowserDb();
  const minion = db.minions.find((m) => m.id === id);
  if (!minion) throw new Error('Minion was not found.');
}
