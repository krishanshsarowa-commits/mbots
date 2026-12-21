import { ROLE_TONE_OPTIONS } from '../ui/roleTones';
import { plainText, wordPreview } from './ownerText';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { MINION_CHARACTERS, MINION_PALETTE_IDS, type MinionCharacterId, type MinionPaletteId } from '../minions';
import type { RoleTone } from '../ui';
import { isTauriEnvironment } from './tauri';
import type { BrowserProviderAccountRecord } from './browserProviders';
import type { BrowserUsageState } from './browserUsage';

export type PermissionLevel = 'full' | 'auto_edits' | 'ask';
export type CliProviderId = 'codex' | 'claude' | 'opencode' | 'antigravity';
export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type ModelSelectionMode = 'fixed' | 'auto';
export type AutoCostPreference = 'balanced' | 'save_cost' | 'best_quality';
export type FallbackState = 'used_backup' | 'used_auto_fallback' | 'blocked_after_action';
export type AutoTurnKind = 'chat' | 'delegation' | 'channel' | 'schedule' | 'briefing_digest';
export type AutoTaskTier = 'quick' | 'standard' | 'deep' | 'tool_action';

export interface BotChoice {
  selectionMode?: ModelSelectionMode;
  accountId: string | null;
  modelId: string | null;
  reasoningEffort: ReasoningEffort | null;
}

export interface KnowledgeCitation {
  itemId: string;
  title: string;
  filename: string;
  versionNumber: number;
  restoredFromVersion: number | null;
  sha256Prefix: string | null;
  knowledgeScope: string;
}

export interface AutoSelectionPreview {
  available: boolean;
  costPreference: AutoCostPreference;
  taskTier: AutoTaskTier;
  accountId: string | null;
  accountName: string | null;
  providerId: CliProviderId | null;
  modelId: string | null;
  selectionReason: string;
  eligibleCount: number;
  skippedExhaustedCount: number;
  skippedExcludedCount: number;
  knowledgeIsolationRequired?: boolean;
  skippedUnisolatedCount?: number;
}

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
  providerAccountId?: string | null;
  modelSelectionMode?: ModelSelectionMode;
  modelId: string | null;
  reasoningEffort?: ReasoningEffort | null;
  backupProviderId: CliProviderId | null;
  backupProviderAccountId?: string | null;
  backupModelId: string | null;
  permissionLevel: PermissionLevel;
  computerAssignmentMode?: 'pinned' | 'auto';
  assignedComputerId?: string | null;
  remoteAccountId?: string | null;
  lastMessagePreview: string | null;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MinionInstructions {
  content: string;
  recreated: boolean;
}

export type ProviderAccountProfileKind = 'system' | 'isolated';
export type ProviderAccountState =
  | 'ready'
  | 'needs_sign_in'
  | 'not_installed'
  | 'disabled'
  | 'needs_attention';

