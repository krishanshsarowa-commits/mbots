/**
 * Shared Wire Protocol Contract for Bucket B9 — M Bots Mobile (`mbots-mobile-v1`).
 *
 * Single source of truth used by:
 * - M Bots Desktop (`src/` + mirrored exact wire structs in `src-tauri/src/mobile_gateway.rs`)
 * - M Bots Mobile (`mobile/` in M.02+)
 * - Zero-Knowledge E2EE Relay (`relay/` in M.07)
 *
 * Security invariants (D-M2 & D-M5):
 * - Pairing codes are NEVER transmitted in plaintext during the WebSocket handshake; the phone
 *   proves possession via HMAC-SHA256 bound to the ephemeral X25519 key and nonce.
 * - Long-lived device tokens are issued ONLY inside the established X25519 + ChaCha20-HMAC-SHA256
 *   encrypted channel (`pair.complete`) and stored as SHA-256 hashes on desktop.
 * - AI provider credentials, Connected App OAuth secrets, and browser cookies are NEVER exposed
 *   on any mobile protocol response.
 */

export const MOBILE_PROTOCOL_VERSION = 'mbots-mobile-v1' as const;
export const MUSE_MOBILE_NAMESPACE_VERSION = 'muse-v1' as const;
export const MOBILE_PAIRING_URI_SCHEME = 'mbots-mobile://' as const;
export const DEFAULT_MOBILE_GATEWAY_PORT = 48164;
export const MOBILE_WS_PATH = '/ws/mobile' as const;
export const MOBILE_HEALTH_PATH = '/health' as const;

export type MobileRouteKind = 'lan' | 'tailscale' | 'cloudflare' | 'relay';
export type MobilePlatform = 'android' | 'ios';
export type MobilePairingScope = 'read_only' | 'full_control';
export type PairedPhoneStatus = 'paired' | 'revoked';
export type MobileActivityOutcome =
  | 'allowed'
  | 'denied'
  | 'revoked'
  | 'disconnected'
  | 'reconnected'
  | 'recorded';

export interface MobilePairingUriPayload {
  version: 1;
  hostDeviceId: string;
  hostFingerprintPrefix: string;
  pairingCode: string;
  routeKind: MobileRouteKind;
  wsUrl: string;
  hostDisplayName: string;
}

export interface MobileHealthResponse {
  protocol: typeof MOBILE_PROTOCOL_VERSION;
  status: 'ok';
  hostDeviceId: string;
  hostDisplayName: string;
  fingerprintPrefix: string;
  routeKind: MobileRouteKind;
}

// ---- Handshake Frames (JSON WebSocket text frames prior to E2EE channel activation) ----

export interface MobileClientHello {
  type: 'client_hello';
  protocol: typeof MOBILE_PROTOCOL_VERSION;
  mode: 'pair' | 'session';
  clientEphemeralPub: string; // base64url(32 bytes)
  clientNonce: string; // base64url(16 bytes)
  phoneId: string;
  displayName: string;
  platform: MobilePlatform;
  osVersion: string;
  appVersion: string;
  routeKind: MobileRouteKind;
  /** Optional pairing invite ID when known from QR URI (may be omitted for manual code entry). */
  inviteId?: string;
  /**
   * Hex-encoded HMAC-SHA256:
   * - mode="pair":    HMAC(normalizedPairingCode, "pair|" + clientEphemeralPub + "|" + clientNonce + "|" + phoneId + "|" + routeKind)
   * - mode="session": HMAC(deviceToken, "session|" + clientEphemeralPub + "|" + clientNonce + "|" + phoneId)
   */
  authProof: string;
}

export interface MobileServerHello {
  type: 'server_hello';
  protocol: typeof MOBILE_PROTOCOL_VERSION;
  hostDeviceId: string;
  hostDisplayName: string;
  hostFingerprint: string;
  serverEphemeralPub: string; // base64url(32 bytes)
  serverNonce: string; // base64url(16 bytes)
  /** Hex-encoded HMAC-SHA256 over transcript binding host identity + shared secret. */
  serverProof: string;
  scope: MobilePairingScope;
  routeKind: MobileRouteKind;
}

export interface MobileHandshakeError {
  type: 'handshake_error';
  code:
    | 'invalid_request'
    | 'unsupported_protocol'
    | 'invalid_code'
    | 'invite_expired'
    | 'invite_locked'
    | 'route_mismatch'
    | 'unpaired'
    | 'revoked'
    | 'auth_failed'
    | 'gateway_disabled';
  message: string;
}

