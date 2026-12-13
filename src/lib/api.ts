import { plainText } from './ownerText';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import type { RoleTone } from '../ui';
import { isTauriEnvironment } from './tauri';

export type PermissionLevel = 'full' | 'auto_edits' | 'ask';
export type CliProviderId = 'codex' | 'claude' | 'opencode' | 'antigravity';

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
  providerId: CliProviderId | null;
  modelId: string | null;
  permissionLevel: PermissionLevel;
  lastMessagePreview: string | null;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MinionInstructions {
  content: string;
  recreated: boolean;
}

export interface CliProviderStatus {
  id: CliProviderId;
  name: string;
  binaryPath: string | null;
  installed: boolean;
  signedIn: boolean;
  ready: boolean;
  version: string | null;
  statusNote: string;
  models: string[];
  installHint: string;
  loginCommand: string;
}

export interface Thread {
  id: string;
  minionId: string;
  title: string;
  isMain: boolean;
  cliProvider: CliProviderId | null;
  cliSessionId: string | null;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ToolEvent {
  id: string;
  name: string;
  summary: string;
  status: 'running' | 'done' | 'error';
}

export interface ChatMessage {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  thinking: string | null;
  toolEvents: ToolEvent[];
  status: 'streaming' | 'completed' | 'stopped' | 'error';
  providerId: CliProviderId | null;
  modelId: string | null;
  errorText: string | null;
  createdAt: number;
  completedAt: number | null;
}

export interface MessagePage {
  messages: ChatMessage[];
  hasMore: boolean;
  nextBeforeId: string | null;
}

export interface SendMessageAck {
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
  providerId: CliProviderId;
  modelId: string | null;
}

export interface ChatStreamEvent {
  kind: 'delta' | 'snapshot' | 'thinking' | 'tool' | 'done' | 'error';
  threadId: string;
  minionId: string;
  messageId: string;
  delta: string | null;
  toolEvent: ToolEvent | null;
  message: ChatMessage | null;
  error: string | null;
}

export interface ArchitectProposalInput {
  businessDescription: string;
  teamSize?: number;
  providerId?: CliProviderId | null;
  detectedDefault?: CliProviderId | null;
  useStarterBlueprint?: boolean;
}

export interface ProposedCustomRole {
  name: string;
  purpose: string;
  tone: RoleTone;
  instructions: string;
}

export interface ProposedMinion {
  id: string;
  name: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  existingRoleId: string | null;
  customRole: ProposedCustomRole | null;
  roleName: string;
  roleTone: RoleTone;
  rolePurpose: string;
  rationale: string;
  instructions: string;
  recommendedPin: boolean;
}

export interface ArchitectProposal {
  source: 'ai' | 'blueprint';
  providerId: CliProviderId | null;
  providerName: string | null;
  summary: string;
  businessBrief: string;
  minions: ProposedMinion[];
}

export interface HireArchitectMinionItem {
  name: string;
  characterId: MinionCharacterId;
  paletteId: MinionPaletteId;
  existingRoleId: string | null;
  customRole: ProposedCustomRole | null;
  instructions: string;
  pin: boolean;
}

export interface HireArchitectTeamInput {
  businessBrief: string;
  saveBusinessBriefToMemory: boolean;
  minions: HireArchitectMinionItem[];
}

export interface HireArchitectTeamResult {
  createdRoles: Role[];
  hiredMinions: Minion[];
  pinnedCount: number;
  leadMinionId: string;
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
  if (typeof err === 'string' && err.trim()) return plainText(err);
  if (err instanceof Error && err.message.trim()) return plainText(err.message);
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
  memoryByMinionId: Record<string, string>;
  runLogByMinionId: Record<string, string>;
  threadsByMinionId: Record<string, Thread[]>;
  messagesByThreadId: Record<string, ChatMessage[]>;
}

const STORAGE_KEY = 'mbots:browser-db:v2';
let memoryFallback: BrowserDbState | null = null;
let fallbackIdCounter = 1;
const browserChatListeners = new Set<(event: ChatStreamEvent) => void>();
const browserActiveTimers = new Map<string, ReturnType<typeof setTimeout>[]>();
let browserMockProviders: CliProviderStatus[] | null = null;

function defaultBrowserProviders(): CliProviderStatus[] {
  return [
    {
      id: 'codex',
      name: 'Codex',
      binaryPath: '/usr/local/bin/codex',
      installed: true,
      signedIn: true,
      ready: true,
      version: 'codex-cli preview',
      statusNote: 'Signed in with ChatGPT',
      models: [],
      installHint: 'Install OpenAI Codex CLI (`npm i -g @openai/codex`), then run `codex login`.',
      loginCommand: 'codex login',
    },
    {
      id: 'claude',
      name: 'Claude Code',
      binaryPath: '/usr/local/bin/claude',
      installed: true,
      signedIn: false,
      ready: false,
      version: '2.1',
      statusNote: 'Installed — run `claude auth login` to sign in',
      models: ['sonnet', 'opus', 'haiku'],
      installHint: 'Install Claude Code CLI from claude.ai/code, then run `claude auth login`.',
      loginCommand: 'claude auth login',
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      binaryPath: '/usr/local/bin/opencode',
      installed: true,
      signedIn: false,
      ready: true,
      version: 'opencode v2.5',
      statusNote: 'Ready (11 models available)',
      models: ['opencode/big-pickle', 'opencode/deepseek-v4.1-flash-free'],
      installHint: 'Install OpenCode CLI from opencode.ai, then run `opencode auth login`.',
      loginCommand: 'opencode auth login',
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      binaryPath: '/usr/local/bin/agy',
      installed: true,
      signedIn: false,
      ready: false,
      version: '1.5',
      statusNote: 'Installed — run `agy login` to sign in',
      models: [],
      installHint: 'Install Antigravity CLI (`agy`), then run `agy login`.',
      loginCommand: 'agy login',
    },
  ];
}

export function setBrowserMockProviders(providers: CliProviderStatus[] | null): void {
  browserMockProviders = providers;
}

function emitBrowserChatEvent(event: ChatStreamEvent): void {
  for (const listener of browserChatListeners) {
    listener(event);
  }
}

function renderDefaultMemory(minionName: string): string {
  return `# Memory — ${minionName}\n\n## About the business\n\n## Ongoing work\n\n## Things to remember\n`;
}

function makePreviewSnippet(text: string): string {
  const cleaned = text
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .replace(/^#{1,6}\s+/gm, '');
  const collapsed = cleaned.replace(/\s+/g, ' ').trim();
  return collapsed.length <= 120 ? collapsed : `${collapsed.slice(0, 119)}…`;
}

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
    memoryByMinionId: {},
    runLogByMinionId: {},
    threadsByMinionId: {},
    messagesByThreadId: {},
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
          memoryFallback = {
            roles: parsed.roles,
            minions: parsed.minions.map((m) => ({
              ...m,
              providerId: m.providerId ?? null,
              modelId: m.modelId ?? null,
              permissionLevel: m.permissionLevel ?? 'full',
              lastMessagePreview: m.lastMessagePreview ?? null,
              lastMessageAt: m.lastMessageAt ?? null,
            })),
            instructionsByMinionId: parsed.instructionsByMinionId ?? {},
            memoryByMinionId: parsed.memoryByMinionId ?? {},
            runLogByMinionId: parsed.runLogByMinionId ?? {},
            threadsByMinionId: parsed.threadsByMinionId ?? {},
            messagesByThreadId: parsed.messagesByThreadId ?? {},
          };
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
  for (const timers of browserActiveTimers.values()) {
    for (const t of timers) clearTimeout(t);
  }
  browserActiveTimers.clear();
  browserMockProviders = null;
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
  return [...db.minions].sort(
    (a, b) => (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt),
  );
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
    providerId: null,
    modelId: null,
    permissionLevel: 'full',
    lastMessagePreview: null,
    lastMessageAt: null,
    createdAt,
    updatedAt: createdAt,
  };