export interface ProviderAccount {
  id: string;
  computerId: string;
  providerId: CliProviderId;
  name: string;
  profileKind: ProviderAccountProfileKind;
  profileSlug: string | null;
  binaryOverride: string | null;
  defaultModel: string | null;
  enabled: boolean;
  autoEligible?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderCapabilities {
  providerId: CliProviderId;
  name: string;
  supportsIsolatedAccounts: boolean;
  isolationMechanism: string | null;
  unsupportedReason: string | null;
  supportsKnowledgeIsolation?: boolean;
  knowledgeIsolationMechanism?: string | null;
  knowledgeIsolationUnsupportedReason?: string | null;
  recoveryHint: string;
  installHint: string;
  loginCommand: string;
  logoutCommand: string;
}

export interface ProviderAccountStatus {
  id: string;
  computerId: string;
  providerId: CliProviderId;
  providerName: string;
  name: string;
  profileKind: ProviderAccountProfileKind;
  profileDir: string | null;
  binaryOverride: string | null;
  defaultModel: string | null;
  enabled: boolean;
  autoEligible?: boolean;
  binaryPath: string | null;
  installed: boolean;
  signedIn: boolean;
  ready: boolean;
  state: ProviderAccountState;
  version: string | null;
  statusNote: string;
  models: string[];
  modelVariants?: Record<string, ReasoningEffort[]>;
  verifiedFreeModels?: string[];
  installHint: string;
  loginCommand: string;
  manualLoginCommand: string;
  supportsIsolatedAccounts: boolean;
  supportsKnowledgeIsolation?: boolean;
  affectedMinionCount: number;
}

export interface AccountTestResult {
  accountId: string;
  ok: boolean;
  state: ProviderAccountState;
  summary: string;
  diagnostics: string[];
  recoverySteps: string[];
  status: ProviderAccountStatus;
}

export interface AccountSignInResult {
  accountId: string;
  started: boolean;
  completed: boolean;
  requiresTerminal: boolean;
  unsupported: boolean;
  message: string;
  manualCommand: string;
  recoverySteps: string[];
  status: ProviderAccountStatus;
}

export interface CreateProviderAccountInput {
  computerId?: string;
  providerId: CliProviderId;
  name: string;
  defaultModel?: string | null;
  binaryOverride?: string | null;
}

export interface UpdateProviderAccountInput {
  id: string;
  name: string;
  defaultModel?: string | null;
  binaryOverride?: string | null;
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
  modelVariants?: Record<string, ReasoningEffort[]>;
  verifiedFreeModels?: string[];
  installHint: string;
  loginCommand: string;
}

export interface Thread {
  id: string;
  minionId: string;
  title: string;
  isMain: boolean;
  cliProvider: CliProviderId | null;
  cliAccountId?: string | null;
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
  selectionMode?: ModelSelectionMode | null;
  selectionReason?: string | null;
  fallbackState?: FallbackState | null;
  fallbackReason?: string | null;
  knowledgeCitations?: KnowledgeCitation[];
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
  selectionMode?: ModelSelectionMode | null;
  selectionReason?: string | null;
  fallbackState?: FallbackState | null;
  fallbackReason?: string | null;
  knowledgeCitations?: KnowledgeCitation[];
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
  accountId?: string | null;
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
  choice?: BotChoice | null;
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
  signInOpened: boolean;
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

// ---- Minion Browser & Show Me Workflows (B6) ----

export type BrowserAccessMode = 'off' | 'read_only' | 'interactive';

export interface DetectedBrowser {
  kind: 'chrome' | 'edge' | 'brave' | 'chromium' | 'custom' | string;
  name: string;
  path: string;
}

export interface MinionBrowserSettings {
  minionId: string;
  accessMode: BrowserAccessMode;
  headless: boolean;
  startUrl: string;
  updatedAt: number;
}

export interface MinionBrowserStatus {
  minionId: string;
  running: boolean;
  headless: boolean;
  recording: boolean;
  currentUrl: string;
  currentTitle: string;
  recordedStepsCount: number;
  profileExists: boolean;
}

export type BrowserWorkflowStepKind =
  | 'navigate'
  | 'click'
  | 'fill'
  | 'select'
  | 'press_key'
  | 'wait';

export interface BrowserWorkflowStep {
  id: string;
  kind: BrowserWorkflowStepKind;
  label: string;
  url?: string | null;
  selector?: string | null;
  role?: string | null;
  targetName?: string | null;
  value?: string | null;
  key?: string | null;
  sensitive: boolean;
}

export interface BrowserWorkflow {
  id: string;
  minionId: string;
  name: string;
  description: string;
  startUrl: string;
  steps: BrowserWorkflowStep[];
  lastRunAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface BrowserUiEvent {
  kind: 'status' | 'show_me_step' | 'show_me_stopped';
  minionId: string;
  status: MinionBrowserStatus | null;
  step: BrowserWorkflowStep | null;
}

export interface SetBrowserSettingsInput {
  minionId: string;
  accessMode: BrowserAccessMode;
  headless: boolean;
  startUrl?: string;
}

export interface SaveWorkflowInput {
  id?: string | null;
  minionId: string;
  name: string;
  description?: string;
  startUrl?: string;
  steps: BrowserWorkflowStep[];
}

export interface WorkflowReplayResult {
  workflowId: string;
  workflowName: string;
  stepsExecuted: number;
  skippedSensitiveSteps: number;
  finalUrl: string;
  finalTitle: string;
  summary: string;
  screenshotDataUrl: string | null;
}

// ---- Scheduled Automations, Backup Models & Morning Briefing (B7) ----

export type ScheduleKind = 'daily' | 'weekdays' | 'weekly' | 'interval_hours' | 'monthly';
export type DeliveryMode = 'briefing_and_chat' | 'briefing_only' | 'dedicated_thread';

export interface FinishCheckConfig {
  requireNonEmpty: boolean;
  requiredTerms: string[];
  checkInstructions: string;
  maxRetries: number;
}

export interface Automation {
  id: string;
  minionId: string;
  name: string;
  prompt: string;
  workflowId: string | null;
  scheduleKind: ScheduleKind;
  scheduleTime: string;
  scheduleDays: number[];
  intervalHours: number;
  enabled: boolean;
  catchUpMissed: boolean;
  deliveryMode: DeliveryMode;
  finishCheck: FinishCheckConfig;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SaveAutomationInput {
  id?: string | null;
  minionId: string;
  name: string;
  prompt: string;
  workflowId?: string | null;
  scheduleKind: ScheduleKind;
  scheduleTime?: string;
  scheduleDays?: number[];
  intervalHours?: number;
  enabled?: boolean;
  catchUpMissed?: boolean;
  deliveryMode?: DeliveryMode;
  finishCheck?: FinishCheckConfig;
}

export interface AutomationRun {
  id: string;
  automationId: string | null;
  minionId: string | null;
  minionName: string;
  minionRoleName: string;
  minionCharacterId: MinionCharacterId;
  minionPaletteId: MinionPaletteId;
  automationName: string;
  triggerKind: 'scheduled' | 'manual' | 'catch_up' | 'briefing' | 'missed';
  status: 'running' | 'completed' | 'needs_approval' | 'failed' | 'stopped' | 'missed';
  providerId: CliProviderId | null;
  modelId: string | null;
  usedBackupModel: boolean;
  backupReason: string | null;
  finishCheckPassed: boolean | null;
  finishCheckSummary: string | null;
  retryCount: number;
  summaryMarkdown: string;
  threadId: string | null;
  messageId: string | null;
  errorText: string | null;
  selectionMode?: ModelSelectionMode | null;
  selectionReason?: string | null;
  fallbackState?: FallbackState | null;
  fallbackReason?: string | null;
  knowledgeCitations?: KnowledgeCitation[];
  occurrenceKey?: string | null;
  scheduledForAt?: number | null;
  acknowledgedAt: number | null;
  startedAt: number;
  completedAt: number | null;
}

export type CalendarViewMode = 'day' | 'week' | 'month';

export interface CalendarOccurrence {
  occurrenceKey: string;
  kind: 'scheduled' | 'run' | 'followup';
  automationId: string | null;
  runId: string | null;
  minionId: string | null;
  minionName: string;
  minionRoleName: string;
  minionCharacterId: MinionCharacterId;
  minionPaletteId: MinionPaletteId;
  title: string;
  scheduleKind: ScheduleKind | 'one_time' | null;
  scheduleTime: string | null;
  scheduleSummary: string | null;
  scheduledForAt: number;
  startedAt: number | null;
  completedAt: number | null;
  status:
    | 'scheduled'
    | 'running'
    | 'needs_approval'
    | 'completed'
    | 'failed'
    | 'stopped'
    | 'missed';
  triggerKind: 'scheduled' | 'manual' | 'catch_up' | 'briefing' | 'missed' | 'followup';
  isNextRun: boolean;
  clockAdjusted: boolean;
  clockNote: string | null;
  catchUpMissed: boolean;
  summaryMarkdown: string | null;
  errorText: string | null;
  threadId: string | null;
  workflowId: string | null;
  selectionMode?: ModelSelectionMode | null;
  selectionReason?: string | null;
  fallbackState?: FallbackState | null;
  knowledgeCitations?: KnowledgeCitation[];
  followupId?: string | null;
  dealId?: string | null;
  contactId?: string | null;
  companyId?: string | null;
  recipientEmail?: string | null;
  draftRevision?: number | null;
}

export interface CalendarRangeSnapshot {
  rangeStartMs: number;
  rangeEndMs: number;
  nowMs: number;
  timezoneLabel: string;
  utcOffsetMinutes: number;
  clockReconciledCount: number;
  occurrences: CalendarOccurrence[];
  upcoming: CalendarOccurrence[];
}

export interface AutomationUiEvent {
  kind: 'run_started' | 'run_updated' | 'briefing_updated';
  run: AutomationRun | null;
}

export interface MorningBriefingSnapshot {
  greeting: string;
  runs: AutomationRun[];
  pendingApprovals: ActionApproval[];
  unreadCount: number;
  completedCount: number;
  backupUsedCount: number;
  needsApprovalCount: number;
  failedCount: number;
  latestDigest: AutomationRun | null;
}

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  note: string;
}

export interface StarterAutomationTemplate {
  id: string;
  name: string;
  roleHint: string;
  scheduleKind: ScheduleKind;
  scheduleTime: string;
  scheduleDays: number[];
  prompt: string;
  requiredTerms: string[];
  checkInstructions: string;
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
  minionBrowserSettings: Record<string, MinionBrowserSettings>;
  browserWorkflows: BrowserWorkflow[];
  automations: Automation[];
  automationRuns: AutomationRun[];
  autostartEnabled: boolean;
  providerAccounts?: BrowserProviderAccountRecord[];
  usageState?: BrowserUsageState;
}

const STORAGE_KEY = 'mbots:browser-db:v2';
let memoryFallback: BrowserDbState | null = null;
let fallbackIdCounter = 1;
const browserChatListeners = new Set<(event: ChatStreamEvent) => void>();
const browserDelegationListeners = new Set<(event: TeamDelegationEvent) => void>();
const browserChannelListeners = new Set<(event: ChannelStreamEvent) => void>();
const browserApprovalListeners = new Set<(event: ActionApprovalEvent) => void>();
const browserUiListeners = new Set<(event: BrowserUiEvent) => void>();
export const browserAutomationListeners = new Set<(event: AutomationUiEvent) => void>();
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

function emitBrowserUiEvent(event: BrowserUiEvent): void {
  for (const listener of browserUiListeners) {
    listener(event);
  }
}

function emitBrowserAutomationEvent(event: AutomationUiEvent): void {
  for (const listener of browserAutomationListeners) {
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
    minionBrowserSettings: {},
    browserWorkflows: [],
    automations: [],
    automationRuns: [],
    autostartEnabled: false,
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
              providerAccountId: m.providerAccountId ?? (m.providerId ? `sys-${m.providerId}` : null),
              modelSelectionMode: m.modelSelectionMode === 'auto' ? 'auto' : 'fixed',
              modelId: m.modelId ?? null,
              reasoningEffort: m.reasoningEffort ?? null,
              backupProviderId: m.backupProviderId ?? null,
              backupProviderAccountId:
                m.backupProviderAccountId ??
                (m.backupProviderId ? `sys-${m.backupProviderId}` : null),
              backupModelId: m.backupModelId ?? null,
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
            minionBrowserSettings: parsed.minionBrowserSettings ?? {},
            browserWorkflows: parsed.browserWorkflows ?? [],
            automations: parsed.automations ?? [],
            automationRuns: parsed.automationRuns ?? [],
            autostartEnabled: parsed.autostartEnabled ?? false,
            providerAccounts: parsed.providerAccounts,
            usageState: parsed.usageState,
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

function writeBrowserDbStrict(state: BrowserDbState): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      throw new Error(
        'Could not save data to browser storage. Storage may be full or restricted.',
      );
    }
  }
  memoryFallback = state;
}

/** Test-only helper: invalidates the in-memory browser DB cache while keeping localStorage intact. */
export function clearBrowserDbMemoryCacheForTests(): void {
  memoryFallback = null;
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
  const g = globalThis as { __mbotsBrowserResetEpoch?: number };
  g.__mbotsBrowserResetEpoch = (g.__mbotsBrowserResetEpoch ?? 0) + 1;
  void import('./browserPreview').then((m) => m.resetBrowserPreviewSessions()).catch(() => {});
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem('mbots-v2-library-preview-v1');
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
  const resolvedChoice = input.choice
    ? (await import('./browserProviders')).browserValidatePrimaryChoice(
        browserRuntime,
        input.choice.accountId,
        input.choice.modelId,
        input.choice.reasoningEffort,
        input.choice.selectionMode ?? 'fixed',
      )
    : {
        selectionMode: 'fixed' as ModelSelectionMode,
        providerId: null,
        accountId: null,
        modelId: null,
        reasoningEffort: null,
      };
  const draft = { ...readBrowserDb() };
  const result = createMinionInDraft(draft, input, resolvedChoice);
  writeBrowserDbStrict(draft);
  return result;
}

function createMinionInDraft(
  db: BrowserDbState,
  input: CreateMinionInput,
  resolvedChoice: {
    selectionMode?: ModelSelectionMode;
    providerId: CliProviderId | null;
    accountId: string | null;
    modelId: string | null;
    reasoningEffort: ReasoningEffort | null;
  } = {
    selectionMode: 'fixed',
    providerId: null,
    accountId: null,
    modelId: null,
    reasoningEffort: null,
  },
): Minion {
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
    providerId: resolvedChoice.providerId,
    providerAccountId: resolvedChoice.accountId,
    modelSelectionMode: resolvedChoice.selectionMode ?? 'fixed',
    modelId: resolvedChoice.modelId,
    reasoningEffort: resolvedChoice.reasoningEffort,
    backupProviderId: null,
    backupProviderAccountId: null,
    backupModelId: null,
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
  await clearMinionBrowserSession(id);
  const db = readBrowserDb();
  const retiringMinion = db.minions.find((m) => m.id === id);
  if (!retiringMinion) {
    throw new Error('Minion was not found.');
  }
  const retiringRole = db.roles.find((r) => r.id === retiringMinion.roleId);
  if (typeof window !== 'undefined') {
    let hasLibraryData = false;
    try {
      hasLibraryData = window.localStorage.getItem('mbots-v2-library-preview-v1') !== null;
    } catch {
      hasLibraryData = false;
    }
    if (hasLibraryData) {
      const { browserArchiveMinionLibraryItems } = await import('./browserLibrary');
      browserArchiveMinionLibraryItems(
        id,
        retiringMinion.folder,
        retiringMinion.name,
        retiringRole?.name ?? retiringMinion.roleId,
      );
    }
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
  const minionBrowserSettings = { ...db.minionBrowserSettings };
  delete minionBrowserSettings[id];
  for (const card of db.actionApprovals) {
    if (card.minionId === id && card.status === 'pending') {
      browserPendingApprovalResolvers.delete(card.id);
      emitBrowserApprovalEvent({ kind: 'updated', approval: { ...card, status: 'cancelled', completedAt: Date.now() } });
    }
  }
  writeBrowserDb({
    ...db,
    minionBrowserSettings,
    browserWorkflows: db.browserWorkflows.filter((w) => w.minionId !== id),
    automations: db.automations.filter((a) => a.minionId !== id),
    automationRuns: db.automationRuns.filter((run) => run.minionId !== id),
    actionApprovals: db.actionApprovals.filter((card) => card.minionId !== id || card.status !== 'pending'),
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

export async function setMinionAssignedComputer(
  id: string,
  computerId: string | null,
  remoteAccountId: string | null = null,
): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_assigned_computer', {
      id,
      computerId,
      remoteAccountId,
    });
  }
  const db = readBrowserDb();
  const existing = db.minions.find((m) => m.id === id);
  if (!existing) throw new Error('Minion was not found.');
  const rawComp = computerId?.trim() ?? '';
  const isAuto = rawComp.toLowerCase() === 'auto';
  const cleanComp = !isAuto && rawComp && rawComp !== 'local' ? rawComp : null;
  const cleanAcct = cleanComp && remoteAccountId?.trim() ? remoteAccountId.trim() : null;
  const updated: Minion = {
    ...existing,
    computerAssignmentMode: isAuto ? 'auto' : 'pinned',
    assignedComputerId: cleanComp,
    remoteAccountId: cleanAcct,
    updatedAt: Date.now(),
  };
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
    modelSelectionMode: 'fixed',
    providerId,
    providerAccountId: providerId ? `sys-${providerId}` : null,
    modelId: modelId?.trim() ? modelId.trim() : null,
    reasoningEffort: null,
    updatedAt: Date.now(),
  };
  writeBrowserDbStrict({
    ...db,
    minions: db.minions.map((m) => (m.id === id ? updated : m)),
  });
  return updated;
}

export async function setMinionProviderAccount(
  id: string,
  accountId: string | null,
  modelId: string | null,
  reasoningEffort: ReasoningEffort | null = null,
  selectionMode: ModelSelectionMode = 'fixed',
): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_provider_account', {
      id,
      selectionMode,
      accountId,
      modelId,
      reasoningEffort,
    });
  }
  const { browserSetMinionProviderAccount } = await import('./browserProviders');
  return browserSetMinionProviderAccount(
    browserRuntime,
    id,
    accountId,
    modelId,
    reasoningEffort,
    selectionMode,
  );
}