// ---- Encrypted Envelope Messages (carried inside ChaCha20-HMAC-SHA256 WS binary frames) ----

export interface MobileRpcRequest<TParams = Record<string, unknown>> {
  kind: 'rpc_request';
  id: string;
  method: MobileRpcMethod;
  params: TParams;
}

export interface MobileRpcResponse<TResult = unknown> {
  kind: 'rpc_response';
  id: string;
  ok: boolean;
  result?: TResult;
  error?: {
    code: string;
    message: string;
  };
}

export interface MobileServerEvent<TPayload = unknown> {
  kind: 'event';
  event: MobileEventName;
  payload: TPayload;
}

export type MobileEncryptedEnvelope =
  | MobileRpcRequest
  | MobileRpcResponse
  | MobileServerEvent;

export const MUSE_MOBILE_RPC_METHODS = [
  'muse.overview',
  'muse.threads.list',
  'muse.messages.list',
  'muse.tasks.list',
  'muse.spaces.list',
  'muse.heartbeats.list',
  'muse.approvals.list',
  'muse.send',
  'muse.tasks.stop',
  'muse.proposals.resolve',
  'muse.spaces.create',
  'muse.spaces.toggle_checklist',
  'muse.heartbeats.acknowledge',
  'muse.approvals.resolve',
] as const;

export const MUSE_MOBILE_EVENTS = [
  'muse.delta',
  'muse.task.updated',
  'muse.heartbeat',
  'muse.approval.requested',
] as const;

export const CHAT_MOBILE_RPC_METHODS = [
  'chat.threads.list',
  'chat.threads.create',
  'chat.messages.list',
  'chat.send',
  'chat.stop',
  'channels.list',
  'channels.messages.list',
  'channels.send',
  'channels.stop',
] as const;

export const CHAT_MOBILE_EVENTS = [
  'chat.delta',
  'chat.done',
  'chat.error',
  'chat.status',
  'channel.delta',
  'channel.done',
  'channel.error',
  'channel.handoff',
] as const;

export const INBOX_MOBILE_RPC_METHODS = [
  'briefing.get',
  'briefing.acknowledge',
  'approvals.list',
  'approvals.decide',
] as const;

export const MANAGE_MOBILE_RPC_METHODS = [
  'roles.list',
  'roles.create',
  'minions.create',
  'minions.profile.get',
  'minions.update',
  'minions.instructions.set',
  'minions.memory.set',
  'apps.list',
  'apps.permission.set',
  'muse.spaces.toggle_pin',
  'muse.spaces.delete',
] as const;

export const USAGE_CRM_MOBILE_RPC_METHODS = [
  'usage.dashboard.get',
  'usage.alerts.acknowledge',
  'crm.overview.get',
  'crm.deal.get',
  'crm.contact.get',
  'crm.deal.save',
  'crm.deal.move_stage',
  'crm.note.add',
  'crm.followup.revise',
  'crm.followup.decide',
  'crm.followup.stop',
] as const;

export const BROWSER_MOBILE_RPC_METHODS = [
  'browser.status',
  'browser.open',
  'browser.control',
  'browser.input',
  'browser.stop_stream',
  'browser.close',
] as const;

export const INBOX_MOBILE_EVENTS = [
  'approval.requested',
  'approval.resolved',
  'briefing.updated',
] as const;

export const BROWSER_MOBILE_EVENTS = [
  'browser.frame',
  'browser.status',
] as const;

export type ChatMobileRpcMethod = (typeof CHAT_MOBILE_RPC_METHODS)[number];
export type ChatMobileEventName = (typeof CHAT_MOBILE_EVENTS)[number];
export type InboxMobileRpcMethod = (typeof INBOX_MOBILE_RPC_METHODS)[number];
export type InboxMobileEventName = (typeof INBOX_MOBILE_EVENTS)[number];
export type ManageMobileRpcMethod = (typeof MANAGE_MOBILE_RPC_METHODS)[number];
export type UsageCrmMobileRpcMethod = (typeof USAGE_CRM_MOBILE_RPC_METHODS)[number];
export type BrowserMobileRpcMethod = (typeof BROWSER_MOBILE_RPC_METHODS)[number];
export type BrowserMobileEventName = (typeof BROWSER_MOBILE_EVENTS)[number];

export type MuseMobileRpcMethod = (typeof MUSE_MOBILE_RPC_METHODS)[number];
export type MuseMobileEventName = (typeof MUSE_MOBILE_EVENTS)[number];