  const mainThread: Thread = {
    id: randomHexId(),
    minionId: minion.id,
    title: 'Main chat',
    isMain: true,
    cliProvider: null,
    cliSessionId: null,
    messageCount: 0,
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
    memoryByMinionId: {
      ...db.memoryByMinionId,
      [minion.id]: renderDefaultMemory(name),
    },
    threadsByMinionId: {
      ...db.threadsByMinionId,
      [minion.id]: [mainThread],
    },
    messagesByThreadId: {
      ...db.messagesByThreadId,
      [mainThread.id]: [],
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
  const maxPinnedAt = db.minions.reduce((max, m) => Math.max(max, m.pinnedAt ?? 0), 0);
  const pinnedAt = pinned ? Math.max(now, maxPinnedAt + 1) : null;
  const updated: Minion = {
    ...existing,
    pinnedAt,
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
  const nextMemory = { ...db.memoryByMinionId };
  delete nextMemory[id];
  const nextRunLog = { ...db.runLogByMinionId };
  delete nextRunLog[id];
  const removedThreads = db.threadsByMinionId[id] ?? [];
  const nextThreads = { ...db.threadsByMinionId };
  delete nextThreads[id];
  const nextMessages = { ...db.messagesByThreadId };
  for (const t of removedThreads) {
    clearChatTimers(t.id);
    delete nextMessages[t.id];
  }
  writeBrowserDb({
    ...db,
    minions: db.minions.filter((m) => m.id !== id),
    instructionsByMinionId: nextInstructions,
    memoryByMinionId: nextMemory,
    runLogByMinionId: nextRunLog,
    threadsByMinionId: nextThreads,
    messagesByThreadId: nextMessages,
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

export async function setMinionPermission(
  id: string,
  permissionLevel: PermissionLevel,
): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_permission', { id, permissionLevel });
  }
  const db = readBrowserDb();
  const existing = db.minions.find((m) => m.id === id);
  if (!existing) throw new Error('Minion was not found.');
  const updated: Minion = { ...existing, permissionLevel, updatedAt: Date.now() };
  writeBrowserDb({
    ...db,
    minions: db.minions.map((m) => (m.id === id ? updated : m)),
  });
  return updated;
}

export async function setMinionProvider(
  id: string,
  providerId: CliProviderId | null,
  modelId: string | null,
): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_provider', { id, providerId, modelId });
  }
  const db = readBrowserDb();
  const existing = db.minions.find((m) => m.id === id);
  if (!existing) throw new Error('Minion was not found.');
  const updated: Minion = {
    ...existing,
    providerId,
    modelId: modelId?.trim() ? modelId.trim() : null,
    updatedAt: Date.now(),
  };
  writeBrowserDb({
    ...db,
    minions: db.minions.map((m) => (m.id === id ? updated : m)),
  });
  return updated;
}

export async function getMinionMemory(id: string): Promise<string> {
  if (isTauriEnvironment()) {
    return invoke<string>('get_minion_memory', { id });
  }
  const db = readBrowserDb();
  const minion = db.minions.find((m) => m.id === id);
  if (!minion) throw new Error('Minion was not found.');
  const existing = db.memoryByMinionId[id];
  if (typeof existing === 'string') return existing;
  const starter = renderDefaultMemory(minion.name);
  writeBrowserDb({
    ...db,
    memoryByMinionId: { ...db.memoryByMinionId, [id]: starter },
  });
  return starter;
}

export async function setMinionMemory(id: string, content: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('set_minion_memory', { id, content });
    return;
  }
  const db = readBrowserDb();
  if (!db.minions.some((m) => m.id === id)) throw new Error('Minion was not found.');
  writeBrowserDb({
    ...db,
    memoryByMinionId: { ...db.memoryByMinionId, [id]: content },
  });
}

export async function getMinionRunLog(id: string): Promise<string> {
  if (isTauriEnvironment()) {
    return invoke<string>('get_minion_run_log', { id });
  }
  const db = readBrowserDb();
  if (!db.minions.some((m) => m.id === id)) throw new Error('Minion was not found.');
  return db.runLogByMinionId[id] ?? '';
}

export async function detectCliProviders(): Promise<CliProviderStatus[]> {
  if (isTauriEnvironment()) {
    return invoke<CliProviderStatus[]>('detect_cli_providers');
  }
  return browserMockProviders ?? defaultBrowserProviders();
}

export async function listThreads(minionId: string): Promise<Thread[]> {
  if (isTauriEnvironment()) {
    return invoke<Thread[]>('list_threads', { minionId });
  }
  const db = readBrowserDb();
  if (!db.minions.some((m) => m.id === minionId)) throw new Error('Minion was not found.');
  let threads = db.threadsByMinionId[minionId] ?? [];
  if (!threads.some((t) => t.isMain)) {
    const now = Date.now();
    const main: Thread = {
      id: randomHexId(),
      minionId,
      title: 'Main chat',
      isMain: true,
      cliProvider: null,
      cliSessionId: null,
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    threads = [main, ...threads];
    writeBrowserDb({
      ...db,
      threadsByMinionId: { ...db.threadsByMinionId, [minionId]: threads },
      messagesByThreadId: { ...db.messagesByThreadId, [main.id]: [] },
    });
  }
  return [...threads]
    .map((t) => ({
      ...t,
      messageCount: (db.messagesByThreadId[t.id] ?? []).length,
    }))
    .sort((a, b) => {
      if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
}

export async function createThread(minionId: string, title: string): Promise<Thread> {
  if (isTauriEnvironment()) {
    return invoke<Thread>('create_thread', { minionId, title });
  }
  const clean = title.trim();
  if (!clean) throw new Error('Thread title is required.');
  if (clean.length > 80) throw new Error('Thread title must be 80 characters or fewer.');
  const db = readBrowserDb();
  if (!db.minions.some((m) => m.id === minionId)) throw new Error('Minion was not found.');
  const now = Date.now();
  const thread: Thread = {
    id: randomHexId(),
    minionId,
    title: clean,
    isMain: false,
    cliProvider: null,
    cliSessionId: null,
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  const existing = db.threadsByMinionId[minionId] ?? [];
  writeBrowserDb({
    ...db,
    threadsByMinionId: { ...db.threadsByMinionId, [minionId]: [thread, ...existing] },
    messagesByThreadId: { ...db.messagesByThreadId, [thread.id]: [] },
  });
  return thread;
}

export async function renameThread(threadId: string, title: string): Promise<Thread> {
  if (isTauriEnvironment()) {
    return invoke<Thread>('rename_thread', { threadId, title });
  }
  const clean = title.trim();
  if (!clean) throw new Error('Thread title is required.');
  const db = readBrowserDb();
  for (const [minionId, list] of Object.entries(db.threadsByMinionId)) {
    const found = list.find((t) => t.id === threadId);
    if (found) {
      if (found.isMain) throw new Error('The Main chat cannot be renamed.');
      const updated: Thread = { ...found, title: clean, updatedAt: Date.now() };
      writeBrowserDb({
        ...db,
        threadsByMinionId: {
          ...db.threadsByMinionId,
          [minionId]: list.map((t) => (t.id === threadId ? updated : t)),
        },
      });
      return updated;
    }
  }
  throw new Error('Thread was not found.');
}

function clearChatTimers(threadId: string) {
  for (const timer of browserActiveTimers.get(threadId) ?? []) clearTimeout(timer);
  browserActiveTimers.delete(threadId);
}

export async function deleteThread(threadId: string): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('delete_thread', { threadId });
  }
  const db = readBrowserDb();
  for (const [minionId, list] of Object.entries(db.threadsByMinionId)) {
    const found = list.find((t) => t.id === threadId);
    if (found) {
      if (found.isMain) throw new Error('The Main chat cannot be deleted.');
      const nextMsgs = { ...db.messagesByThreadId };
      delete nextMsgs[threadId];
      clearChatTimers(threadId);
      const latest = list.flatMap((t) => nextMsgs[t.id] ?? [])
        .filter((message) => message.content.trim())
        .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt))[0];
      const minion = db.minions.find((m) => m.id === minionId)!;
      const updated = {
        ...minion,
        lastMessagePreview: latest ? makePreviewSnippet(latest.content) : null,
        lastMessageAt: latest?.completedAt ?? latest?.createdAt ?? null,
      };
      writeBrowserDb({
        ...db,
        minions: db.minions.map((m) => m.id === minionId ? updated : m),
        threadsByMinionId: {
          ...db.threadsByMinionId,
          [minionId]: list.filter((t) => t.id !== threadId),
        },
        messagesByThreadId: nextMsgs,
      });
      return updated;
    }
  }
  throw new Error('Thread was not found.');
}

export async function listMessages(
  threadId: string,
  limit = 50,
  beforeId?: string | null,
): Promise<MessagePage> {
  if (isTauriEnvironment()) {
    return invoke<MessagePage>('list_messages', {
      threadId,
      limit,
      beforeId: beforeId ?? null,
    });
  }
  const db = readBrowserDb();
  const all = db.messagesByThreadId[threadId] ?? [];
  let endIndex = all.length;
  if (beforeId) {
    const idx = all.findIndex((m) => m.id === beforeId);
    if (idx !== -1) endIndex = idx;
  }
  const startIndex = Math.max(0, endIndex - limit);
  const slice = all.slice(startIndex, endIndex);
  const hasMore = startIndex > 0;
  return {
    messages: slice,
    hasMore,
    nextBeforeId: hasMore ? (slice[0]?.id ?? null) : null,
  };
}

export async function sendMessage(
  threadId: string,
  content: string,
  detectedDefault: CliProviderId | null = null,
): Promise<SendMessageAck> {
  if (isTauriEnvironment()) {
    return invoke<SendMessageAck>('send_message', { threadId, content, detectedDefault });
  }
  const trimmed = content.trim();
  if (!trimmed) throw new Error('Please write a message first.');

  const db = readBrowserDb();
  let ownerMinion: Minion | undefined;
  let ownerThread: Thread | undefined;
  for (const [minionId, threads] of Object.entries(db.threadsByMinionId)) {
    const t = threads.find((x) => x.id === threadId);
    if (t) {
      ownerThread = t;
      ownerMinion = db.minions.find((m) => m.id === minionId);
      break;
    }
  }
  if (!ownerMinion || !ownerThread) throw new Error('Thread was not found.');

  const providers = await detectCliProviders();
  const readyProvider =
    ((ownerMinion.providerId ?? detectedDefault)
      ? providers.find((p) => p.id === (ownerMinion.providerId ?? detectedDefault))
      : undefined) ?? providers.find((p) => p.ready);
  if (!readyProvider || !readyProvider.ready) {
    throw new Error(
      'No AI CLI is signed in yet. Open AI Providers from the top-left menu to finish setup.',
    );
  }

  const now = Date.now();
  const userMessage: ChatMessage = {
    id: randomHexId(),
    threadId,
    role: 'user',
    content: trimmed,
    thinking: null,
    toolEvents: [],
    status: 'completed',
    providerId: null,
    modelId: null,
    errorText: null,
    createdAt: now,
    completedAt: now,
  };
  const assistantMessage: ChatMessage = {
    id: randomHexId(),
    threadId,
    role: 'assistant',
    content: '',
    thinking: null,
    toolEvents: [],
    status: 'streaming',
    providerId: readyProvider.id,
    modelId: ownerMinion.modelId,
    errorText: null,
    createdAt: now + 1,
    completedAt: null,
  };

  const existingMsgs = db.messagesByThreadId[threadId] ?? [];
  const nextMinions = db.minions.map((m) =>
    m.id === ownerMinion.id
      ? {
          ...m,
          lastMessagePreview: makePreviewSnippet(trimmed),
          lastMessageAt: now,
          updatedAt: now,
        }
      : m,
  );
  writeBrowserDb({
    ...db,
    minions: nextMinions,
    messagesByThreadId: {
      ...db.messagesByThreadId,
      [threadId]: [...existingMsgs, userMessage, assistantMessage],
    },
  });

  // Simulate crisp streaming response in browser preview / test mode.
  const role = db.roles.find((r) => r.id === ownerMinion.roleId);
  const roleName = role?.name ?? 'Team member';
  const replyChunks = [
    `Here is my ${roleName} take on **"${trimmed.slice(0, 60)}"**:\n\n`,
    `1. **Immediate priority:** Clarify the concrete goal and timeline for this week.\n`,
    `2. **Key trade-off:** Focus on the highest-leverage action first before expanding scope.\n\n`,
    `| Action | Owner | Next step |\n| --- | --- | --- |\n| Draft plan | ${ownerMinion.name} | Ready for your review |\n| Final approval | Owner | Confirm before sending externally |`,
  ];

  const timers: ReturnType<typeof setTimeout>[] = [];
  const minionId = ownerMinion.id;
  const minionName = ownerMinion.name;
  const threadTitle = ownerThread.title;

  timers.push(
    setTimeout(() => {
      emitBrowserChatEvent({
        kind: 'thinking',
        threadId,
        minionId,
        messageId: assistantMessage.id,
        delta: `Reviewing ${roleName} priorities and recent notes to give a concise recommendation.`,
        toolEvent: null,
        message: null,
        error: null,
      });
    }, 30),
  );

  let accumulated = '';
  replyChunks.forEach((chunk, index) => {
    timers.push(
      setTimeout(() => {
        accumulated += chunk;
        emitBrowserChatEvent({
          kind: 'delta',
          threadId,
          minionId,
          messageId: assistantMessage.id,
          delta: chunk,
          toolEvent: null,
          message: null,
          error: null,
        });
      }, 60 + index * 35),
    );
  });

  timers.push(
    setTimeout(() => {
      browserActiveTimers.delete(threadId);
      const latestDb = readBrowserDb();
      const finishedAt = Date.now();
      const finalMsg: ChatMessage = {
        ...assistantMessage,
        content: accumulated,
        thinking: `Reviewing ${roleName} priorities and recent notes to give a concise recommendation.`,
        status: 'completed',
        completedAt: finishedAt,
      };
      const msgs = (latestDb.messagesByThreadId[threadId] ?? []).map((m) =>
        m.id === assistantMessage.id ? finalMsg : m,
      );
      const updatedMinions = latestDb.minions.map((m) =>
        m.id === minionId
          ? {
              ...m,
              lastMessagePreview: makePreviewSnippet(accumulated),
              lastMessageAt: finishedAt,
              updatedAt: finishedAt,
            }
          : m,
      );
      const prevLog = latestDb.runLogByMinionId[minionId] ?? `# Activity Log — ${minionName}\n\n`;
      const nextLog = `${prevLog}## ${new Date(finishedAt).toLocaleString()} — ${threadTitle} (${readyProvider.name} · completed)\n- **Request:** ${trimmed}\n- **Result:** ${makePreviewSnippet(accumulated)}\n\n`;
      writeBrowserDb({
        ...latestDb,
        minions: updatedMinions,
        messagesByThreadId: { ...latestDb.messagesByThreadId, [threadId]: msgs },
        runLogByMinionId: { ...latestDb.runLogByMinionId, [minionId]: nextLog },
      });
      emitBrowserChatEvent({
        kind: 'done',
        threadId,
        minionId,
        messageId: assistantMessage.id,
        delta: null,
        toolEvent: null,
        message: finalMsg,
        error: null,
      });
    }, 60 + replyChunks.length * 35 + 40),
  );

  browserActiveTimers.set(threadId, timers);

  return {
    userMessage,
    assistantMessage,
    providerId: readyProvider.id,
    modelId: ownerMinion.modelId,
  };
}

export async function stopGeneration(threadId: string): Promise<boolean> {
  if (isTauriEnvironment()) {
    return invoke<boolean>('stop_generation', { threadId });
  }
  const timers = browserActiveTimers.get(threadId);
  if (!timers) return false;
  for (const t of timers) clearTimeout(t);
  browserActiveTimers.delete(threadId);

  const db = readBrowserDb();
  const msgs = db.messagesByThreadId[threadId] ?? [];
  const streaming = [...msgs].reverse().find((m) => m.status === 'streaming');
  if (streaming) {
    const stopped: ChatMessage = {
      ...streaming,
      status: 'stopped',
      completedAt: Date.now(),
    };
    writeBrowserDb({
      ...db,
      messagesByThreadId: {
        ...db.messagesByThreadId,
        [threadId]: msgs.map((m) => (m.id === stopped.id ? stopped : m)),
      },
    });
    let minionId = '';
    for (const [mid, list] of Object.entries(db.threadsByMinionId)) {
      if (list.some((t) => t.id === threadId)) {
        minionId = mid;
        break;
      }
    }
    emitBrowserChatEvent({
      kind: 'done',
      threadId,
      minionId,
      messageId: stopped.id,
      delta: null,
      toolEvent: null,
      message: stopped,
      error: null,
    });
  }
  return true;
}

export async function subscribeChatEvents(
  handler: (event: ChatStreamEvent) => void,
): Promise<() => void> {
  if (isTauriEnvironment()) {
    return listen<ChatStreamEvent>('chat:event', (ev) => {
      handler(ev.payload);
    });
  }
  browserChatListeners.add(handler);
  return () => {
    browserChatListeners.delete(handler);
  };
}

// ---- Team Architect (B3) ----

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
];