export async function setMinionBackupProvider(
  id: string,
  backupProviderId: CliProviderId | null,
  backupModelId: string | null,
): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_backup_provider', {
      id,
      backupProviderId,
      backupModelId,
    });
  }
  const db = readBrowserDb();
  const existing = db.minions.find((m) => m.id === id);
  if (!existing) throw new Error('Minion was not found.');
  const updated: Minion = {
    ...existing,
    backupProviderId,
    backupProviderAccountId: backupProviderId ? `sys-${backupProviderId}` : null,
    backupModelId: backupProviderId && backupModelId?.trim() ? backupModelId.trim() : null,
    updatedAt: Date.now(),
  };
  writeBrowserDb({
    ...db,
    minions: db.minions.map((m) => (m.id === id ? updated : m)),
  });
  return updated;
}

export async function setMinionBackupProviderAccount(
  id: string,
  backupAccountId: string | null,
  backupModelId: string | null,
): Promise<Minion> {
  if (isTauriEnvironment()) {
    return invoke<Minion>('set_minion_backup_provider_account', {
      id,
      backupAccountId,
      backupModelId,
    });
  }
  const { browserSetMinionBackupProviderAccount } = await import('./browserProviders');
  return browserSetMinionBackupProviderAccount(browserRuntime, id, backupAccountId, backupModelId);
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

export async function listProviderCapabilities(): Promise<ProviderCapabilities[]> {
  if (isTauriEnvironment()) {
    return invoke<ProviderCapabilities[]>('list_provider_capabilities');
  }
  const { browserListProviderCapabilities } = await import('./browserProviders');
  return browserListProviderCapabilities();
}

export async function detectProviderAccounts(
  computerId = 'local',
): Promise<ProviderAccountStatus[]> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccountStatus[]>('detect_provider_accounts', { computerId });
  }
  const { browserDetectProviderAccounts } = await import('./browserProviders');
  return browserDetectProviderAccounts(browserRuntime, computerId);
}

