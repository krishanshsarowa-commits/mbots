import { ROLE_TONE_OPTIONS } from '../ui/roleTones';
import { plainText, wordPreview } from './ownerText';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { MINION_CHARACTERS, MINION_PALETTE_IDS, type MinionCharacterId, type MinionPaletteId } from '../minions';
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
  managerId: string | null;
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

export interface DelegationRecord {
  id: string;
  parentThreadId: string;
  parentMessageId: string;
  fromMinionId: string | null;
  toMinionId: string | null;
  toMinionName: string;
  toRoleName: string;
  toCharacterId: MinionCharacterId;
  toPaletteId: MinionPaletteId;
  task: string;
  result: string;
  thinking: string | null;
  status: 'queued' | 'running' | 'completed' | 'stopped' | 'error';
  providerId: CliProviderId | null;
  modelId: string | null;
  errorText: string | null;
  depth: number;
  createdAt: number;
  completedAt: number | null;
}

export interface TeamDelegationEvent {
  kind: 'upsert';
  threadId: string;
  parentMessageId: string;
  delegation: DelegationRecord;
}

export interface Channel {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
  lastMessagePreview: string | null;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ChannelMessage {
  id: string;
  channelId: string;
  senderType: 'user' | 'minion';
  senderMinionId: string | null;
  senderName: string;
  senderRoleName: string | null;
  senderCharacterId: MinionCharacterId | null;
  senderPaletteId: MinionPaletteId | null;
  handoffFromMinionId: string | null;
  handoffFromName: string | null;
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

export interface ChannelMessagePage {
  messages: ChannelMessage[];
  hasMore: boolean;
  nextBeforeId: string | null;
}

export interface CreateChannelInput {
  name: string;
  description?: string;
  memberIds: string[];
}

export interface UpdateChannelInput {
  id: string;
  name: string;
  description?: string;
  memberIds: string[];
}

export interface SendChannelMessageAck {
  userMessage: ChannelMessage;
  targetMinionIds: string[];
}

export interface ChannelStreamEvent {
  turnId: string;
  kind: 'start' | 'delta' | 'snapshot' | 'thinking' | 'tool' | 'done' | 'error' | 'wave_done';
  channelId: string;
  messageId: string | null;
  minionId: string | null;
  delta: string | null;
  toolEvent: ToolEvent | null;
  message: ChannelMessage | null;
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
  createTeamChannel?: boolean;
  minions: HireArchitectMinionItem[];
}

export interface HireArchitectTeamResult {
  createdRoles: Role[];
  hiredMinions: Minion[];
  pinnedCount: number;
  leadMinionId: string;
  createdChannel: Channel | null;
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

export type AppKind = 'composio' | 'mcp_http' | 'mcp_stdio';
export type AppStatus = 'connected' | 'needs_auth' | 'error' | 'disabled';
export type AppAccessMode = 'off' | 'read_only' | 'ask_to_act';
export type ToolRiskLevel = 'read' | 'write' | 'send' | 'money';
export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'running'
  | 'completed'
  | 'declined'
  | 'cancelled'
  | 'error';

export interface StarterAppCatalogItem {
  slug: string;
  toolkit: string;
  name: string;
  category: string;
  iconKey: string;
  description: string;
  sampleReadAction: string;
  sampleGatedAction: string;
}

export interface ComposioConfigStatus {
  configured: boolean;
  maskedKey: string | null;
}

export interface AppToolSummary {
  name: string;
  title: string;
  description: string;
  riskLevel: ToolRiskLevel;
  inputSchema?: Record<string, unknown>;
}

export interface ConnectedApp {
  id: string;
  kind: AppKind;
  slug: string;
  name: string;
  category: string;
  iconKey: string;
  status: AppStatus;
  configJson: string;
  tools: AppToolSummary[];
  lastTestedAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface MinionAppPermission {
  minionId: string;
  appId: string;
  accessMode: 'read_only' | 'ask_to_act';
  updatedAt: number;
}

export interface ApprovalSummaryField {
  label: string;
  value: string;
}

export interface ActionApproval {
  id: string;
  threadId: string | null;
  channelId: string | null;
  messageId: string | null;
  minionId: string | null;
  minionName: string;
  minionRoleName: string;
  minionCharacterId: MinionCharacterId;
  minionPaletteId: MinionPaletteId;
  appId: string | null;
  appName: string;
  appIconKey: string;
  toolName: string;
  actionTitle: string;
  riskLevel: 'send' | 'money' | 'write';
  summaryFields: ApprovalSummaryField[];
  argumentsJson: string;
  status: ApprovalStatus;
  decisionNote: string | null;
  resultSummary: string | null;
  createdAt: number;
  decidedAt: number | null;
  completedAt: number | null;
}

export interface ActionApprovalEvent {
  kind: 'requested' | 'updated';
  approval: ActionApproval;
}

export interface ConnectComposioAppInput {
  toolkit: string;
  name: string;
  category?: string;
  iconKey?: string;
}

export interface ConnectComposioAppResult {
  app: ConnectedApp;
  authUrl: string | null;
}

export interface DirectMcpAppInput {
  id?: string | null;
  kind: 'mcp_http' | 'mcp_stdio';
  name: string;
  category?: string;
  iconKey?: string;
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  replaceSecrets?: boolean;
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
  delegationsByThreadId: Record<string, DelegationRecord[]>;
  channels: Channel[];
  messagesByChannelId: Record<string, ChannelMessage[]>;
  composioMaskedKey: string | null;
  connectedApps: ConnectedApp[];
  minionAppPermissions: MinionAppPermission[];
  actionApprovals: ActionApproval[];
}

const STORAGE_KEY = 'mbots:browser-db:v2';
let memoryFallback: BrowserDbState | null = null;
let fallbackIdCounter = 1;
const browserChatListeners = new Set<(event: ChatStreamEvent) => void>();
const browserDelegationListeners = new Set<(event: TeamDelegationEvent) => void>();
const browserChannelListeners = new Set<(event: ChannelStreamEvent) => void>();
const browserApprovalListeners = new Set<(event: ActionApprovalEvent) => void>();
const browserPendingApprovalResolvers = new Map<
  string,
  (approved: boolean, note?: string | null) => void
>();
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

function emitBrowserDelegationEvent(event: TeamDelegationEvent): void {
  for (const listener of browserDelegationListeners) {
    listener(event);
  }
}

function emitBrowserChannelEvent(event: ChannelStreamEvent): void {
  for (const listener of browserChannelListeners) {
    listener(event);
  }
}

function emitBrowserApprovalEvent(event: ActionApprovalEvent): void {
  for (const listener of browserApprovalListeners) {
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
  return wordPreview(cleaned, 120);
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
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(cleaned)) return 'minion-' + cleaned;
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
    delegationsByThreadId: {},
    channels: [],
    messagesByChannelId: {},
    composioMaskedKey: null,
    connectedApps: [],
    minionAppPermissions: [],
    actionApprovals: [],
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
              managerId: m.managerId ?? null,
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
            delegationsByThreadId: parsed.delegationsByThreadId ?? {},
            channels: parsed.channels ?? [],
            messagesByChannelId: parsed.messagesByChannelId ?? {},
            composioMaskedKey: parsed.composioMaskedKey ?? null,
            connectedApps: parsed.connectedApps ?? [],
            minionAppPermissions: parsed.minionAppPermissions ?? [],
            actionApprovals: parsed.actionApprovals ?? [],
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
  browserPendingApprovalResolvers.clear();
  browserMockProviders = null;
  browserProposal = null;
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
  const draft = { ...readBrowserDb() };
  const result = createRoleInDraft(draft, input);
  writeBrowserDb(draft);
  return result;
}

function createRoleInDraft(db: BrowserDbState, input: CreateRoleInput): Role {
  const name = input.name.trim();
  const purpose = input.purpose.trim();
  const instructions = input.instructions.trim();
  if (!name) throw new Error('Role name is required.');
  if (Array.from(name).length > 40) throw new Error('Role name must be 40 characters or fewer.');
  if (!purpose) throw new Error('Role purpose is required.');
  if (!instructions) throw new Error('Role instructions are required.');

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
  Object.assign(db, { ...db, roles: [...db.roles, role] });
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
  if (Array.from(name).length > 40) throw new Error('Role name must be 40 characters or fewer.');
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
  const draft = { ...readBrowserDb() };
  const result = createMinionInDraft(draft, input);
  writeBrowserDb(draft);
  return result;
}

function createMinionInDraft(db: BrowserDbState, input: CreateMinionInput): Minion {
  const name = input.name.trim();
  if (!name) throw new Error('Minion name is required.');
  if (Array.from(name).length > 40) throw new Error('Minion name must be 40 characters or fewer.');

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
  const createdAt = Math.max(now, db.minions.reduce((max, m) => Math.max(max, m.createdAt), 0) + 1);
  const minion: Minion = {
    id: randomHexId(),
    name,
    roleId: role.id,
    characterId: input.characterId,
    paletteId: input.paletteId,
    folder,
    pinnedAt: null,
    managerId: null,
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

  Object.assign(db, {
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
  if (Array.from(name).length > 40) throw new Error('Minion name must be 40 characters or fewer.');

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
  const draft = { ...readBrowserDb() };
  const result = setMinionPinnedInDraft(draft, id, pinned);
  writeBrowserDb(draft);
  return result;
}

function setMinionPinnedInDraft(db: BrowserDbState, id: string, pinned: boolean): Minion {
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

  Object.assign(db, {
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
  const snapshot = readBrowserDb();
  for (const channel of snapshot.channels) {
    if (channel.memberIds.includes(id) && browserActiveTimers.has('channel:' + channel.id)) {
      await stopChannelGeneration(channel.id);
    }
  }
  for (const [thread, tasks] of Object.entries(snapshot.delegationsByThreadId)) {
    if (tasks.some((d) => d.toMinionId === id && !d.completedAt)) await stopGeneration(thread);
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
  const nextDelegations = { ...db.delegationsByThreadId };
  for (const t of removedThreads) {
    clearChatTimers(t.id);
    delete nextMessages[t.id];
    delete nextDelegations[t.id];
  }
  writeBrowserDb({
    ...db,
    minions: db.minions
      .filter((m) => m.id !== id)
      .map((m) => (m.managerId === id ? { ...m, managerId: null } : m)),
    channels: db.channels.map((c) => ({
      ...c,
      memberIds: c.memberIds.filter((mid) => mid !== id),
    })),
    delegationsByThreadId: nextDelegations,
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
      const delegations = { ...db.delegationsByThreadId };
      delete delegations[threadId];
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
        delegationsByThreadId: delegations,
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

const browserRuntime = {
  browserActiveTimers, readBrowserDb, writeBrowserDb, randomHexId, detectCliProviders,
  emitBrowserChatEvent, emitBrowserDelegationEvent, emitBrowserChannelEvent,
  emitBrowserApprovalEvent, browserPendingApprovalResolvers, makePreviewSnippet,
};
export type BrowserRuntime = typeof browserRuntime;

export async function sendMessage(
  threadId: string,
  content: string,
  detectedDefault: CliProviderId | null = null,
): Promise<SendMessageAck> {
  if (isTauriEnvironment()) {
    return invoke<SendMessageAck>('send_message', { threadId, content, detectedDefault });
  }
  const { browserSendMessage } = await import('./browserReplies');
  return browserSendMessage(browserRuntime, threadId, content, detectedDefault);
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
    const records = (db.delegationsByThreadId[threadId] ?? []).map((d) => {
      if (d.parentMessageId !== streaming.id || d.completedAt !== null) return d;
      const delegation = { ...d, status: 'stopped' as const, completedAt: stopped.completedAt };
      emitBrowserDelegationEvent({ kind: 'upsert', threadId, parentMessageId: streaming.id, delegation });
      return delegation;
    });
    const nextApprovals = db.actionApprovals.map((card) => {
      if (card.threadId !== threadId || card.status !== 'pending') return card;
      browserPendingApprovalResolvers.delete(card.id);
      const cancelled: ActionApproval = {
        ...card,
        status: 'cancelled',
        resultSummary: 'Cancelled before approval.',
        decidedAt: stopped.completedAt,
        completedAt: stopped.completedAt,
      };
      emitBrowserApprovalEvent({ kind: 'updated', approval: cancelled });
      return cancelled;
    });
    writeBrowserDb({
      ...db,
      actionApprovals: nextApprovals,
      delegationsByThreadId: { ...db.delegationsByThreadId, [threadId]: records },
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

let browserProposal: symbol | null = null;

export async function proposeArchitectTeam(
  input: ArchitectProposalInput,
): Promise<ArchitectProposal> {
  if (isTauriEnvironment()) {
    return invoke<ArchitectProposal>('propose_architect_team', { input });
  }
  const desc = plainText(input.businessDescription).trim();
  if (!desc || Array.from(desc).length > 2000) throw new Error('Describe your business in up to 2,000 characters.');
  if (browserProposal) throw new Error('The Architect is already designing your team.');
  const key = Symbol();
  browserProposal = key;
  try {
    const { buildBrowserBlueprint } = await import('./architectBlueprint');
    const size = input.teamSize ?? 5;
    if (browserProposal !== key) throw new Error('Team design cancelled.');
    if (input.useStarterBlueprint) {
      return buildBrowserBlueprint(readBrowserDb(), desc, size, 'blueprint', null, 'Starter blueprint');
    }
    const providers = await detectCliProviders();
    const chosenId = input.providerId ?? input.detectedDefault ?? providers.find((p) => p.ready)?.id;
    const chosen = providers.find((p) => p.id === chosenId && p.ready);
    if (!chosen) throw new Error('Connect an AI tool or use the starter blueprint.');
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (browserProposal !== key) throw new Error('Team design cancelled.');
    return buildBrowserBlueprint(readBrowserDb(), desc, size, 'ai', chosen.id, chosen.name);
  } finally {
    if (browserProposal === key) browserProposal = null;
  }
}

export async function cancelArchitectProposal(): Promise<boolean> {
  if (isTauriEnvironment()) return invoke<boolean>('cancel_architect_proposal');
  const pending = browserProposal !== null;
  browserProposal = null;
  return pending;
}

function cleanLabel(raw: string) {
  return plainText(raw).replace(/[\\/]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function hireArchitectTeam(input: HireArchitectTeamInput): Promise<HireArchitectTeamResult> {
  if (isTauriEnvironment()) return invoke<HireArchitectTeamResult>('hire_architect_team', { input });
  const brief = plainText(input.businessBrief).trim();
  if (!input.minions.length || input.minions.length > 10 || Array.from(brief).length > 4000) {
    throw new Error('Check your team size and business overview.');
  }

  // Helpers replace collections on the draft. Publish once, only after the whole hire succeeds.
  const draft = { ...readBrowserDb() };
  const names = new Set(draft.minions.map((m) => m.name.trim().toLowerCase()));
  const createdRoles: Role[] = [];
  const hires = input.minions.map((item) => {
    const name = cleanLabel(item.name);
    const instructions = plainText(item.instructions).trim();
    if (names.has(name.toLowerCase())) throw new Error('Choose a different name for each teammate.');
    names.add(name.toLowerCase());
    if (!MINION_CHARACTERS.some((c) => c.id === item.characterId)
        || !MINION_PALETTE_IDS.includes(item.paletteId) || Array.from(instructions).length > 8000) {
      throw new Error('Check your teammate’s appearance and instructions.');
    }
    let roleId = item.existingRoleId;
    const custom = item.customRole;
    if ((roleId === null) === (custom === null)) throw new Error('Choose one role for each teammate.');
    if (custom) {
      const role = {
        ...custom,
        name: cleanLabel(custom.name),
        purpose: plainText(custom.purpose).trim(),
        instructions: plainText(custom.instructions).trim(),
      };
      if (!role.name || !role.purpose || !role.instructions || Array.from(role.name).length > 40
          || Array.from(role.purpose).length > 160 || Array.from(role.instructions).length > 8000
          || !ROLE_TONE_OPTIONS.some((t) => t.id === role.tone)) {
        throw new Error('Check the details of the new role.');
      }
      roleId = draft.roles.find((r) => cleanLabel(r.name).toLowerCase() === role.name.toLowerCase())?.id ?? null;
      if (!roleId) {
        const created = createRoleInDraft(draft, role);
        createdRoles.push(created);
        roleId = created.id;
      }
    }
    if (!roleId) throw new Error('Please choose a role.');
    return { ...item, name, instructions, roleId };
  });

  let remaining = MAX_PINNED_MINIONS - draft.minions.filter((m) => m.pinnedAt !== null).length;
  let hiredMinions = hires.reverse().map((item) => {
    const m = createMinionInDraft(draft, item);
    if (input.saveBusinessBriefToMemory && brief) {
      draft.memoryByMinionId[m.id] = '# Memory — ' + m.name + '\n\n## About the business\n\n' +
        brief + '\n\n## Ongoing work\n\n## Things to remember\n';
    }
    return m;
  }).reverse().map((m, i) => {
    if (!input.minions[i]?.pin || remaining <= 0) return m;
    remaining -= 1;
    return setMinionPinnedInDraft(draft, m.id, true);
  });

  const pinned = hiredMinions.filter((m) => m.pinnedAt !== null);
  const leadMinion =
    hiredMinions.find((m) => m.roleId === 'ceo') ?? pinned[0] ?? hiredMinions[0]!;
  const leadMinionId = leadMinion.id;

  if (hiredMinions.length >= 2) {
    hiredMinions = hiredMinions.map((m) =>
      m.id === leadMinionId ? m : setMinionManagerInDraft(draft, m.id, leadMinionId),
    );
  }

  let createdChannel: Channel | null = null;
  if (input.createTeamChannel && hiredMinions.length >= 2) {
    createdChannel = createChannelInDraft(draft, {
      name: 'Team HQ',
      description: 'Shared channel for team updates and @mention handoffs',
      memberIds: hiredMinions.map((m) => m.id),
    });
  }

  writeBrowserDb(draft);
  return {
    createdRoles,
    hiredMinions,
    pinnedCount: pinned.length,
    leadMinionId,
    createdChannel,
  };
}

// ---- Org Chart, Delegations & Channels (B4) ----

function setMinionManagerInDraft(
  db: BrowserDbState,
  minionId: string,
  managerId: string | null,
): Minion {
  const existing = db.minions.find((m) => m.id === minionId);
  if (!existing) throw new Error('Minion was not found.');
  const cleanManager = managerId?.trim() ? managerId.trim() : null;

  if (cleanManager) {
    if (cleanManager === minionId) {
      throw new Error('A minion cannot report to itself.');
    }
    const visited = new Set<string>([minionId]);
    let cursor: Minion | undefined = db.minions.find((m) => m.id === cleanManager);
    if (!cursor) throw new Error('Selected manager was not found.');
    while (cursor) {
      if (visited.has(cursor.id)) {
        throw new Error('That would create a circular reporting loop. Pick a different manager.');
      }
      visited.add(cursor.id);
      cursor = cursor.managerId
        ? db.minions.find((m) => m.id === cursor!.managerId)
        : undefined;
    }
  }

  const updated: Minion = { ...existing, managerId: cleanManager, updatedAt: Date.now() };
  Object.assign(db, {
    ...db,
    minions: db.minions.map((m) => (m.id === minionId ? updated : m)),
  });
  return updated;
}

function channelFields(db: BrowserDbState, input: CreateChannelInput) {
  const cleanName = plainText(input.name.trim().replace(/^#+/, '')).trim();
  if (!cleanName) throw new Error('Channel name is required.');
  if (/\p{Cc}/u.test(cleanName)) throw new Error('Keep the channel name on one line.');
  if (Array.from(cleanName).length > 60) throw new Error('Channel name must be 60 characters or fewer.');
  const cleanDesc = plainText(input.description ?? '').replace(/\s+/g, ' ').trim();
  if (Array.from(cleanDesc).length > 240) throw new Error('Channel topic must be 240 characters or fewer.');
  const memberIds = [...new Set(input.memberIds.map((id) => id.trim()).filter(Boolean))];
  if (!memberIds.length || memberIds.some((id) => !db.minions.some((m) => m.id === id))) {
    throw new Error('Check your teammates and select at least one.');
  }
  return { cleanName, cleanDesc, memberIds };
}

function createChannelInDraft(db: BrowserDbState, input: CreateChannelInput): Channel {
  const { cleanName, cleanDesc, memberIds } = channelFields(db, input);
  const now = Date.now();
  const channel: Channel = {
    id: randomHexId(),
    name: cleanName,
    description: cleanDesc,
    memberIds,
    lastMessagePreview: null,
    lastMessageAt: null,
    createdAt: now,
    updatedAt: now,
  };
  Object.assign(db, {
    ...db,
    channels: [channel, ...db.channels],
    messagesByChannelId: {
      ...db.messagesByChannelId,
      [channel.id]: [],
    },
  });
  return channel;
}

export async function setMinionManager(
  minionId: string,
  managerId: string | null,
): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_manager', { minionId, managerId });
  }
  const draft = { ...readBrowserDb() };
  const updated = setMinionManagerInDraft(draft, minionId, managerId);
  writeBrowserDb(draft);
  return updated;
}

export async function autoOrganizeTeam(): Promise<Minion[]> {
  if (isTauriEnvironment()) {
    return invoke<Minion[]>('auto_organize_team');
  }
  const draft = { ...readBrowserDb() };
  if (draft.minions.length < 2) return draft.minions;
  const roots = draft.minions.filter((m) => m.managerId === null);
  const lead = roots.find((m) => m.roleId === 'ceo') ??
    roots.sort((a, b) => (a.pinnedAt ?? Infinity) - (b.pinnedAt ?? Infinity))[0];
  if (!lead) throw new Error('Check your team’s reporting lines.');
  for (const m of draft.minions) {
    if (m.id !== lead.id && m.managerId === null) {
      setMinionManagerInDraft(draft, m.id, lead.id);
    }
  }
  writeBrowserDb(draft);
  return listMinions();
}

export async function listThreadDelegations(threadId: string, messageIds: string[]): Promise<DelegationRecord[]> {
  if (isTauriEnvironment()) {
    return invoke<DelegationRecord[]>('list_thread_delegations', { threadId, messageIds });
  }
  return (readBrowserDb().delegationsByThreadId[threadId] ?? []).filter((d) => messageIds.includes(d.parentMessageId));
}

export async function subscribeTeamDelegationEvents(
  handler: (event: TeamDelegationEvent) => void,
): Promise<() => void> {
  if (isTauriEnvironment()) {
    return listen<TeamDelegationEvent>('team:delegation', (ev) => {
      handler(ev.payload);
    });
  }
  browserDelegationListeners.add(handler);
  return () => {
    browserDelegationListeners.delete(handler);
  };
}

export async function listChannels(): Promise<Channel[]> {
  if (isTauriEnvironment()) {
    return invoke<Channel[]>('list_channels');
  }
  const db = readBrowserDb();
  return [...db.channels].sort(
    (a, b) => (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt),
  );
}

export async function createChannel(input: CreateChannelInput): Promise<Channel> {
  if (isTauriEnvironment()) {
    return invoke<Channel>('create_channel', { input });
  }
  const draft = { ...readBrowserDb() };
  const created = createChannelInDraft(draft, input);
  writeBrowserDb(draft);
  return created;
}

export async function updateChannel(input: UpdateChannelInput): Promise<Channel> {
  if (isTauriEnvironment()) {
    return invoke<Channel>('update_channel', { input });
  }
  const db = readBrowserDb();
  const existing = db.channels.find((c) => c.id === input.id);
  if (!existing) throw new Error('Channel was not found.');
  const { cleanName, cleanDesc, memberIds } = channelFields(db, input);
  if (existing.memberIds.some((id) => !memberIds.includes(id))) {
    await stopChannelGeneration(input.id);
  }
  const updated: Channel = {
    ...existing,
    name: cleanName,
    description: cleanDesc,
    memberIds,
    updatedAt: Date.now(),
  };
  writeBrowserDb({
    ...readBrowserDb(),
    channels: readBrowserDb().channels.map((c) => (c.id === updated.id ? updated : c)),
  });
  return updated;
}

export async function deleteChannel(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_channel', { id });
    return;
  }
  clearChatTimers(`channel:${id}`);
  const db = readBrowserDb();
  const nextMsgs = { ...db.messagesByChannelId };
  delete nextMsgs[id];
  writeBrowserDb({
    ...db,
    channels: db.channels.filter((c) => c.id !== id),
    messagesByChannelId: nextMsgs,
  });
}

export async function listChannelMessages(
  channelId: string,
  limit = 50,
  beforeId?: string | null,
): Promise<ChannelMessagePage> {
  if (isTauriEnvironment()) {
    return invoke<ChannelMessagePage>('list_channel_messages', {
      channelId,
      limit,
      beforeId: beforeId ?? null,
    });
  }
  const db = readBrowserDb();
  if (!db.channels.some((c) => c.id === channelId)) throw new Error('Channel was not found.');
  const all = db.messagesByChannelId[channelId] ?? [];
  const endIndex = beforeId ? Math.max(0, all.findIndex((m) => m.id === beforeId)) : all.length;
  const startIndex = Math.max(0, endIndex - Math.min(200, Math.max(1, limit)));
  const slice = all.slice(startIndex, endIndex);
  const hasMore = startIndex > 0;
  return {
    messages: slice,
    hasMore,
    nextBeforeId: hasMore ? (slice[0]?.id ?? null) : null,
  };
}

export async function sendChannelMessage(
  channelId: string,
  content: string,
  detectedDefault: CliProviderId | null = null,
): Promise<SendChannelMessageAck> {
  if (isTauriEnvironment()) {
    return invoke<SendChannelMessageAck>('send_channel_message', {
      channelId,
      content,
      detectedDefault,
    });
  }
  const { browserSendChannelMessage } = await import('./browserReplies');
  return browserSendChannelMessage(browserRuntime, channelId, content, detectedDefault);
}

export async function stopChannelGeneration(channelId: string): Promise<boolean> {
  if (isTauriEnvironment()) {
    return invoke<boolean>('stop_channel_generation', { channelId });
  }
  const key = `channel:${channelId}`;
  const hadTimers = browserActiveTimers.has(key);
  clearChatTimers(key);
  const db = readBrowserDb();
  const msgs = db.messagesByChannelId[channelId] ?? [];
  const turnId = [...msgs].reverse().find((m) => m.senderType === 'user')?.id;
  if (!turnId) return false;
  let changed = false;
  const updated = msgs.map((m) => {
    if (m.status !== 'streaming') return m;
    changed = true;
    const message = { ...m, status: 'stopped' as const, completedAt: Date.now() };
    emitBrowserChannelEvent({
      turnId, kind: 'done', channelId, messageId: m.id, minionId: m.senderMinionId,
      delta: null, toolEvent: null, message, error: null,
    });
    return message;
  });
  if (changed) {
    writeBrowserDb({
      ...db,
      messagesByChannelId: { ...db.messagesByChannelId, [channelId]: updated },
    });
  }
  emitBrowserChannelEvent({
    turnId,
    kind: 'wave_done',
    channelId,
    messageId: null,
    minionId: null,
    delta: null,
    toolEvent: null,
    message: null,
    error: null,
  });
  return hadTimers || changed;
}

export async function subscribeChannelEvents(
  handler: (event: ChannelStreamEvent) => void,
): Promise<() => void> {
  if (isTauriEnvironment()) {
    return listen<ChannelStreamEvent>('channel:event', (ev) => {
      handler(ev.payload);
    });
  }
  browserChannelListeners.add(handler);
  return () => {
    browserChannelListeners.delete(handler);
  };
}

// ---------------------------------------------------------------------------
// Connected Apps & Approval Cards (B5)
// ---------------------------------------------------------------------------

const BROWSER_STARTER_APPS: readonly StarterAppCatalogItem[] = [
  {
    slug: 'gmail',
    toolkit: 'gmail',
    name: 'Gmail',
    category: 'email',
    iconKey: 'mail',
    description: 'Read inbox threads and draft or send customer emails with your approval.',
    sampleReadAction: 'Search recent customer threads',
    sampleGatedAction: 'Send email reply (approval card)',
  },
  {
    slug: 'google-calendar',
    toolkit: 'googlecalendar',
    name: 'Google Calendar',
    category: 'calendar',
    iconKey: 'calendar',
    description: 'Check upcoming meetings and book or reschedule invites with your approval.',
    sampleReadAction: 'List this week’s meetings',
    sampleGatedAction: 'Send calendar invite (approval card)',
  },
  {
    slug: 'slack',
    toolkit: 'slack',
    name: 'Slack',
    category: 'messaging',
    iconKey: 'message',
    description: 'Follow channel updates and post team messages with your approval.',
    sampleReadAction: 'Read recent channel messages',
    sampleGatedAction: 'Post message to channel (approval card)',
  },
  {
    slug: 'notion',
    toolkit: 'notion',
    name: 'Notion',
    category: 'docs',
    iconKey: 'book',
    description: 'Search company docs and create or update pages with your approval.',
    sampleReadAction: 'Search wiki and notes',
    sampleGatedAction: 'Create or edit Notion page (approval card)',
  },
  {
    slug: 'hubspot',
    toolkit: 'hubspot',
    name: 'HubSpot',
    category: 'crm',
    iconKey: 'briefcase',
    description: 'Look up contacts and deals, and update pipeline stages with your approval.',
    sampleReadAction: 'Look up leads and pipeline',
    sampleGatedAction: 'Update deal or contact (approval card)',
  },
  {
    slug: 'stripe',
    toolkit: 'stripe',
    name: 'Stripe',
    category: 'payments',
    iconKey: 'credit-card',
    description: 'Review balances and invoices; refunds, charges, and payouts always pause for approval.',
    sampleReadAction: 'Check revenue and open invoices',
    sampleGatedAction: 'Issue refund or invoice (approval card)',
  },
  {
    slug: 'quickbooks',
    toolkit: 'quickbooks',
    name: 'QuickBooks',
    category: 'accounting',
    iconKey: 'receipt',
    description: 'Inspect cash flow, bills, and expenses; creating or paying entries requires approval.',
    sampleReadAction: 'Review profit and unpaid bills',
    sampleGatedAction: 'Create invoice or bill (approval card)',
  },
  {
    slug: 'google-sheets',
    toolkit: 'googlesheets',
    name: 'Google Sheets',
    category: 'spreadsheets',
    iconKey: 'table',
    description: 'Read KPI spreadsheets and append or update rows with your approval.',
    sampleReadAction: 'Read tracker rows',
    sampleGatedAction: 'Update spreadsheet cells (approval card)',
  },
];

function previewToolsForSlug(slug: string, name: string): AppToolSummary[] {
  switch (slug) {
    case 'gmail':
      return [
        { name: 'gmail_list_messages', title: 'List Messages', description: 'Search and read inbox threads', riskLevel: 'read' },
        { name: 'gmail_get_thread', title: 'Read Thread', description: 'Open an email thread', riskLevel: 'read' },
        { name: 'gmail_send_email', title: 'Send Email', description: 'Send an email from your Gmail account', riskLevel: 'send' },
      ];
    case 'stripe':
      return [
        { name: 'stripe_get_balance', title: 'Get Balance', description: 'Check current account balance', riskLevel: 'read' },
        { name: 'stripe_list_invoices', title: 'List Invoices', description: 'Review recent customer invoices', riskLevel: 'read' },
        { name: 'stripe_create_invoice', title: 'Create Invoice', description: 'Issue and send an invoice to a customer', riskLevel: 'money' },
        { name: 'stripe_create_refund', title: 'Create Refund', description: 'Refund a customer payment', riskLevel: 'money' },
      ];
    case 'slack':
      return [
        { name: 'slack_list_channels', title: 'List Channels', description: 'Read channel list and topics', riskLevel: 'read' },
        { name: 'slack_post_message', title: 'Post Message', description: 'Post a message to a Slack channel', riskLevel: 'send' },
      ];
    case 'hubspot':
      return [
        { name: 'hubspot_search_contacts', title: 'Search Contacts', description: 'Look up CRM contacts and companies', riskLevel: 'read' },
        { name: 'hubspot_update_deal', title: 'Update Deal', description: 'Update deal stage or value', riskLevel: 'write' },
      ];
    case 'quickbooks':
      return [
        { name: 'quickbooks_list_invoices', title: 'List Invoices', description: 'Inspect open invoices and receivables', riskLevel: 'read' },
        { name: 'quickbooks_create_invoice', title: 'Create Invoice', description: 'Create a customer invoice', riskLevel: 'money' },
      ];
    default:
      return [
        { name: `${slug}_list_items`, title: `List ${name} Items`, description: `Read records from ${name}`, riskLevel: 'read' },
        { name: `${slug}_update_item`, title: `Update ${name}`, description: `Update records in ${name}`, riskLevel: 'write' },
      ];
  }
}

export async function listStarterApps(): Promise<StarterAppCatalogItem[]> {
  if (isTauriEnvironment()) {
    return invoke<StarterAppCatalogItem[]>('list_starter_apps');
  }
  return [...BROWSER_STARTER_APPS];
}

export async function getComposioStatus(): Promise<ComposioConfigStatus> {
  if (isTauriEnvironment()) {
    return invoke<ComposioConfigStatus>('get_composio_status');
  }
  const key = readBrowserDb().composioMaskedKey;
  return { configured: Boolean(key), maskedKey: key };
}

export async function setComposioApiKey(apiKey: string): Promise<ComposioConfigStatus> {
  if (isTauriEnvironment()) {
    return invoke<ComposioConfigStatus>('set_composio_api_key', { apiKey });
  }
  const trimmed = apiKey.trim();
  const masked = !trimmed
    ? null
    : trimmed.length <= 6
      ? '••••••'
      : `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
  const db = readBrowserDb();
  writeBrowserDb({ ...db, composioMaskedKey: masked });
  return { configured: Boolean(masked), maskedKey: masked };
}

export async function listConnectedApps(): Promise<ConnectedApp[]> {
  if (isTauriEnvironment()) {
    return invoke<ConnectedApp[]>('list_connected_apps');
  }
  return [...readBrowserDb().connectedApps];
}

export async function connectComposioApp(
  input: ConnectComposioAppInput,
): Promise<ConnectComposioAppResult> {
  if (isTauriEnvironment()) {
    return invoke<ConnectComposioAppResult>('connect_composio_app', { input });
  }
  const db = readBrowserDb();
  if (!db.composioMaskedKey) {
    throw new Error('Save your Composio API key first to connect starter business apps.');
  }
  const slug = slugifyName(input.name || input.toolkit);
  const now = Date.now();
  const tools = previewToolsForSlug(slug, input.name);
  const existing = db.connectedApps.find((a) => a.slug === slug);
  const app: ConnectedApp = existing
    ? {
        ...existing,
        name: input.name.trim(),
        category: input.category ?? existing.category,
        iconKey: input.iconKey ?? existing.iconKey,
        status: 'connected',
        tools,
        lastTestedAt: now,
        lastError: null,
        updatedAt: now,
      }
    : {
        id: randomHexId(),
        kind: 'composio',
        slug,
        name: input.name.trim(),
        category: input.category ?? 'custom',
        iconKey: input.iconKey ?? 'plug',
        status: 'connected',
        configJson: JSON.stringify({ toolkit: input.toolkit }),
        tools,
        lastTestedAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
  writeBrowserDb({
    ...db,
    connectedApps: existing
      ? db.connectedApps.map((a) => (a.id === app.id ? app : a))
      : [...db.connectedApps, app],
  });
  return { app, authUrl: null };
}

export async function saveDirectMcpApp(input: DirectMcpAppInput): Promise<ConnectedApp> {
  if (isTauriEnvironment()) {
    return invoke<ConnectedApp>('save_direct_mcp_app', { input });
  }
  const name = input.name.trim();
  if (!name) throw new Error('App name is required.');
  if (input.kind === 'mcp_http') {
    const url = (input.url ?? '').trim();
    if (!/^https?:\/\/\S+/i.test(url)) {
      throw new Error('Server address must start with https:// or http://.');
    }
  } else if (!(input.command ?? '').trim()) {
    throw new Error('Enter a valid command name or path.');
  }

  const db = readBrowserDb();
  const now = Date.now();
  const existing = input.id ? db.connectedApps.find((a) => a.id === input.id) : undefined;
  const slug = existing?.slug ?? slugifyName(name);
  const configJson =
    input.kind === 'mcp_http'
      ? JSON.stringify({
          url: (input.url ?? '').trim(),
          hasSecretHeaders: Object.keys(input.headers ?? {}).length > 0,
          headerNames: Object.keys(input.headers ?? {}),
        })
      : JSON.stringify({
          command: (input.command ?? '').trim(),
          args: input.args ?? [],
          hasSecretEnv: Object.keys(input.env ?? {}).length > 0,
          envNames: Object.keys(input.env ?? {}),
        });
  const tools = previewToolsForSlug(slug, name);
  const app: ConnectedApp = existing
    ? {
        ...existing,
        name,
        category: input.category ?? existing.category,
        iconKey: input.iconKey ?? existing.iconKey,
        status: 'connected',
        configJson,
        tools,
        lastTestedAt: now,
        lastError: null,
        updatedAt: now,
      }
    : {
        id: randomHexId(),
        kind: input.kind,
        slug,
        name,
        category: input.category ?? 'custom',
        iconKey: input.iconKey ?? 'plug',
        status: 'connected',
        configJson,
        tools,
        lastTestedAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
  writeBrowserDb({
    ...db,
    connectedApps: existing
      ? db.connectedApps.map((a) => (a.id === app.id ? app : a))
      : [...db.connectedApps, app],
  });
  return app;
}

export async function testConnectedApp(appId: string): Promise<ConnectedApp> {
  if (isTauriEnvironment()) {
    return invoke<ConnectedApp>('test_connected_app', { appId });
  }
  const db = readBrowserDb();
  const existing = db.connectedApps.find((a) => a.id === appId);
  if (!existing) throw new Error('Connected app was not found.');
  const now = Date.now();
  const updated: ConnectedApp = {
    ...existing,
    status: 'connected',
    tools: existing.tools.length > 0 ? existing.tools : previewToolsForSlug(existing.slug, existing.name),
    lastTestedAt: now,
    lastError: null,
    updatedAt: now,
  };
  writeBrowserDb({
    ...db,
    connectedApps: db.connectedApps.map((a) => (a.id === appId ? updated : a)),
  });
  return updated;
}

export async function deleteConnectedApp(appId: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_connected_app', { appId });
    return;
  }
  const db = readBrowserDb();
  writeBrowserDb({
    ...db,
    connectedApps: db.connectedApps.filter((a) => a.id !== appId),
    minionAppPermissions: db.minionAppPermissions.filter((p) => p.appId !== appId),
  });
}

export async function listAllMinionAppPermissions(): Promise<MinionAppPermission[]> {
  if (isTauriEnvironment()) {
    return invoke<MinionAppPermission[]>('list_all_minion_app_permissions');
  }
  return [...readBrowserDb().minionAppPermissions];
}

export async function setMinionAppPermission(
  minionId: string,
  appId: string,
  accessMode: AppAccessMode,
): Promise<MinionAppPermission | null> {
  if (isTauriEnvironment()) {
    return invoke<MinionAppPermission | null>('set_minion_app_permission', {
      minionId,
      appId,
      accessMode,
    });
  }
  const db = readBrowserDb();
  const remaining = db.minionAppPermissions.filter(
    (p) => !(p.minionId === minionId && p.appId === appId),
  );
  if (accessMode === 'off') {
    writeBrowserDb({ ...db, minionAppPermissions: remaining });
    return null;
  }
  const perm: MinionAppPermission = {
    minionId,
    appId,
    accessMode,
    updatedAt: Date.now(),
  };
  writeBrowserDb({ ...db, minionAppPermissions: [...remaining, perm] });
  return perm;
}

export async function listThreadApprovals(threadId: string): Promise<ActionApproval[]> {
  if (isTauriEnvironment()) {
    return invoke<ActionApproval[]>('list_thread_approvals', { threadId });
  }
  return readBrowserDb().actionApprovals.filter((a) => a.threadId === threadId);
}

export async function listChannelApprovals(channelId: string): Promise<ActionApproval[]> {
  if (isTauriEnvironment()) {
    return invoke<ActionApproval[]>('list_channel_approvals', { channelId });
  }
  return readBrowserDb().actionApprovals.filter((a) => a.channelId === channelId);
}

export async function listPendingApprovals(): Promise<ActionApproval[]> {
  if (isTauriEnvironment()) {
    return invoke<ActionApproval[]>('list_pending_approvals');
  }
  return readBrowserDb().actionApprovals.filter(
    (a) => a.status === 'pending' || a.status === 'approved' || a.status === 'running',
  );
}

export async function decideActionApproval(
  approvalId: string,
  approved: boolean,
  note?: string | null,
): Promise<ActionApproval> {
  if (isTauriEnvironment()) {
    return invoke<ActionApproval>('decide_action_approval', {
      approvalId,
      approved,
      note: note ?? null,
    });
  }
  const db = readBrowserDb();
  const existing = db.actionApprovals.find((a) => a.id === approvalId);
  if (!existing) throw new Error('Approval card was not found.');
  if (existing.status !== 'pending') return existing;

  const now = Date.now();
  const cleanNote = note?.trim() ? note.trim() : null;
  const updated: ActionApproval = {
    ...existing,
    status: approved ? 'completed' : 'declined',
    decisionNote: cleanNote,
    resultSummary: approved
      ? `${existing.actionTitle} completed in ${existing.appName}.`
      : cleanNote
        ? `Declined by owner: ${cleanNote}`
        : 'Declined by owner.',
    decidedAt: now,
    completedAt: now,
  };
  writeBrowserDb({
    ...db,
    actionApprovals: db.actionApprovals.map((a) => (a.id === approvalId ? updated : a)),
  });
  emitBrowserApprovalEvent({ kind: 'updated', approval: updated });

  const resolver = browserPendingApprovalResolvers.get(approvalId);
  if (resolver) {
    browserPendingApprovalResolvers.delete(approvalId);
    resolver(approved, cleanNote);
  }
  return updated;
}

export async function subscribeActionApprovalEvents(
  handler: (event: ActionApprovalEvent) => void,
): Promise<() => void> {
  if (isTauriEnvironment()) {
    return listen<ActionApprovalEvent>('actions:approval', (ev) => {
      handler(ev.payload);
    });
  }
  browserApprovalListeners.add(handler);
  return () => {
    browserApprovalListeners.delete(handler);
  };
}