let browserArchitectCancelled = false;

function buildBrowserBlueprint(
  description: string,
  teamSize: number,
  source: 'ai' | 'blueprint',
  providerId: CliProviderId | null,
  providerName: string | null,
): ArchitectProposal {
  const db = readBrowserDb();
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
  let roleOrder: string[] = ['ceo', 'cfo', 'sales', 'ops', 'marketing', 'custom', 'support'];

  if (lower.includes('saas') || lower.includes('software') || lower.includes('app')) {
    domainLabel = 'software business';
    specialist = {
      name: 'Product Strategist',
      purpose: 'Shapes the roadmap, customer feedback, and launch priorities',
      tone: 'violet',
      instructions:
        'You are the Product Strategist for this software business. Turn customer feedback into focused roadmap priorities and clear launch checklists.\n\nAlways ask the owner before:\n- Promising dates or pricing to customers.',
    };
    roleOrder = ['ceo', 'custom', 'sales', 'marketing', 'support', 'cfo', 'analyst'];
  } else if (lower.includes('agency') || lower.includes('consult') || lower.includes('client')) {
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
    lower.includes('e-commerce')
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
    lower.includes('bakery')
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
  }

  const existingRoleIds = new Set(db.minions.map((m) => m.roleId));
  const usedNames = new Set(db.minions.map((m) => m.name.toLowerCase()));
  const existingChars = new Set(db.minions.map((m) => m.characterId));
  const characterPool = [
    ...BROWSER_ARCHITECT_LOOKS.filter((look) => !existingChars.has(look.characterId)),
    ...BROWSER_ARCHITECT_LOOKS.filter((look) => existingChars.has(look.characterId)),
  ];
  const prioritized = [
    ...roleOrder.filter((id) => id === 'custom' || !existingRoleIds.has(id)),
    ...roleOrder,
    'ceo',
    'cfo',
    'sales',
    'marketing',
    'ops',
    'support',
    'analyst',
    'hr',
  ].filter((val, idx, arr) => arr.indexOf(val) === idx);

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
        rationale: `Tailored specialist role built specifically for your ${domainLabel}.`,
        instructions: specialist.instructions,
        recommendedPin: i < 3,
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
        roleName: role.name,
        roleTone: role.tone,
        rolePurpose: role.purpose,
        rationale: `${role.purpose.trim().replace(/\.+$/, '')}.`,
        instructions: role.instructions,
        recommendedPin: i < 3,
      });
    }
  }

  return {
    source,
    providerId,
    providerName,
    summary: `A focused ${minions.length}-person team built for your ${domainLabel}, pairing core roles with a dedicated ${specialist.name}.`,
    businessBrief: `- About our business: ${cleanDesc.slice(0, 500)}\n- Working style: Keep updates concise and always confirm before spending money or contacting customers.`,
    minions,
  };
}