export async function createProviderAccount(
  input: CreateProviderAccountInput,
): Promise<ProviderAccountStatus> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccountStatus>('create_provider_account', { input });
  }
  const { browserCreateProviderAccount } = await import('./browserProviders');
  return browserCreateProviderAccount(browserRuntime, input);
}

export async function updateProviderAccount(
  input: UpdateProviderAccountInput,
): Promise<ProviderAccountStatus> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccountStatus>('update_provider_account', { input });
  }
  const { browserUpdateProviderAccount } = await import('./browserProviders');
  return browserUpdateProviderAccount(browserRuntime, input);
}

export async function setProviderAccountEnabled(
  id: string,
  enabled: boolean,
): Promise<ProviderAccountStatus> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccountStatus>('set_provider_account_enabled', { id, enabled });
  }
  const { browserSetProviderAccountEnabled } = await import('./browserProviders');
  return browserSetProviderAccountEnabled(browserRuntime, id, enabled);
}

export async function setProviderAccountAutoEligible(
  id: string,
  autoEligible: boolean,
): Promise<ProviderAccountStatus> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccountStatus>('set_provider_account_auto_eligible', {
      id,
      autoEligible,
    });
  }
  const { browserSetProviderAccountAutoEligible } = await import('./browserProviders');
  return browserSetProviderAccountAutoEligible(browserRuntime, id, autoEligible);
}

