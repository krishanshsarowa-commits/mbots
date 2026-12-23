import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { ActionApproval, Minion } from './api';
import { isTauriEnvironment } from './tauri';
import {
  browserAcknowledgeMuseHeartbeatRun,
  browserCreateMessengerPairingCode,
  browserCreateMuseSpaceFromPrompt,
  browserCreateMuseThread,
  browserDeleteMuseHeartbeat,
  browserDeleteMuseSpace,
  browserDeleteMuseThread,
  browserDispatchMessengerApprovalChallenge,
  browserGetMuseHeartbeatRuns,
  browserGetMuseMessages,
  browserGetMuseMessengersOverview,
  browserGetMuseOverview,
  browserGetMuseVoiceConfig,
  browserGetUiMode,
  browserListMuseHeartbeats,
  browserListMuseMessengerLog,
  browserListMuseSpaces,
  browserProbeMuseVoiceCapabilities,
  browserResolveMuseProposal,
  browserRevokeMessengerSender,
  browserRunMuseHeartbeatNow,
  browserSaveMuseHeartbeat,
  browserSendMuseMessage,
  browserSetMuseHeartbeatEnabled,
  browserSetMuseMessengerSecret,
  browserSetMuseVoiceApiKey,
  browserSetUiMode,
  browserSimulateMessengerInbound,
  browserStopMuseTask,
  browserToggleMuseChecklistItem,
  browserToggleMuseSpacePin,
  browserToggleMuseThreadPin,
  browserUpdateMuseMessengerConfig,
  browserUpdateMuseVoiceConfig,
  subscribeBrowserMuseUpdates,
} from './browserMuse';

export type UiMode = 'full' | 'muse';

export const MUSE_UPDATED_EVENT = 'muse:updated';

export interface MuseCitation {
  kind: 'crm' | 'library' | 'schedule' | 'bot' | 'space' | string;
  id: string | null;
  label: string;
  detail: string;
}