export async function proposeArchitectTeam(
  input: ArchitectProposalInput,
): Promise<ArchitectProposal> {
  if (isTauriEnvironment()) {
    return invoke<ArchitectProposal>('propose_architect_team', { input });
  }
  const desc = input.businessDescription.trim();
  if (!desc) throw new Error('Tell the Architect a little about your business first.');
  const size = input.teamSize ?? 5;

  if (input.useStarterBlueprint) {
    return buildBrowserBlueprint(desc, size, 'blueprint', null, 'Starter blueprint');
  }

  const providers = await detectCliProviders();
  const chosenId =
    input.providerId ??
    input.detectedDefault ??
    providers.find((p) => p.ready)?.id ??
    null;
  const chosen = chosenId ? providers.find((p) => p.id === chosenId) : undefined;
  if (!chosen || !chosen.ready) {
    throw new Error(
      'No AI tool is connected yet. Connect one in AI Providers or use the instant starter blueprint.',
    );
  }

  browserArchitectCancelled = false;
  await new Promise((resolve) => setTimeout(resolve, 120));
  if (browserArchitectCancelled) {
    throw new Error('Architect proposal cancelled.');
  }

  return buildBrowserBlueprint(desc, size, 'ai', chosen.id, chosen.name);
}

export async function cancelArchitectProposal(): Promise<boolean> {
  if (isTauriEnvironment()) {
    return invoke<boolean>('cancel_architect_proposal');
  }
  browserArchitectCancelled = true;
  return true;
}