export async function previewAutoModelSelection(opts?: {
  minionId?: string | null;
  roleId?: string | null;
  turnKind?: AutoTurnKind | null;
}): Promise<AutoSelectionPreview> {
  if (isTauriEnvironment()) {
    return invoke<AutoSelectionPreview>('preview_auto_model_selection', {
      minionId: opts?.minionId ?? null,
      roleId: opts?.roleId ?? null,
      turnKind: opts?.turnKind ?? null,
    });
  }
  const { browserPreviewAutoModelSelection } = await import('./browserRouting');
  return browserPreviewAutoModelSelection(browserRuntime, opts);
}

export async function setBrowserSimulatedTurnFailure(
  accountId: string,
  mode: 'clean_before_action' | 'after_external_action' | null,
  actionLabel?: string,
): Promise<void> {
  if (isTauriEnvironment()) return;
  const { browserSetSimulatedTurnFailure } = await import('./browserRouting');
  browserSetSimulatedTurnFailure(accountId, mode, actionLabel);
}

export async function getBrowserSimulatedExternalActionCount(): Promise<number> {
  if (isTauriEnvironment()) return 0;
  const { browserGetSimulatedExternalActionCount } = await import('./browserRouting');
  return browserGetSimulatedExternalActionCount();
}

export async function deleteProviderAccount(
  id: string,
  removeProfileData = true,
): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_provider_account', { id, removeProfileData });
    return;
  }
  const { browserDeleteProviderAccount } = await import('./browserProviders');
  await browserDeleteProviderAccount(browserRuntime, id);
}