export interface MuseThread {
  id: string;
  title: string;
  pinned: boolean;
  archived: boolean;
  lastMessagePreview: string;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MuseMessage {
  id: string;
  threadId: string;
  role: 'user' | 'assistant' | string;
  content: string;
  taskId: string | null;
  mode: 'direct' | 'orchestrated' | 'proposal' | string;
  status: 'completed' | 'awaiting_approval' | 'stopped' | 'needs_review' | string;
  providerId: string | null;
  modelId: string | null;
  citations: MuseCitation[];
  createdAt: number;
  completedAt: number | null;
}

export interface MuseTaskStep {
  id: string;
  taskId: string;
  stepOrder: number;
  kind: 'context' | 'delegate' | 'synthesize' | 'proposal' | string;
  title: string;
  detail: string;
  minionId: string | null;
  minionName: string;
  computerName: string;
  status: 'pending' | 'running' | 'completed' | 'awaiting_approval' | 'declined' | 'stopped' | string;
  startedAt: number | null;
  completedAt: number | null;
}

export interface HireBotProposalPayload {
  name: string;
  roleId: string;
  roleName: string;
  characterId: string;
  paletteId: string;
  instructions?: string;
}

export interface CreateScheduleProposalPayload {
  name: string;
  minionId: string;
  minionName?: string;
  prompt: string;
  scheduleKind: 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'interval_hours';
  scheduleTime: string;
  scheduleDays?: number[];
  cadenceLabel?: string;
}

export interface MuseTask {
  id: string;
  threadId: string;
  messageId: string | null;
  title: string;
  goalText: string;
  executionMode: 'direct' | 'orchestrated' | 'proposal' | string;
  status: 'planning' | 'running' | 'awaiting_approval' | 'completed' | 'stopped' | 'needs_review' | string;
  hasSideEffectRisk: boolean;
  summaryText: string;
  proposalKind: 'hire_bot' | 'create_schedule' | null | string;
  proposalPayload: Record<string, unknown>;
  proposalStatus: 'pending' | 'approved' | 'declined' | null | string;
  steps: MuseTaskStep[];
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface MuseSpaceMetric {
  label: string;
  value: string;
  tone: 'neutral' | 'attention' | string;
}

export interface MuseSpaceWidgetItem {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  done: boolean | null;
  targetKind: string | null;
  targetId: string | null;
}

export interface MuseSpaceWidgetView {
  id: string;
  spaceId: string;
  widgetOrder: number;
  widgetKind:
    | 'kpi_strip'
    | 'crm_deals'
    | 'pending_approvals'
    | 'upcoming_schedules'
    | 'library_recent'
    | 'team_roster'
    | 'checklist'
    | string;
  title: string;
  metrics: MuseSpaceMetric[];
  items: MuseSpaceWidgetItem[];
  emptyText: string;
}

export interface MuseSpaceView {
  id: string;
  title: string;
  description: string;
  iconKey: string;
  templateKind: string;
  pinned: boolean;
  sortOrder: number;
  badgeCount: number;
  widgets: MuseSpaceWidgetView[];
  createdAt: number;
  updatedAt: number;
}

export type MuseHeartbeatKind =
  | 'morning_pulse'
  | 'stale_deals'
  | 'approval_nudge'
  | 'budget_watch'
  | 'schedule_digest'
  | 'custom';

export interface MuseHeartbeat {
  id: string;
  name: string;
  kind: MuseHeartbeatKind | string;
  description: string;
  intervalMinutes: number;
  quietWhenCalm: boolean;
  enabled: boolean;
  lastRunAt: number | null;
  lastStatus: 'idle' | 'calm' | 'attention' | 'error' | string;
  lastSummary: string;
  nextRunAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface MuseHeartbeatRun {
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

export interface SaveMuseHeartbeatInput {
  id?: string | null;
  name: string;
  kind: MuseHeartbeatKind;
  description?: string;
  intervalMinutes?: number;
  quietWhenCalm?: boolean;
  enabled?: boolean;
}

export interface RunMuseHeartbeatResult {
  heartbeat: MuseHeartbeat;
  run: MuseHeartbeatRun | null;
  stayedQuiet: boolean;
}

export type MuseVoiceEngineMode = 'browser_native' | 'local_offline' | 'cloud_realtime';
export type MuseVoiceCloudProvider = 'openai_realtime' | 'gemini_live';

export interface MuseVoiceConfigView {
  engineMode: MuseVoiceEngineMode | string;
  cloudProvider: MuseVoiceCloudProvider | string;
  autoSpeakReplies: boolean;
  handsFreeLoop: boolean;
  bargeInEnabled: boolean;
  speechRate: number;
  language: string;
  voiceName: string;
  whisperBinaryPath: string;
  piperBinaryPath: string;
  whisperDetected: boolean;
  piperDetected: boolean;
  hasOpenaiKey: boolean;
  openaiKeyHint: string | null;
  hasGeminiKey: boolean;
  geminiKeyHint: string | null;
}

export interface UpdateMuseVoiceConfigInput {
  engineMode?: MuseVoiceEngineMode;
  cloudProvider?: MuseVoiceCloudProvider;
  autoSpeakReplies?: boolean;
  handsFreeLoop?: boolean;
  bargeInEnabled?: boolean;
  speechRate?: number;
  language?: string;
  voiceName?: string;
  whisperBinaryPath?: string;
  piperBinaryPath?: string;
}

export interface MuseVoiceCapabilities {
  builtInAvailable: boolean;
  whisperDetected: boolean;
  piperDetected: boolean;
  cloudReady: boolean;
  summary: string;
}

export type MuseMessengerPlatform = 'telegram' | 'whatsapp';
export type WhatsAppTransportMode = 'cloud_api' | 'local_qr_bridge';

export interface MuseMessengerView {
  platform: MuseMessengerPlatform | string;
  enabled: boolean;
  transportMode: 'long_polling' | WhatsAppTransportMode | string;
  botLabel: string;
  phoneNumberId: string;
  qrBridgeUrl: string;
  hasSecret: boolean;
  secretHint: string | null;
  allowlistedSenderId: string;
  allowlistedDisplayName: string;
  paired: boolean;
  pairingActive: boolean;
  pairingCodeHint: string;
  pairingExpiresAt: number | null;
  lastStatus: string;
  lastError: string | null;
  lastSeenAt: number | null;
  updatedAt: number;
}

export interface MuseMessengerApprovalView {
  id: string;
  platform: MuseMessengerPlatform | string;
  targetKind: 'muse_proposal' | 'action_approval' | string;
  targetId: string;
  riskTier: 'routine' | 'high_risk' | string;
  codeHint: string;
  summary: string;
  status: 'pending' | 'approved' | 'declined' | 'expired' | 'blocked_desktop_only' | string;
  expiresAt: number;
  createdAt: number;
  resolvedAt: number | null;
}

export interface MuseMessengerLogEntry {
  id: string;
  platform: MuseMessengerPlatform | string;
  direction: 'inbound' | 'outbound' | 'system' | string;
  senderId: string;
  outcome: string;
  detail: string;
  createdAt: number;
}

export interface MuseMessengersOverview {
  telegram: MuseMessengerView;
  whatsapp: MuseMessengerView;
  pendingApprovals: MuseMessengerApprovalView[];
  recentLog: MuseMessengerLogEntry[];
}

export interface UpdateMuseMessengerConfigInput {
  platform: MuseMessengerPlatform;
  enabled?: boolean;
  transportMode?: 'long_polling' | WhatsAppTransportMode;
  botLabel?: string;
  phoneNumberId?: string;
  qrBridgeUrl?: string;
}

export interface MessengerPairingCodeView {
  platform: MuseMessengerPlatform | string;
  pairingCode: string;
  expiresAt: number;
  instruction: string;
}

export interface DispatchMessengerApprovalInput {
  platform: MuseMessengerPlatform;
  targetKind: 'muse_proposal' | 'action_approval';
  targetId: string;
  riskLevel: 'routine' | 'money' | 'destructive' | string;
  summary: string;
}

export interface DispatchMessengerApprovalResult {
  approval: MuseMessengerApprovalView;
  oneTimeCode: string | null;
  messageSent: string;
}

export interface InboundMessengerOutcome {
  allowed: boolean;
  outcome: string;
  replyText: string;
  threadId: string | null;
  proposalCode: string | null;
}

export interface MusePulseSummary {
  teamCount: number;
  pendingApprovalsCount: number;
  pendingProposalsCount: number;
  openDealsCount: number;
  openDealsValueMinor: number;
  upcomingFollowupsCount: number;
  activeSchedulesCount: number;
  libraryItemsCount: number;
  pairedComputersCount: number;
  todayUsageAttempts: number;
  spacesCount: number;
  unreadHeartbeatsCount: number;
}

export interface MuseOverview {
  uiMode: UiMode;
  pulse: MusePulseSummary;
  threads: MuseThread[];
  recentTasks: MuseTask[];
  pendingApprovals: ActionApproval[];
  spaces: MuseSpaceView[];
  heartbeats: MuseHeartbeat[];
  unreadHeartbeatRuns: MuseHeartbeatRun[];
}

export interface SendMuseMessageResult {
  thread: MuseThread;
  userMessage: MuseMessage;
  assistantMessage: MuseMessage;
  task: MuseTask | null;
}

export interface ResolveMuseProposalResult {
  task: MuseTask;
  createdMinion: Minion | null;
  createdAutomationId: string | null;
  note: string;
}

export async function getUiMode(): Promise<UiMode> {
  if (!isTauriEnvironment()) return browserGetUiMode();
  const mode = await invoke<string>('get_ui_mode');
  return mode === 'muse' ? 'muse' : 'full';
}

export async function setUiMode(mode: UiMode): Promise<UiMode> {
  if (!isTauriEnvironment()) return browserSetUiMode(mode);
  const res = await invoke<string>('set_ui_mode', { mode });
  return res === 'muse' ? 'muse' : 'full';
}

export async function getMuseOverview(): Promise<MuseOverview> {
  if (!isTauriEnvironment()) return browserGetMuseOverview();
  return invoke<MuseOverview>('get_muse_overview');
}

export async function createMuseThread(title?: string | null): Promise<MuseThread> {
  if (!isTauriEnvironment()) return browserCreateMuseThread(title ?? null);
  return invoke<MuseThread>('create_muse_thread', { title: title ?? null });
}

export async function deleteMuseThread(threadId: string): Promise<void> {
  if (!isTauriEnvironment()) return browserDeleteMuseThread(threadId);
  await invoke<void>('delete_muse_thread', { threadId });
}

export async function toggleMuseThreadPin(threadId: string): Promise<MuseThread> {
  if (!isTauriEnvironment()) return browserToggleMuseThreadPin(threadId);
  return invoke<MuseThread>('toggle_muse_thread_pin', { threadId });
}

export async function getMuseMessages(threadId: string): Promise<MuseMessage[]> {
  if (!isTauriEnvironment()) return browserGetMuseMessages(threadId);
  return invoke<MuseMessage[]>('get_muse_messages', { threadId });
}

export async function sendMuseMessage(
  threadId: string | null,
  content: string,
): Promise<SendMuseMessageResult> {
  if (!isTauriEnvironment()) return browserSendMuseMessage(threadId, content);
  return invoke<SendMuseMessageResult>('send_muse_message', {
    threadId,
    content,
  });
}

export async function stopMuseTask(taskId: string): Promise<MuseTask> {
  if (!isTauriEnvironment()) return browserStopMuseTask(taskId);
  return invoke<MuseTask>('stop_muse_task', { taskId });
}

export async function resolveMuseProposal(
  taskId: string,
  decision: 'approve' | 'decline',
): Promise<ResolveMuseProposalResult> {
  if (!isTauriEnvironment()) return browserResolveMuseProposal(taskId, decision);
  return invoke<ResolveMuseProposalResult>('resolve_muse_proposal', {
    taskId,
    decision,
  });
}

export async function listMuseSpaces(): Promise<MuseSpaceView[]> {
  if (!isTauriEnvironment()) return browserListMuseSpaces();
  return invoke<MuseSpaceView[]>('list_muse_spaces');
}

export async function createMuseSpaceFromPrompt(prompt: string): Promise<MuseSpaceView> {
  if (!isTauriEnvironment()) return browserCreateMuseSpaceFromPrompt(prompt);
  return invoke<MuseSpaceView>('create_muse_space_from_prompt', { prompt });
}

export async function toggleMuseSpacePin(spaceId: string): Promise<MuseSpaceView> {
  if (!isTauriEnvironment()) return browserToggleMuseSpacePin(spaceId);
  return invoke<MuseSpaceView>('toggle_muse_space_pin', { spaceId });
}

export async function deleteMuseSpace(spaceId: string): Promise<void> {
  if (!isTauriEnvironment()) return browserDeleteMuseSpace(spaceId);
  await invoke<void>('delete_muse_space', { spaceId });
}

export async function toggleMuseChecklistItem(
  widgetId: string,
  itemId: string,
): Promise<MuseSpaceView> {
  if (!isTauriEnvironment()) return browserToggleMuseChecklistItem(widgetId, itemId);
  return invoke<MuseSpaceView>('toggle_muse_checklist_item', { widgetId, itemId });
}

export async function listMuseHeartbeats(): Promise<MuseHeartbeat[]> {
  if (!isTauriEnvironment()) return browserListMuseHeartbeats();
  return invoke<MuseHeartbeat[]>('list_muse_heartbeats');
}

export async function saveMuseHeartbeat(
  input: SaveMuseHeartbeatInput,
): Promise<MuseHeartbeat> {
  if (!isTauriEnvironment()) return browserSaveMuseHeartbeat(input);
  return invoke<MuseHeartbeat>('save_muse_heartbeat', { input });
}

export async function setMuseHeartbeatEnabled(
  heartbeatId: string,
  enabled: boolean,
): Promise<MuseHeartbeat> {
  if (!isTauriEnvironment()) return browserSetMuseHeartbeatEnabled(heartbeatId, enabled);
  return invoke<MuseHeartbeat>('set_muse_heartbeat_enabled', { heartbeatId, enabled });
}

export async function deleteMuseHeartbeat(heartbeatId: string): Promise<void> {
  if (!isTauriEnvironment()) return browserDeleteMuseHeartbeat(heartbeatId);
  await invoke<void>('delete_muse_heartbeat', { heartbeatId });
}

export async function runMuseHeartbeatNow(
  heartbeatId: string,
): Promise<RunMuseHeartbeatResult> {
  if (!isTauriEnvironment()) return browserRunMuseHeartbeatNow(heartbeatId);
  return invoke<RunMuseHeartbeatResult>('run_muse_heartbeat_now', { heartbeatId });
}

export async function acknowledgeMuseHeartbeatRun(runId: string): Promise<void> {
  if (!isTauriEnvironment()) return browserAcknowledgeMuseHeartbeatRun(runId);
  await invoke<void>('acknowledge_muse_heartbeat_run', { runId });
}

export async function getMuseHeartbeatRuns(limit = 25): Promise<MuseHeartbeatRun[]> {
  if (!isTauriEnvironment()) return browserGetMuseHeartbeatRuns(limit);
  return invoke<MuseHeartbeatRun[]>('get_muse_heartbeat_runs', { limit });
}

export async function getMuseVoiceConfig(): Promise<MuseVoiceConfigView> {
  if (!isTauriEnvironment()) return browserGetMuseVoiceConfig();
  return invoke<MuseVoiceConfigView>('get_muse_voice_config');
}

export async function updateMuseVoiceConfig(
  input: UpdateMuseVoiceConfigInput,
): Promise<MuseVoiceConfigView> {
  if (!isTauriEnvironment()) return browserUpdateMuseVoiceConfig(input);
  return invoke<MuseVoiceConfigView>('update_muse_voice_config', { input });
}

export async function setMuseVoiceApiKey(
  provider: MuseVoiceCloudProvider,
  apiKey: string | null,
): Promise<MuseVoiceConfigView> {
  if (!isTauriEnvironment()) return browserSetMuseVoiceApiKey(provider, apiKey);
  return invoke<MuseVoiceConfigView>('set_muse_voice_api_key', {
    provider,
    apiKey,
  });
}

export async function probeMuseVoiceCapabilities(): Promise<MuseVoiceCapabilities> {
  if (!isTauriEnvironment()) return browserProbeMuseVoiceCapabilities();
  return invoke<MuseVoiceCapabilities>('probe_muse_voice_capabilities');
}

export async function getMuseMessengersOverview(): Promise<MuseMessengersOverview> {
  if (!isTauriEnvironment()) return browserGetMuseMessengersOverview();
  return invoke<MuseMessengersOverview>('get_muse_messengers_overview');
}

export async function updateMuseMessengerConfig(
  input: UpdateMuseMessengerConfigInput,
): Promise<MuseMessengerView> {
  if (!isTauriEnvironment()) return browserUpdateMuseMessengerConfig(input);
  return invoke<MuseMessengerView>('update_muse_messenger_config', { input });
}

export async function setMuseMessengerSecret(
  platform: MuseMessengerPlatform,
  secret: string | null,
): Promise<MuseMessengerView> {
  if (!isTauriEnvironment()) return browserSetMuseMessengerSecret(platform, secret);
  return invoke<MuseMessengerView>('set_muse_messenger_secret', { platform, secret });
}

export async function createMessengerPairingCode(
  platform: MuseMessengerPlatform,
): Promise<MessengerPairingCodeView> {
  if (!isTauriEnvironment()) return browserCreateMessengerPairingCode(platform);
  return invoke<MessengerPairingCodeView>('create_messenger_pairing_code', { platform });
}

export async function revokeMessengerSender(
  platform: MuseMessengerPlatform,
): Promise<MuseMessengerView> {
  if (!isTauriEnvironment()) return browserRevokeMessengerSender(platform);
  return invoke<MuseMessengerView>('revoke_messenger_sender', { platform });
}

export async function dispatchMessengerApprovalChallenge(
  input: DispatchMessengerApprovalInput,
): Promise<DispatchMessengerApprovalResult> {
  if (!isTauriEnvironment()) return browserDispatchMessengerApprovalChallenge(input);
  return invoke<DispatchMessengerApprovalResult>('dispatch_messenger_approval_challenge', {
    input,
  });
}

export async function simulateMessengerInbound(
  platform: MuseMessengerPlatform,
  senderId: string,
  senderName: string,
  text: string,
): Promise<InboundMessengerOutcome> {
  if (!isTauriEnvironment()) {
    return browserSimulateMessengerInbound(platform, senderId, senderName, text);
  }
  return invoke<InboundMessengerOutcome>('simulate_messenger_inbound', {
    platform,
    senderId,
    senderName,
    text,
  });
}

export async function listMuseMessengerLog(limit = 40): Promise<MuseMessengerLogEntry[]> {
  if (!isTauriEnvironment()) return browserListMuseMessengerLog(limit);
  return invoke<MuseMessengerLogEntry[]>('list_muse_messenger_log', { limit });
}

export async function subscribeMuseUpdates(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriEnvironment()) return subscribeBrowserMuseUpdates(handler);
  return listen(MUSE_UPDATED_EVENT, () => handler());
}