export async function hireArchitectTeam(
  input: HireArchitectTeamInput,
): Promise<HireArchitectTeamResult> {
  if (isTauriEnvironment()) {
    return invoke<HireArchitectTeamResult>('hire_architect_team', { input });
  }
  if (input.minions.length === 0) {
    throw new Error('Select at least one teammate to hire.');
  }

  const createdRoles: Role[] = [];
  const createdRolesByName = new Map<string, Role>();
  const hiredInReverse: Minion[] = [];
  const existingRoles = await listRoles();

  // Create in reverse roster order so index 0 (lead minion) sits at the top of Team
  for (const item of [...input.minions].reverse()) {
    let roleId = item.existingRoleId;
    if (!roleId && item.customRole) {
      const key = item.customRole.name.trim().toLowerCase();
      const existing = existingRoles.find((r) => r.name.toLowerCase() === key);
      const created = createdRolesByName.get(key);
      if (existing) {
        roleId = existing.id;
      } else if (created) {
        roleId = created.id;
      } else {
        const newRole = await createRole({
          name: item.customRole.name,
          purpose: item.customRole.purpose,
          instructions: item.customRole.instructions,
          tone: item.customRole.tone,
        });
        createdRoles.push(newRole);
        createdRolesByName.set(key, newRole);
        roleId = newRole.id;
      }
    }
    if (!roleId) {
      throw new Error(`Missing role for ${item.name}.`);
    }

    const minion = await createMinion({
      name: item.name,
      roleId,
      characterId: item.characterId,
      paletteId: item.paletteId,
      instructions: item.instructions,
    });

    if (input.saveBusinessBriefToMemory && input.businessBrief.trim()) {
      await setMinionMemory(
        minion.id,
        `# Memory — ${minion.name}\n\n## About the business\n\n${input.businessBrief.trim()}\n\n## Ongoing work\n\n## Things to remember\n`,
      );
    }

    hiredInReverse.push(minion);
  }
  const hiredMinions = hiredInReverse.reverse();

  const allNow = await listMinions();
  let remainingPins = Math.max(
    0,
    MAX_PINNED_MINIONS - allNow.filter((m) => m.pinnedAt !== null).length,
  );
  let pinnedCount = 0;
  let leadMinionId: string | null = null;
  const finalMinions: Minion[] = [];

  for (let i = 0; i < hiredMinions.length; i += 1) {
    const minion = hiredMinions[i]!;
    const wantsPin = input.minions[i]?.pin ?? false;
    if (wantsPin && remainingPins > 0) {
      const pinned = await setMinionPinned(minion.id, true);
      remainingPins -= 1;
      pinnedCount += 1;
      if (!leadMinionId) leadMinionId = pinned.id;
      finalMinions.push(pinned);
    } else {
      finalMinions.push(minion);
    }
  }

  return {
    createdRoles,
    hiredMinions: finalMinions,
    pinnedCount,
    leadMinionId: leadMinionId ?? finalMinions[0]!.id,
  };
}