export async function setDefaultProviderAccount(
  accountId: string,
): Promise<ProviderAccount> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccount>('set_default_provider_account', { accountId });
  }
  const { browserSetDefaultProviderAccount } = await import('./browserProviders');
  return browserSetDefaultProviderAccount(browserRuntime, accountId);
}

export async function setBackupProviderAccount(
  accountId: string | null,
  backupModel: string | null = null,
): Promise<ProviderAccount | null> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccount | null>('set_backup_provider_account', {
      accountId,
      backupModel,
    });
  }
  const { browserSetBackupProviderAccount } = await import('./browserProviders');
  return browserSetBackupProviderAccount(browserRuntime, accountId, backupModel);
}

export async function testProviderAccount(id: string): Promise<AccountTestResult> {
  if (isTauriEnvironment()) {
    return invoke<AccountTestResult>('test_provider_account', { id });
  }
  const { browserTestProviderAccount } = await import('./browserProviders');
  return browserTestProviderAccount(browserRuntime, id);
}

export async function startAccountSignIn(id: string): Promise<AccountSignInResult> {
  if (isTauriEnvironment()) {
    return invoke<AccountSignInResult>('start_account_sign_in', { id });
  }
  const { browserStartAccountSignIn } = await import('./browserProviders');
  return browserStartAccountSignIn(browserRuntime, id);
}

export async function cancelAccountSignIn(id: string): Promise<boolean> {
  if (isTauriEnvironment()) {
    return invoke<boolean>('cancel_account_sign_in', { id });
  }
  return false;
}

export async function signOutAccount(id: string): Promise<ProviderAccountStatus> {
  if (isTauriEnvironment()) {
    return invoke<ProviderAccountStatus>('sign_out_account', { id });
  }
  const { browserSignOutAccount } = await import('./browserProviders');
  return browserSignOutAccount(browserRuntime, id);
}