export type MobileRpcMethod =
  | 'pair.complete'
  | 'ping'
  | 'host.identity'
  | 'workspace.summary'
  | ChatMobileRpcMethod
  | InboxMobileRpcMethod
  | ManageMobileRpcMethod
  | UsageCrmMobileRpcMethod
  | BrowserMobileRpcMethod
  | MuseMobileRpcMethod;

export type MobileEventName =
  | 'session.revoked'
  | 'host.status_changed'
  | ChatMobileEventName
  | InboxMobileEventName
  | BrowserMobileEventName
  | MuseMobileEventName;

export type MuseApprovalTargetKind =
  | 'muse_proposal'
  | 'action_approval'
  | 'messenger_high_risk';

export interface MuseSendParams {
  threadId?: string | null;
  content: string;
  clientMessageId?: string;
}

export interface MobileAttachmentInput {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface MobileThreadSummary {
  id: string;
  minionId: string;
  title: string;
  isMain: boolean;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface MobileChatMessage {
  id: string;
  threadId: string;
  role: 'user' | 'assistant' | string;
  content: string;
  thinking?: string | null;
  status: string;
  providerId?: string | null;
  modelId?: string | null;
  errorText?: string | null;
  createdAt: number;
  completedAt?: number | null;
}

export interface MobileMessagePage {
  messages: MobileChatMessage[];
  hasMore: boolean;
  nextBeforeId: string | null;
}

export interface MobileChannelMemberSummary {
  id: string;
  name: string;
  roleId: string;
  characterId: string;
  paletteId: string;
}

export interface MobileChannelSummary {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
  members: MobileChannelMemberSummary[];
  lastMessagePreview: string | null;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MobileChannelMessage {
  id: string;
  channelId: string;
  senderType: 'user' | 'minion' | string;
  senderMinionId: string | null;
  senderName: string;
  senderRoleName: string | null;
  senderCharacterId: string | null;
  senderPaletteId: string | null;
  handoffFromMinionId: string | null;
  handoffFromName: string | null;
  content: string;
  status: string;
  providerId?: string | null;
  modelId?: string | null;
  errorText?: string | null;
  createdAt: number;
  completedAt?: number | null;
}

export interface MobileChannelMessagePage {
  messages: MobileChannelMessage[];
  hasMore: boolean;
  nextBeforeId: string | null;
}

export interface MobileChatSendParams {
  threadId: string;
  content: string;
  clientMessageId?: string;
  attachments?: MobileAttachmentInput[];
}

export interface MobileChannelSendParams {
  channelId: string;
  content: string;
  clientMessageId?: string;
  attachments?: MobileAttachmentInput[];
}

export interface MobileChatSendResult {
  userMessage: MobileChatMessage;
  assistantMessage: MobileChatMessage;
  providerId: string;
  modelId: string | null;
  deduplicated?: boolean;
}

export interface MobileChannelSendResult {
  userMessage: MobileChannelMessage;
  targetMinionIds: string[];
  deduplicated?: boolean;
}

export interface MobileChatStreamPayload {
  threadId: string;
  minionId: string;
  messageId: string;
  delta?: string | null;
  replace?: boolean;
  expression?: 'idle' | 'thinking' | 'working' | 'waiting' | 'success' | 'error';
  message?: MobileChatMessage | null;
  error?: string | null;
}

export interface MobileChannelStreamPayload {
  channelId: string;
  turnId?: string;
  messageId?: string | null;
  minionId?: string | null;
  minionName?: string | null;
  handoffFromName?: string | null;
  delta?: string | null;
  replace?: boolean;
  message?: MobileChannelMessage | null;
  error?: string | null;
}

export interface MuseMessagesListParams {
  threadId: string;
}

export interface MuseTasksListParams {
  limit?: number;
}

export interface MuseTaskStopParams {
  taskId: string;
}

export interface MuseProposalResolveParams {
  taskId: string;
  decision: 'approve' | 'decline';
}

export interface MuseSpaceCreateParams {
  prompt: string;
}

export interface MuseSpaceToggleChecklistParams {
  widgetId: string;
  itemId: string;
}

export interface MuseHeartbeatAcknowledgeParams {
  runId: string;
}

export interface MuseApprovalResolveParams {
  targetKind: MuseApprovalTargetKind;
  targetId: string;
  decision: 'approve' | 'decline';
  note?: string | null;
}

export interface MuseDeltaEventPayload {
  threadId: string;
  messageId: string;
  delta: string;
  done: boolean;
  taskId: string | null;
}

export interface MuseApprovalRequestedEventPayload {
  targetKind: MuseApprovalTargetKind;
  targetId: string;
  riskTier: 'routine' | 'high_risk';
  platform?: 'telegram' | 'whatsapp' | string;
  summary: string;
}

// ---- Bucket M.04: Briefing, Unified Approval Cards & Heartbeats ----

export interface MobileApprovalSummaryField {
  label: string;
  value: string;
}

export interface MobileActionApproval {
  id: string;
  threadId: string | null;
  channelId: string | null;
  messageId: string | null;
  minionId: string | null;
  minionName: string;
  minionRoleName: string;
  minionCharacterId: string;
  minionPaletteId: string;
  appId: string | null;
  appName: string;
  appIconKey: string;
  toolName: string;
  actionTitle: string;
  riskLevel: 'send' | 'money' | 'write' | string;
  summaryFields: MobileApprovalSummaryField[];
  status: string;
  decisionNote: string | null;
  resultSummary: string | null;
  createdAt: number;
  decidedAt: number | null;
  completedAt: number | null;
}

export interface MobileMessengerHighRiskApproval {
  id: string;
  platform: 'telegram' | 'whatsapp' | string;
  targetKind: string;
  targetId: string;
  riskTier: string;
  codeHint: string;
  summary: string;
  status: string;
  expiresAt: number;
  createdAt: number;
  resolvedAt: number | null;
}

export interface MobileAutomationRun {
  id: string;
  automationId: string | null;
  minionId: string | null;
  minionName: string;
  minionRoleName: string;
  minionCharacterId: string;
  minionPaletteId: string;
  automationName: string;
  triggerKind: 'scheduled' | 'manual' | 'catch_up' | 'briefing' | string;
  status: 'running' | 'completed' | 'needs_approval' | 'failed' | 'stopped' | string;
  providerId: string | null;
  modelId: string | null;
  usedBackupModel: boolean;
  backupReason: string | null;
  summaryMarkdown: string;
  errorText: string | null;
  acknowledgedAt: number | null;
  startedAt: number;
  completedAt: number | null;
}

export interface MobileBriefingSnapshot {
  greeting: string;
  runs: MobileAutomationRun[];
  pendingApprovals: MobileActionApproval[];
  unreadCount: number;
  completedCount: number;
  backupUsedCount: number;
  needsApprovalCount: number;
  failedCount: number;
  latestDigest: MobileAutomationRun | null;
}

export interface MobileMuseHeartbeat {
  id: string;
  name: string;
  kind: string;
  description: string;
  intervalMinutes: number;
  quietWhenCalm: boolean;
  enabled: boolean;
  lastRunAt: number | null;
  lastStatus: string;
  lastSummary: string;
  nextRunAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MobileMuseHeartbeatRun {
  id: string;
  heartbeatId: string;
  heartbeatName: string;
  status: 'calm' | 'attention' | 'dismissed' | 'error' | string;
  headline: string;
  detail: string;
  actionPrompt: string;
  targetKind: string | null;
  unread: boolean;
  createdAt: number;
  acknowledgedAt: number | null;
}

export interface MobileApprovalEventPayload {
  kind: 'requested' | 'resolved' | string;
  approval?: MobileActionApproval;
  targetKind?: MuseApprovalTargetKind;
  targetId?: string;
  status?: string;
  summary?: string;
}

export interface MobileBriefingUpdatedPayload {
  kind: string;
  run?: MobileAutomationRun | null;
}

// ---- Bucket M.05: Hire / Create Bots, Bot Management, Connected Apps (#4) & M Muse Spaces ----

export interface MobileRoleSummary {
  id: string;
  name: string;
  purpose: string;
  instructions: string;
  tone: string;
  builtin: boolean;
}

export interface MobileSafeProviderAccount {
  id: string;
  providerId: string;
  name: string;
  enabled: boolean;
  isDefault: boolean;
  autoEligible: boolean;
}

export interface MobilePairedComputerOption {
  id: string;
  name: string;
  platform: string;
  isLocal: boolean;
}

export type MobileAppAccessMode = 'off' | 'read_only' | 'ask_to_act';

export interface MobileConnectedAppSummary {
  id: string;
  kind: 'composio' | 'mcp_http' | 'mcp_stdio' | string;
  slug: string;
  name: string;
  category: string;
  iconKey: string;
  status: 'connected' | 'needs_auth' | 'error' | 'disabled' | string;
  toolCount: number;
  lastTestedAt: number | null;
  lastError: string | null;
}

export interface MobileMinionAppPermission {
  minionId: string;
  appId: string;
  accessMode: 'read_only' | 'ask_to_act' | string;
  updatedAt: number;
}

export interface MobileMinionDetail {
  id: string;
  name: string;
  roleId: string;
  characterId: string;
  paletteId: string;
  pinned: boolean;
  permissionLevel: string;
  modelSelectionMode: 'fixed' | 'auto' | string;
  providerId: string | null;
  providerAccountId: string | null;
  modelId: string | null;
  assignedComputerId: string | null;
  computerAssignmentMode: string;
  createdAt: number;
  updatedAt: number;
}

export interface MobileMinionProfileResult {
  minion: MobileMinionDetail;
  instructions: string;
  memory: string;
  runLog: string;
  roles: MobileRoleSummary[];
  accounts: MobileSafeProviderAccount[];
  computers: MobilePairedComputerOption[];
  apps: MobileConnectedAppSummary[];
  appPermissions: MobileMinionAppPermission[];
}

export interface MobileMuseSpaceMetric {
  label: string;
  value: string;
  tone: string;
}

export interface MobileMuseSpaceWidgetItem {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  done: boolean | null;
  targetKind: string | null;
  targetId: string | null;
}

export interface MobileMuseSpaceWidget {
  id: string;
  spaceId: string;
  widgetOrder: number;
  widgetKind: string;
  title: string;
  metrics: MobileMuseSpaceMetric[];
  items: MobileMuseSpaceWidgetItem[];
  emptyText: string;
}

export interface MobileMuseSpace {
  id: string;
  title: string;
  description: string;
  iconKey: string;
  templateKind: string;
  pinned: boolean;
  sortOrder: number;
  badgeCount: number;
  widgets: MobileMuseSpaceWidget[];
  createdAt: number;
  updatedAt: number;
}

// ---- Bucket M.06: Usage Dashboard & Mobile CRM (#1) ----

export type MobileUsageRange = '24h' | '7d' | '30d' | '90d';
export type MobileUsageGroupBy = 'bot' | 'model' | 'account' | 'computer' | 'day';

export interface MobileKnownMetric {
  value: number | null;
  knownCount: number;
}

export interface MobileUsageAggregateTotals {
  attempts: number;
  sessions: number;
  inferredSessions: number;
  retryCount: number;
  failoverCount: number;
  measuredCount: number;
  partialCount: number;
  unknownCount: number;
  uncachedInputTokens: MobileKnownMetric;
  cacheReadTokens: MobileKnownMetric;
  cacheWriteTokens: MobileKnownMetric;
  outputTokens: MobileKnownMetric;
  reasoningTokens: MobileKnownMetric;
  totalTokens: MobileKnownMetric;
  estimatedCostMicros: MobileKnownMetric;
  estimatedCacheSavingsMicros: MobileKnownMetric;
  reportedCostMicros: MobileKnownMetric;
}

export interface MobileUsageDayPoint {
  dayKey: string;
  label: string;
  startsAt: number;
  endsAt: number;
  isPartial: boolean;
  totals: MobileUsageAggregateTotals;
}

export interface MobileUsageBreakdownRow {
  key: string;
  filterValue: string | null;
  label: string;
  secondaryLabel: string | null;
  providerId: string | null;
  computerId: string | null;
  isUnknown: boolean;
  isUnavailable: boolean;
  totals: MobileUsageAggregateTotals;
}

export interface MobileQuotaMemberRef {
  computerId: string;
  computerLabel: string;
  accountId: string;
  accountName: string;
}

export interface MobileCollapsedQuotaLimit {
  id: string;
  providerId: string;
  sharedVerified: boolean;
  planLabel: string | null;
  windowLabel: string;
  status: 'available' | 'unknown' | 'error' | 'expired' | string;
  usedPercent: number | null;
  remainingPercent: number | null;
  resetsAt: number | null;
  capturedAt: number | null;
  note: string | null;
  members: MobileQuotaMemberRef[];
}

export interface MobileBudgetProgress {
  id: string;
  scopeKind: string;
  scopeId: string;
  label: string;
  targetAvailable: boolean;
  sourceMode: string;
  metric: 'tokens' | 'estimated_usd' | 'reported_usd' | string;
  period: 'day' | 'month' | string;
  limitUnits: number;
  warningPercent: number;
  enabled: boolean;
  periodKey: string;
  startsAt: number;
  resetsAt: number;
  usedUnits: number | null;
  remainingUnits: number | null;
  overageUnits: number;
  knownCount: number;
  partialCount: number;
  recordCount: number;
  status: 'ok' | 'warning' | 'exceeded' | 'unknown' | 'disabled' | 'unavailable' | string;
  activeAlertId: string | null;
}

export interface MobileBudgetAlert {
  id: string;
  budgetId: string;
  periodKey: string;
  triggeredAt: number;
  progress: MobileBudgetProgress;
}

export interface MobileUsageDashboardSnapshot {
  pricingVersion: string;
  window: {
    range: string;
    startsAt: number;
    endsAt: number;
    asOfMs: number;
    activeDay: string | null;
    startLabel: string;
    endLabel: string;
    hasPartialDay: boolean;
  };
  refreshedAt: number;
  totals: MobileUsageAggregateTotals;
  days: MobileUsageDayPoint[];
  groups: MobileUsageBreakdownRow[];
  groupCount: number;
  limits: MobileCollapsedQuotaLimit[];
  excludedOverlapCount: number;
  budgetCheckError: string | null;
}

export interface MobileUsageDashboardResult {
  range: MobileUsageRange;
  groupBy: MobileUsageGroupBy;
  dashboard: MobileUsageDashboardSnapshot;
  budgets: MobileBudgetProgress[];
  alerts: MobileBudgetAlert[];
}

export interface MobileCrmStage {
  id: string;
  name: string;
  sortOrder: number;
  defaultProbability: number;
  outcome: 'open' | 'won' | 'lost' | string;
  isDefault: boolean;
  dealCount: number;
}

export interface MobileCrmCompany {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  website: string | null;
  phone: string | null;
  location: string | null;
  summary: string;
  ownerMinionId: string | null;
  archived: boolean;
  contactCount: number;
  dealCount: number;
  activityCount: number;
  lastActivityAt: number | null;
}

export interface MobileCrmContact {
  id: string;
  companyId: string | null;
  companyName: string | null;
  companyDomain: string | null;
  fullName: string;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  preferredChannel: string | null;
  consentStatus: 'opted_in' | 'opted_out' | 'unknown' | string;
  notesSummary: string;
  ownerMinionId: string | null;
  archived: boolean;
  dealCount: number;
  activityCount: number;
  lastActivityAt: number | null;
}

export interface MobileCrmDeal {
  id: string;
  title: string;
  companyId: string | null;
  companyName: string | null;
  primaryContactId: string | null;
  primaryContactName: string | null;
  primaryContactEmail: string | null;
  stageId: string;
  stageName: string;
  stageOutcome: 'open' | 'won' | 'lost' | string;
  stageDefaultProbability: number;
  stagePosition: number;
  amountMinor: number;
  currency: string;
  manualProbability: number | null;
  effectiveProbability: number;
  expectedCloseDate: string | null;
  closedAt: number | null;
  closeReason: string;
  ownerMinionId: string | null;
  ownerMinionName: string | null;
  ownerMinionRoleName: string | null;
  ownerMinionCharacterId: string | null;
  ownerMinionPaletteId: string | null;
  ownerMinionArchived: boolean;
  nextStep: string;
  summary: string;
  archived: boolean;
  activityCount: number;
  lastActivityAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MobileCrmActivity {
  id: string;
  companyId: string | null;
  companyNameSnapshot: string | null;
  contactId: string | null;
  contactNameSnapshot: string | null;
  dealId: string | null;
  dealTitleSnapshot: string | null;
  kind: string;
  direction: string | null;
  title: string;
  body: string;
  authorKind: string;
  authorName: string;
  minionId: string | null;
  appNameSnapshot: string | null;
  occurredAt: number;
  createdAt: number;
}

export interface MobileCrmFollowupAttachment {
  libraryItemId: string;
  titleSnapshot: string;
  filenameSnapshot: string;
  versionNumber: number;
  sha256: string;
  currentVersion: number | null;
  isStale: boolean;
  missingOnDisk: boolean;
}

export interface MobileCrmFollowup {
  id: string;
  occurrenceKey: string;
  dealId: string | null;
  dealTitle: string | null;
  dealStageOutcome: string | null;
  dealArchived: boolean;
  companyId: string | null;
  companyName: string | null;
  contactId: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactConsentStatus: string | null;
  minionId: string | null;
  minionName: string | null;
  minionRoleName: string | null;
  minionCharacterId: string | null;
  minionPaletteId: string | null;
  minionArchived: boolean;
  dueAt: number;
  status:
    | 'scheduled'
    | 'pending_approval'
    | 'rejected'
    | 'approved'
    | 'delivered'
    | 'stopped'
    | 'failed'
    | string;
  channelKind: string;
  appId: string | null;
  appName: string;
  recipientName: string;
  recipientEmail: string;
  recipientEmailDrifted: boolean;
  subject: string;
  body: string;
  attachments: MobileCrmFollowupAttachment[];
  hasStaleAttachments: boolean;
  draftRevision: number;
  draftHash: string;
  approvedRevision: number | null;
  approvedHash: string | null;
  approvedAt: number | null;
  stoppedReason: string;
  stoppedAt: number | null;
  deliveredAt: number | null;
  lastError: string | null;
  decisionCount: number;
  deliveryCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface MobileCrmFollowupDecision {
  id: string;
  followupId: string;
  draftRevision: number;
  draftHash: string;
  decision: string;
  note: string;
  decidedBy: string;
  decidedAt: number;
}

export interface MobileCrmFollowupDelivery {
  id: string;
  followupId: string;
  draftRevision: number;
  draftHash: string;
  channelKind: string;
  appNameSnapshot: string;
  recipientName: string;
  recipientEmail: string;
  subject: string;
  body: string;
  status: string;
  deliveryRef: string;
  errorMessage: string | null;
  deliveredAt: number;
}

export interface MobileCrmFollowupDetail {
  followup: MobileCrmFollowup;
  decisions: MobileCrmFollowupDecision[];
  deliveries: MobileCrmFollowupDelivery[];
}

export interface MobileCrmOverviewResult {
  stages: MobileCrmStage[];
  deals: MobileCrmDeal[];
  companies: MobileCrmCompany[];
  contacts: MobileCrmContact[];
  followups: MobileCrmFollowup[];
  summary: {
    openDealsCount: number;
    openPipelineMinor: number;
    pendingFollowupsCount: number;
    contactsCount: number;
    companiesCount: number;
  };
}

export interface MobileCrmDealDetailResult {
  deal: MobileCrmDeal;
  stage: MobileCrmStage;
  company: MobileCrmCompany | null;
  primaryContact: MobileCrmContact | null;
  activities: MobileCrmActivity[];
  totalActivities: number;
  followups: MobileCrmFollowup[];
}

export interface MobileCrmContactDetailResult {
  contact: MobileCrmContact;
  company: MobileCrmCompany | null;
  deals: MobileCrmDeal[];
  activities: MobileCrmActivity[];
  totalActivities: number;
}

// ---- Bucket M.08: Share-to-M-Bots (#8) & Remote Browser Live View (#11) ----

export interface MobileSharePayload {
  subject: string;
  text: string;
  attachments: MobileAttachmentInput[];
  receivedAt: number;
}

export interface MobileBrowserStatus {
  minionId: string;
  running: boolean;
  headless: boolean;
  streaming: boolean;
  currentUrl: string;
  currentTitle: string;
  viewportWidth: number;
  viewportHeight: number;
  controlOwnerPhoneId: string | null;
  profileExists: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  frameSeq: number;
}

export interface MobileBrowserFrameEvent {
  minionId: string;
  seq: number;
  mimeType: 'image/jpeg' | 'image/png' | string;
  dataBase64: string;
  viewportWidth: number;
  viewportHeight: number;
  currentUrl: string;
  currentTitle: string;
  capturedAt: number;
}

export type MobileBrowserInputAction =
  | 'tap'
  | 'scroll'
  | 'type'
  | 'key'
  | 'navigate'
  | 'back'
  | 'forward'
  | 'reload';

export interface MobileBrowserInputParams {
  minionId: string;
  action: MobileBrowserInputAction;
  xNorm?: number;
  yNorm?: number;
  deltaX?: number;
  deltaY?: number;
  text?: string;
  key?: string;
  url?: string;
}

export interface MobileBrowserActionResult {
  status: MobileBrowserStatus;
  frame?: MobileBrowserFrameEvent | null;
}

export interface PairCompleteResult {
  phoneId: string;
  deviceToken: string;
  scope: MobilePairingScope;
  hostDeviceId: string;
  hostDisplayName: string;
  hostFingerprint: string;
  pairedAt: number;
}

export interface MobilePingResult {
  serverTimeMs: number;
  hostDeviceId: string;
  routeKind: MobileRouteKind;
  protocol: typeof MOBILE_PROTOCOL_VERSION;
}

export interface MobileHostIdentityResult {
  hostDeviceId: string;
  hostDisplayName: string;
  hostPlatform: string;
  hostFingerprint: string;
  role: string;
  activeRouteKind: MobileRouteKind;
  availableRoutes: Array<{
    routeKind: MobileRouteKind;
    enabled: boolean;
    endpoint: string;
  }>;
  pairedComputersCount: number;
  museNamespaceVersion?: typeof MUSE_MOBILE_NAMESPACE_VERSION;
  museRpcMethods?: readonly MuseMobileRpcMethod[];
  museEvents?: readonly MuseMobileEventName[];
}

export interface MobileMinionSummary {
  id: string;
  name: string;
  roleId: string;
  characterId: string;
  paletteId: string;
  pinned: boolean;
  permissionLevel: string;
  assignedComputerId: string | null;
  computerAssignmentMode: string;
}

export interface MobileWorkspaceSummaryResult {
  hostDeviceId: string;
  hostDisplayName: string;
  generatedAt: number;
  minions: MobileMinionSummary[];
  channelsCount: number;
  pendingApprovalsCount: number;
  pairedComputersCount: number;
  museNamespaceVersion?: typeof MUSE_MOBILE_NAMESPACE_VERSION;
  museRpcMethods?: readonly MuseMobileRpcMethod[];
  museEvents?: readonly MuseMobileEventName[];
}

// ---- Pairing Code & URI Utilities ----

const PAIRING_ALPHABET_RE = /[^A-Z0-9]/g;

/** Normalizes user-typed or QR pairing codes (strips dashes/spaces, uppercases). */
export function normalizePairingCode(raw: string): string {
  return raw.toUpperCase().replace(PAIRING_ALPHABET_RE, '');
}

/** Formats an 8-character code as `XXXX-XXXX` for easy manual entry. */
export function formatPairingCode(raw: string): string {
  const clean = normalizePairingCode(raw);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64UrlUtf8(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const binary = atob(normalized + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function buildMobilePairingUri(payload: Omit<MobilePairingUriPayload, 'version'>): string {
  const params = new URLSearchParams();
  params.set('h', payload.hostDeviceId);
  params.set('f', payload.hostFingerprintPrefix);
  params.set('c', formatPairingCode(payload.pairingCode));
  params.set('r', payload.routeKind);
  params.set('u', encodeBase64UrlUtf8(payload.wsUrl));
  if (payload.hostDisplayName.trim()) {
    params.set('n', payload.hostDisplayName.trim().slice(0, 48));
  }
  return `${MOBILE_PAIRING_URI_SCHEME}1?${params.toString()}`;
}

export function parseMobilePairingUri(raw: string): MobilePairingUriPayload | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(`${MOBILE_PAIRING_URI_SCHEME}1?`)) {
    return null;
  }
  const queryStr = trimmed.slice(`${MOBILE_PAIRING_URI_SCHEME}1?`.length);
  const params = new URLSearchParams(queryStr);
  const hostDeviceId = params.get('h')?.trim() ?? '';
  const hostFingerprintPrefix = params.get('f')?.trim() ?? '';
  const pairingCode = normalizePairingCode(params.get('c') ?? '');
  const routeRaw = params.get('r')?.trim() ?? '';
  const encodedUrl = params.get('u')?.trim() ?? '';
  const hostDisplayName = params.get('n')?.trim() ?? '';

  if (
    !hostDeviceId ||
    !hostFingerprintPrefix ||
    pairingCode.length < 8 ||
    !encodedUrl ||
    !isMobileRouteKind(routeRaw)
  ) {
    return null;
  }
  const wsUrl = decodeBase64UrlUtf8(encodedUrl);
  if (!wsUrl || (!wsUrl.startsWith('ws://') && !wsUrl.startsWith('wss://'))) {
    return null;
  }
  return {
    version: 1,
    hostDeviceId,
    hostFingerprintPrefix,
    pairingCode,
    routeKind: routeRaw,
    wsUrl,
    hostDisplayName,
  };
}

export function isMobileRouteKind(value: string): value is MobileRouteKind {
  return value === 'lan' || value === 'tailscale' || value === 'cloudflare' || value === 'relay';
}