export async function setBrowserSimulatedAccountIssue(
  id: string,
  issue: 'expired' | 'broken_binary' | null,
): Promise<void> {
  if (isTauriEnvironment()) return;
  const { browserSetSimulatedAccountIssue } = await import('./browserProviders');
  browserSetSimulatedAccountIssue(browserRuntime, id, issue);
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

export const browserRuntime = {
  browserActiveTimers, readBrowserDb, writeBrowserDb, writeBrowserDbStrict, randomHexId, detectCliProviders, slugifyName,
  emitBrowserChatEvent, emitBrowserDelegationEvent, emitBrowserChannelEvent,
  emitBrowserApprovalEvent, emitBrowserUiEvent, emitBrowserAutomationEvent,
  browserPendingApprovalResolvers, makePreviewSnippet,
};
export type BrowserRuntime = typeof browserRuntime;

export async function sendMessage(
  threadId: string,
  content: string,
  detectedDefault: string | null = null,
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
    const { browserResolveArchitectAccount } = await import('./browserProviders');
    const chosen = await browserResolveArchitectAccount(
      browserRuntime,
      input.accountId ?? null,
      input.providerId ?? null,
      input.detectedDefault ?? null,
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (browserProposal !== key) throw new Error('Team design cancelled.');
    return buildBrowserBlueprint(readBrowserDb(), desc, size, 'ai', chosen.providerId, chosen.accountName);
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
  await stopChannelGeneration(id);
  const db = readBrowserDb();
  const nextMsgs = { ...db.messagesByChannelId };
  delete nextMsgs[id];
  writeBrowserDb({
    ...db,
    channels: db.channels.filter((c) => c.id !== id),
    actionApprovals: db.actionApprovals.filter((a) => a.channelId !== id),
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
  detectedDefault: string | null = null,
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
      actionApprovals: db.actionApprovals.map((card) => {
        if (card.channelId !== channelId || card.status !== 'pending') return card;
        browserPendingApprovalResolvers.delete(card.id);
        const cancelled: ActionApproval = { ...card, status: 'cancelled', completedAt: Date.now() };
        emitBrowserApprovalEvent({ kind: 'updated', approval: cancelled });
        return cancelled;
      }),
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

export async function listStarterApps(): Promise<StarterAppCatalogItem[]> {
  if (isTauriEnvironment()) {
    return invoke<StarterAppCatalogItem[]>('list_starter_apps');
  }
  return (await import('./browserApps')).listStarterApps();
}

export async function getComposioStatus(): Promise<ComposioConfigStatus> {
  if (isTauriEnvironment()) {
    return invoke<ComposioConfigStatus>('get_composio_status');
  }
  return (await import('./browserApps')).getComposioStatus(browserRuntime);
}

export async function setComposioApiKey(apiKey: string): Promise<ComposioConfigStatus> {
  if (isTauriEnvironment()) {
    return invoke<ComposioConfigStatus>('set_composio_api_key', { apiKey });
  }
  return (await import('./browserApps')).setComposioApiKey(browserRuntime, apiKey);
}

export async function listConnectedApps(): Promise<ConnectedApp[]> {
  if (isTauriEnvironment()) {
    return invoke<ConnectedApp[]>('list_connected_apps');
  }
  return (await import('./browserApps')).listConnectedApps(browserRuntime);
}

export async function connectComposioApp(
  input: ConnectComposioAppInput,
): Promise<ConnectComposioAppResult> {
  if (isTauriEnvironment()) {
    return invoke<ConnectComposioAppResult>('connect_composio_app', { input });
  }
  return (await import('./browserApps')).connectComposioApp(browserRuntime, input);
}

export async function saveDirectMcpApp(input: DirectMcpAppInput): Promise<ConnectedApp> {
  if (isTauriEnvironment()) {
    return invoke<ConnectedApp>('save_direct_mcp_app', { input });
  }
  return (await import('./browserApps')).saveDirectMcpApp(browserRuntime, input);
}

export async function testConnectedApp(appId: string): Promise<ConnectedApp> {
  if (isTauriEnvironment()) {
    return invoke<ConnectedApp>('test_connected_app', { appId });
  }
  return (await import('./browserApps')).testConnectedApp(browserRuntime, appId);
}

export async function deleteConnectedApp(appId: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_connected_app', { appId });
    return;
  }
  return (await import('./browserApps')).deleteConnectedApp(browserRuntime, appId);
}

export async function listAllMinionAppPermissions(): Promise<MinionAppPermission[]> {
  if (isTauriEnvironment()) {
    return invoke<MinionAppPermission[]>('list_all_minion_app_permissions');
  }
  return (await import('./browserApps')).listAllMinionAppPermissions(browserRuntime);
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
  return (await import('./browserApps')).setMinionAppPermission(browserRuntime, minionId, appId, accessMode);
}

export async function listThreadApprovals(threadId: string): Promise<ActionApproval[]> {
  if (isTauriEnvironment()) {
    return invoke<ActionApproval[]>('list_thread_approvals', { threadId });
  }
  return (await import('./browserApps')).listThreadApprovals(browserRuntime, threadId);
}

export async function listChannelApprovals(channelId: string): Promise<ActionApproval[]> {
  if (isTauriEnvironment()) {
    return invoke<ActionApproval[]>('list_channel_approvals', { channelId });
  }
  return (await import('./browserApps')).listChannelApprovals(browserRuntime, channelId);
}

export async function listPendingApprovals(): Promise<ActionApproval[]> {
  if (isTauriEnvironment()) {
    return invoke<ActionApproval[]>('list_pending_approvals');
  }
  return (await import('./browserApps')).listPendingApprovals(browserRuntime);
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
  return (await import('./browserApps')).decideActionApproval(browserRuntime, approvalId, approved, note);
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

// ---------------------------------------------------------------------------
// Minion Browser & Show Me Workflows (B6)
// ---------------------------------------------------------------------------

export async function detectBrowsers(): Promise<DetectedBrowser[]> {
  if (isTauriEnvironment()) {
    return invoke<DetectedBrowser[]>('detect_browsers');
  }
  return (await import('./browserPreview')).detectBrowsers();
}

export async function getMinionBrowserSettings(
  minionId: string,
): Promise<MinionBrowserSettings> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserSettings>('get_minion_browser_settings', { minionId });
  }
  return (await import('./browserPreview')).getMinionBrowserSettings(browserRuntime, minionId);
}

export async function listAllMinionBrowserSettings(): Promise<MinionBrowserSettings[]> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserSettings[]>('list_all_minion_browser_settings');
  }
  return (await import('./browserPreview')).listAllMinionBrowserSettings(browserRuntime);
}

export async function setMinionBrowserSettings(
  input: SetBrowserSettingsInput,
): Promise<MinionBrowserSettings> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserSettings>('set_minion_browser_settings', { input });
  }
  return (await import('./browserPreview')).setMinionBrowserSettings(browserRuntime, input);
}

export async function getMinionBrowserStatus(minionId: string): Promise<MinionBrowserStatus> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserStatus>('get_minion_browser_status', { minionId });
  }
  return (await import('./browserPreview')).getMinionBrowserStatus(browserRuntime, minionId);
}

export async function listBrowserStatuses(): Promise<MinionBrowserStatus[]> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserStatus[]>('list_browser_statuses');
  }
  return (await import('./browserPreview')).listBrowserStatuses();
}

export async function openMinionBrowser(
  minionId: string,
  startUrl?: string | null,
): Promise<MinionBrowserStatus> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserStatus>('open_minion_browser', {
      minionId,
      startUrl: startUrl ?? null,
    });
  }
  return (await import('./browserPreview')).openMinionBrowser(browserRuntime, minionId, startUrl);
}

export async function closeMinionBrowser(minionId: string): Promise<MinionBrowserStatus> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserStatus>('close_minion_browser', { minionId });
  }
  return (await import('./browserPreview')).closeMinionBrowser(browserRuntime, minionId);
}

export async function clearMinionBrowserSession(minionId: string): Promise<MinionBrowserStatus> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserStatus>('clear_minion_browser_session', { minionId });
  }
  return (await import('./browserPreview')).clearMinionBrowserSession(browserRuntime, minionId);
}

export async function startShowMeRecording(
  minionId: string,
  startUrl?: string | null,
): Promise<MinionBrowserStatus> {
  if (isTauriEnvironment()) {
    return invoke<MinionBrowserStatus>('start_show_me_recording', {
      minionId,
      startUrl: startUrl ?? null,
    });
  }
  return (await import('./browserPreview')).startShowMeRecording(browserRuntime, minionId, startUrl);
}

export async function stopShowMeRecording(minionId: string): Promise<BrowserWorkflowStep[]> {
  if (isTauriEnvironment()) {
    return invoke<BrowserWorkflowStep[]>('stop_show_me_recording', { minionId });
  }
  return (await import('./browserPreview')).stopShowMeRecording(browserRuntime, minionId);
}

export async function listBrowserWorkflows(minionId: string): Promise<BrowserWorkflow[]> {
  if (isTauriEnvironment()) {
    return invoke<BrowserWorkflow[]>('list_browser_workflows', { minionId });
  }
  return (await import('./browserPreview')).listBrowserWorkflows(browserRuntime, minionId);
}

export async function listAllBrowserWorkflows(): Promise<BrowserWorkflow[]> {
  if (isTauriEnvironment()) {
    return invoke<BrowserWorkflow[]>('list_all_browser_workflows');
  }
  return (await import('./browserPreview')).listAllBrowserWorkflows(browserRuntime);
}

export async function saveBrowserWorkflow(input: SaveWorkflowInput): Promise<BrowserWorkflow> {
  if (isTauriEnvironment()) {
    return invoke<BrowserWorkflow>('save_browser_workflow', { input });
  }
  return (await import('./browserPreview')).saveBrowserWorkflow(browserRuntime, input);
}

export async function deleteBrowserWorkflow(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_browser_workflow', { id });
    return;
  }
  return (await import('./browserPreview')).deleteBrowserWorkflow(browserRuntime, id);
}

export async function runBrowserWorkflow(workflowId: string): Promise<WorkflowReplayResult> {
  if (isTauriEnvironment()) {
    return invoke<WorkflowReplayResult>('run_browser_workflow', { workflowId });
  }
  return (await import('./browserPreview')).runBrowserWorkflow(browserRuntime, workflowId);
}

export async function subscribeBrowserEvents(
  handler: (event: BrowserUiEvent) => void,
): Promise<() => void> {
  if (isTauriEnvironment()) {
    return listen<BrowserUiEvent>('browser:event', (ev) => {
      handler(ev.payload);
    });
  }
  browserUiListeners.add(handler);
  return () => {
    browserUiListeners.delete(handler);
  };
}

// ---------------------------------------------------------------------------
// Scheduled Automations & Morning Briefing (B7)
// ---------------------------------------------------------------------------

export * from './automationApi';
