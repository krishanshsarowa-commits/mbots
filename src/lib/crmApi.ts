import { invoke } from '@tauri-apps/api/core';
import { browserRuntime } from './api';
import { getSetting, isTauriEnvironment, setSetting } from './tauri';
import {
  browserAddCrmNote,
  browserArchiveCrmCompany,
  browserArchiveCrmContact,
  browserArchiveCrmDeal,
  browserCheckCrmDuplicates,
  browserDecideCrmFollowup,
  browserDeleteCrmActivity,
  browserDeleteCrmStage,
  browserGetCrmCompanyDetail,
  browserGetCrmContactDetail,
  browserGetCrmDealDetail,
  browserGetCrmFollowupDetail,
  browserLinkCrmConversation,
  browserLinkCrmFile,
  browserLinkCrmPermittedMessage,
  browserListCrmActivities,
  browserListCrmCompanies,
  browserListCrmContacts,
  browserListCrmDeals,
  browserListCrmFollowups,
  browserListCrmLinkableConversations,
  browserListCrmStages,
  browserListCrmTestInbox,
  browserListLinkablePermittedMessages,
  browserMergeCrmCompanies,
  browserMergeCrmContacts,
  browserMoveCrmDealStage,
  browserReorderCrmStages,
  browserRescheduleCrmFollowup,
  browserSaveCrmCompany,
  browserSaveCrmContact,
  browserSaveCrmDeal,
  browserSaveCrmFollowup,
  browserSaveCrmStage,
  browserStopCrmFollowup,
} from './browserCrm';

export type CrmConsentStatus = 'unknown' | 'opted_in' | 'opted_out';
export type CrmPreferredChannel = 'email' | 'phone' | 'slack' | 'chat';
export type CrmActivityKind =
  | 'note'
  | 'call'
  | 'meeting'
  | 'message'
  | 'file'
  | 'conversation'
  | 'stage_change'
  | 'followup_decision'
  | 'followup_delivery'
  | 'followup_stopped';
export type CrmFollowupStatus =
  | 'scheduled'
  | 'pending_approval'
  | 'rejected'
  | 'approved'
  | 'delivered'
  | 'stopped'
  | 'failed';
export type CrmFollowupChannelKind = 'test_inbox' | 'connected_app';
export type CrmStageOutcome = 'open' | 'won' | 'lost';
export type CrmDealsViewMode = 'board' | 'list';
export type CrmDealSortBy =
  | 'stage'
  | 'amount_minor'
  | 'expected_close_date'
  | 'title'
  | 'updated_at';

export const COMMON_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'JPY'] as const;

const CRM_DEALS_VIEW_MODE_KEY = 'crm_deals_view_mode';

export function currencyDecimals(currency: string): number {
  return currency.toUpperCase() === 'JPY' ? 0 : 2;
}

export function formatMoneyMinor(amountMinor: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  const decimals = currencyDecimals(code);
  const divisor = decimals === 0 ? 1 : 100;
  const value = amountMinor / divisor;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: amountMinor % divisor === 0 ? 0 : decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(decimals)}`;
  }
}

export function formatMinorForInput(amountMinor: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  if (decimals === 0) return String(Math.max(0, Math.round(amountMinor)));
  const whole = amountMinor / 100;
  return amountMinor % 100 === 0 ? String(whole) : whole.toFixed(2);
}

export function parseMoneyToMinor(raw: string, currency: string): number | null {
  const cleaned = raw.replace(/[,\s$€£¥₹]/g, '').trim();
  if (!cleaned) return 0;
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const decimals = currencyDecimals(currency);
  if (decimals === 0) {
    const n = Number.parseFloat(cleaned);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n);
  }
  const [wholeStr, fracStr = ''] = cleaned.split('.');
  const whole = Number.parseInt(wholeStr || '0', 10);
  const frac = Number.parseInt(fracStr.padEnd(2, '0').slice(0, 2), 10);
  if (!Number.isFinite(whole) || !Number.isFinite(frac)) return null;
  const minor = whole * 100 + frac;
  if (minor < 0 || minor > 9_000_000_000_000) return null;
  return minor;
}

export async function getSavedCrmDealsViewMode(): Promise<CrmDealsViewMode> {
  try {
    const raw = await getSetting(CRM_DEALS_VIEW_MODE_KEY);
    if (raw === 'board' || raw === 'list') return raw;
  } catch {
    // ignore
  }
  return 'board';
}

export async function saveCrmDealsViewMode(mode: CrmDealsViewMode): Promise<void> {
  try {
    await setSetting(CRM_DEALS_VIEW_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export interface CrmCompany {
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
  createdAt: number;
  updatedAt: number;
}

export interface CrmContact {
  id: string;
  companyId: string | null;
  companyName: string | null;
  companyDomain: string | null;
  fullName: string;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  preferredChannel: CrmPreferredChannel | null;
  consentStatus: CrmConsentStatus;
  notesSummary: string;
  ownerMinionId: string | null;
  archived: boolean;
  dealCount: number;
  activityCount: number;
  lastActivityAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CrmStage {
  id: string;
  name: string;
  sortOrder: number;
  defaultProbability: number;
  outcome: CrmStageOutcome;
  isDefault: boolean;
  dealCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface CrmDeal {
  id: string;
  title: string;
  companyId: string | null;
  companyName: string | null;
  primaryContactId: string | null;
  primaryContactName: string | null;
  primaryContactEmail: string | null;
  stageId: string;
  stageName: string;
  stageOutcome: CrmStageOutcome;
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

export interface CrmActivity {
  id: string;
  companyId: string | null;
  companyNameSnapshot: string | null;
  contactId: string | null;
  contactNameSnapshot: string | null;
  dealId: string | null;
  dealTitleSnapshot: string | null;
  kind: CrmActivityKind;
  direction: string | null;
  title: string;
  body: string;
  authorKind: string;
  authorName: string;
  minionId: string | null;
  appId: string | null;
  appSlug: string | null;
  appNameSnapshot: string | null;
  externalMessageId: string | null;
  externalThreadRef: string | null;
  senderRef: string | null;
  recipientRef: string | null;
  libraryItemId: string | null;
  libraryVersionNumber: number | null;
  libraryTitleSnapshot: string | null;
  threadId: string | null;
  channelId: string | null;
  messageId: string | null;
  conversationTitleSnapshot: string | null;
  permissionCheckedAt: number | null;
  occurredAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface CrmListPage<T> {
  items: T[];
  total: number;
  hasMore: boolean;
}

export interface CrmCompanyDetail {
  company: CrmCompany;
  contacts: CrmContact[];
  deals: CrmDeal[];
  activities: CrmActivity[];
  totalActivities: number;
}

export interface CrmContactDetail {
  contact: CrmContact;
  company: CrmCompany | null;
  deals: CrmDeal[];
  activities: CrmActivity[];
  totalActivities: number;
}

export interface CrmDealDetail {
  deal: CrmDeal;
  stage: CrmStage;
  company: CrmCompany | null;
  primaryContact: CrmContact | null;
  activities: CrmActivity[];
  totalActivities: number;
}

export interface CrmDuplicateCandidate {
  entityKind: 'company' | 'contact';
  id: string;
  displayName: string;
  subtitle: string;
  matchReason: string;
  exactConflict: boolean;
}

export interface LinkablePermittedMessage {
  appId: string;
  appSlug: string;
  appName: string;
  externalMessageId: string;
  externalThreadRef: string | null;
  direction: 'inbound' | 'outbound';
  subject: string;
  snippet: string;
  senderRef: string | null;
  recipientRef: string | null;
  occurredAt: number;
  sourceKind: 'approval' | 'app_sync';
  alreadyLinked: boolean;
}

export interface CrmLinkableThread {
  threadId: string;
  minionId: string;
  minionName: string;
  title: string;
  messageCount: number;
  updatedAt: number;
}

export interface CrmLinkableChannel {
  channelId: string;
  name: string;
  description: string;
  updatedAt: number;
}

export interface CrmLinkableConversations {
  threads: CrmLinkableThread[];
  channels: CrmLinkableChannel[];
}

export interface CrmListQuery {
  search?: string;
  companyId?: string | null;
  consentStatus?: string | null;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

export interface CrmActivityQuery {
  companyId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  kind?: CrmActivityKind | null;
  limit?: number;
  offset?: number;
}

export interface CrmDealQuery {
  search?: string;
  stageId?: string | null;
  outcome?: CrmStageOutcome | null;
  ownerMinionId?: string | null;
  unassignedOnly?: boolean;
  companyId?: string | null;
  contactId?: string | null;
  currency?: string | null;
  includeArchived?: boolean;
  sortBy?: CrmDealSortBy;
  sortDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface SaveCrmStageInput {
  id?: string | null;
  name: string;
  defaultProbability: number;
  outcome: CrmStageOutcome;
}

export interface SaveCrmDealInput {
  id?: string | null;
  title: string;
  companyId?: string | null;
  primaryContactId?: string | null;
  stageId?: string | null;
  amountMinor?: number;
  currency?: string;
  manualProbability?: number | null;
  clearManualProbability?: boolean;
  expectedCloseDate?: string | null;
  closeReason?: string | null;
  ownerMinionId?: string | null;
  nextStep?: string | null;
  summary?: string | null;
}

export interface MoveCrmDealStageInput {
  dealId: string;
  stageId: string;
  targetPosition?: number | null;
  closeReason?: string | null;
}

export interface SaveCrmCompanyInput {
  id?: string | null;
  name: string;
  domain?: string | null;
  industry?: string | null;
  website?: string | null;
  phone?: string | null;
  location?: string | null;
  summary?: string | null;
  ownerMinionId?: string | null;
  allowDuplicate?: boolean;
}

export interface SaveCrmContactInput {
  id?: string | null;
  companyId?: string | null;
  fullName: string;
  jobTitle?: string | null;
  email?: string | null;
  phone?: string | null;
  preferredChannel?: CrmPreferredChannel | null;
  consentStatus?: CrmConsentStatus;
  notesSummary?: string | null;
  ownerMinionId?: string | null;
}

export interface CheckCrmDuplicatesInput {
  entityKind: 'company' | 'contact';
  excludeId?: string | null;
  name?: string | null;
  domain?: string | null;
  email?: string | null;
  phone?: string | null;
  companyId?: string | null;
}

export interface AddCrmNoteInput {
  companyId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  kind?: 'note' | 'call' | 'meeting';
  title: string;
  body: string;
  occurredAt?: number | null;
}

export interface LinkCrmFileInput {
  companyId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  libraryItemId: string;
  note?: string | null;
}

export interface LinkCrmConversationInput {
  companyId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  threadId?: string | null;
  channelId?: string | null;
  note?: string | null;
}

export interface LinkCrmMessageInput {
  companyId?: string | null;
  contactId?: string | null;
  dealId?: string | null;
  appId: string;
  externalMessageId: string;
  externalThreadRef?: string | null;
  direction?: 'inbound' | 'outbound';
  subject: string;
  snippet: string;
  senderRef?: string | null;
  recipientRef?: string | null;
  occurredAt?: number | null;
}

export async function listCrmCompanies(
  query: CrmListQuery = {},
): Promise<CrmListPage<CrmCompany>> {
  if (isTauriEnvironment()) {
    return invoke<CrmListPage<CrmCompany>>('list_crm_companies', { query });
  }
  return browserListCrmCompanies(query);
}

export async function listCrmContacts(
  query: CrmListQuery = {},
): Promise<CrmListPage<CrmContact>> {
  if (isTauriEnvironment()) {
    return invoke<CrmListPage<CrmContact>>('list_crm_contacts', { query });
  }
  return browserListCrmContacts(query);
}

export async function listCrmActivities(
  query: CrmActivityQuery = {},
): Promise<CrmListPage<CrmActivity>> {
  if (isTauriEnvironment()) {
    return invoke<CrmListPage<CrmActivity>>('list_crm_activities', { query });
  }
  return browserListCrmActivities(query);
}

export async function getCrmCompanyDetail(companyId: string): Promise<CrmCompanyDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmCompanyDetail>('get_crm_company_detail', { companyId });
  }
  return browserGetCrmCompanyDetail(companyId);
}

export async function getCrmContactDetail(contactId: string): Promise<CrmContactDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmContactDetail>('get_crm_contact_detail', { contactId });
  }
  return browserGetCrmContactDetail(contactId);
}

export async function checkCrmDuplicates(
  input: CheckCrmDuplicatesInput,
): Promise<CrmDuplicateCandidate[]> {
  if (isTauriEnvironment()) {
    return invoke<CrmDuplicateCandidate[]>('check_crm_duplicates', { input });
  }
  return browserCheckCrmDuplicates(input);
}

export async function saveCrmCompany(input: SaveCrmCompanyInput): Promise<CrmCompany> {
  if (isTauriEnvironment()) {
    return invoke<CrmCompany>('save_crm_company', { input });
  }
  return browserSaveCrmCompany(input);
}

export async function saveCrmContact(input: SaveCrmContactInput): Promise<CrmContact> {
  if (isTauriEnvironment()) {
    return invoke<CrmContact>('save_crm_contact', { input });
  }
  return browserSaveCrmContact(input);
}

export async function archiveCrmCompany(companyId: string, archived: boolean): Promise<void> {
  if (isTauriEnvironment()) {
    return invoke<void>('archive_crm_company', { companyId, archived });
  }
  browserArchiveCrmCompany(companyId, archived);
}

export async function archiveCrmContact(contactId: string, archived: boolean): Promise<void> {
  if (isTauriEnvironment()) {
    return invoke<void>('archive_crm_contact', { contactId, archived });
  }
  browserArchiveCrmContact(contactId, archived);
}

export async function mergeCrmCompanies(sourceId: string, targetId: string): Promise<CrmCompany> {
  if (isTauriEnvironment()) {
    return invoke<CrmCompany>('merge_crm_companies', { sourceId, targetId });
  }
  return browserMergeCrmCompanies(sourceId, targetId);
}

export async function mergeCrmContacts(sourceId: string, targetId: string): Promise<CrmContact> {
  if (isTauriEnvironment()) {
    return invoke<CrmContact>('merge_crm_contacts', { sourceId, targetId });
  }
  return browserMergeCrmContacts(sourceId, targetId);
}

export async function addCrmNote(input: AddCrmNoteInput): Promise<CrmActivity> {
  if (isTauriEnvironment()) {
    return invoke<CrmActivity>('add_crm_note', { input });
  }
  return browserAddCrmNote(input);
}

export async function linkCrmFile(input: LinkCrmFileInput): Promise<CrmActivity> {
  if (isTauriEnvironment()) {
    return invoke<CrmActivity>('link_crm_file', { input });
  }
  return browserLinkCrmFile(input);
}

export async function linkCrmConversation(input: LinkCrmConversationInput): Promise<CrmActivity> {
  if (isTauriEnvironment()) {
    return invoke<CrmActivity>('link_crm_conversation', { input });
  }
  return browserLinkCrmConversation(browserRuntime, input);
}

export async function listCrmLinkableConversations(): Promise<CrmLinkableConversations> {
  if (isTauriEnvironment()) {
    return invoke<CrmLinkableConversations>('list_crm_linkable_conversations');
  }
  return browserListCrmLinkableConversations(browserRuntime);
}

export async function listLinkablePermittedMessages(
  contactId?: string | null,
  companyId?: string | null,
): Promise<LinkablePermittedMessage[]> {
  if (isTauriEnvironment()) {
    return invoke<LinkablePermittedMessage[]>('list_linkable_permitted_messages', {
      contactId: contactId ?? null,
      companyId: companyId ?? null,
    });
  }
  return browserListLinkablePermittedMessages(browserRuntime, contactId ?? null, companyId ?? null);
}

export async function linkCrmPermittedMessage(input: LinkCrmMessageInput): Promise<CrmActivity> {
  if (isTauriEnvironment()) {
    return invoke<CrmActivity>('link_crm_permitted_message', { input });
  }
  return browserLinkCrmPermittedMessage(browserRuntime, input);
}

export async function deleteCrmActivity(activityId: string): Promise<void> {
  if (isTauriEnvironment()) {
    return invoke<void>('delete_crm_activity', { activityId });
  }
  browserDeleteCrmActivity(activityId);
}

export async function listCrmStages(): Promise<CrmStage[]> {
  if (isTauriEnvironment()) {
    return invoke<CrmStage[]>('list_crm_stages');
  }
  return browserListCrmStages();
}

export async function saveCrmStage(input: SaveCrmStageInput): Promise<CrmStage> {
  if (isTauriEnvironment()) {
    return invoke<CrmStage>('save_crm_stage', { input });
  }
  return browserSaveCrmStage(input);
}

export async function reorderCrmStages(stageIds: string[]): Promise<CrmStage[]> {
  if (isTauriEnvironment()) {
    return invoke<CrmStage[]>('reorder_crm_stages', { stageIds });
  }
  return browserReorderCrmStages(stageIds);
}

export async function deleteCrmStage(
  stageId: string,
  reassignStageId?: string | null,
): Promise<void> {
  if (isTauriEnvironment()) {
    return invoke<void>('delete_crm_stage', {
      stageId,
      reassignStageId: reassignStageId ?? null,
    });
  }
  browserDeleteCrmStage(stageId, reassignStageId ?? null);
}

export async function listCrmDeals(
  query: CrmDealQuery = {},
): Promise<CrmListPage<CrmDeal>> {
  if (isTauriEnvironment()) {
    return invoke<CrmListPage<CrmDeal>>('list_crm_deals', { query });
  }
  return browserListCrmDeals(browserRuntime, query);
}

export async function getCrmDealDetail(dealId: string): Promise<CrmDealDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmDealDetail>('get_crm_deal_detail', { dealId });
  }
  return browserGetCrmDealDetail(browserRuntime, dealId);
}

export async function saveCrmDeal(input: SaveCrmDealInput): Promise<CrmDeal> {
  if (isTauriEnvironment()) {
    return invoke<CrmDeal>('save_crm_deal', { input });
  }
  return browserSaveCrmDeal(browserRuntime, input);
}

export async function moveCrmDealStage(input: MoveCrmDealStageInput): Promise<CrmDeal> {
  if (isTauriEnvironment()) {
    return invoke<CrmDeal>('move_crm_deal_stage', { input });
  }
  return browserMoveCrmDealStage(browserRuntime, input);
}

export async function archiveCrmDeal(dealId: string, archived: boolean): Promise<void> {
  if (isTauriEnvironment()) {
    return invoke<void>('archive_crm_deal', { dealId, archived });
  }
  browserArchiveCrmDeal(dealId, archived);
}

// ---- Automated Customer Follow-Ups & Local Test Inbox (B.14) ----

export interface StoredFollowupAttachment {
  libraryItemId: string;
  titleSnapshot: string;
  filenameSnapshot: string;
  versionNumber: number;
  sha256: string;
}

export interface CrmFollowupAttachment extends StoredFollowupAttachment {
  currentVersion: number | null;
  isStale: boolean;
  missingOnDisk: boolean;
}

export interface CrmFollowup {
  id: string;
  occurrenceKey: string;
  dealId: string | null;
  dealTitle: string | null;
  dealStageOutcome: CrmStageOutcome | null;
  dealArchived: boolean;
  companyId: string | null;
  companyName: string | null;
  contactId: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactConsentStatus: CrmConsentStatus | null;
  minionId: string | null;
  minionName: string | null;
  minionRoleName: string | null;
  minionCharacterId: string | null;
  minionPaletteId: string | null;
  minionArchived: boolean;
  dueAt: number;
  status: CrmFollowupStatus;
  channelKind: CrmFollowupChannelKind;
  appId: string | null;
  appName: string;
  recipientName: string;
  recipientEmail: string;
  recipientEmailDrifted: boolean;
  subject: string;
  body: string;
  attachments: CrmFollowupAttachment[];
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

export interface CrmFollowupDecision {
  id: string;
  followupId: string;
  draftRevision: number;
  draftHash: string;
  decision: 'approved' | 'rejected' | 'invalidated' | 'stopped';
  note: string;
  decidedBy: string;
  decidedAt: number;
}

export interface CrmFollowupDelivery {
  id: string;
  followupId: string;
  draftRevision: number;
  draftHash: string;
  channelKind: CrmFollowupChannelKind;
  appId: string | null;
  appNameSnapshot: string;
  recipientName: string;
  recipientEmail: string;
  subject: string;
  body: string;
  attachments: StoredFollowupAttachment[];
  consentSnapshot: string;
  status: 'delivered' | 'failed';
  deliveryRef: string;
  errorMessage: string | null;
  deliveredAt: number;
}

export interface CrmFollowupDetail {
  followup: CrmFollowup;
  decisions: CrmFollowupDecision[];
  deliveries: CrmFollowupDelivery[];
}

export interface CrmFollowupQuery {
  dealId?: string | null;
  contactId?: string | null;
  companyId?: string | null;
  status?: CrmFollowupStatus | null;
  includeTerminal?: boolean;
  limit?: number;
  offset?: number;
}

export interface SaveCrmFollowupInput {
  id?: string | null;
  dealId?: string | null;
  companyId?: string | null;
  contactId?: string | null;
  minionId?: string | null;
  dueAt: number;
  channelKind?: CrmFollowupChannelKind | null;
  appId?: string | null;
  recipientName?: string | null;
  recipientEmail: string;
  subject: string;
  body: string;
  attachmentItemIds?: string[];
  markReadyForReview?: boolean;
}

export interface RescheduleCrmFollowupInput {
  followupId: string;
  dueAt: number;
}

export interface DecideCrmFollowupInput {
  followupId: string;
  action: 'reject' | 'approve' | 'approve_and_send';
  expectedDraftHash?: string | null;
  note?: string | null;
}

export async function listCrmFollowups(
  query: CrmFollowupQuery = {},
): Promise<CrmListPage<CrmFollowup>> {
  if (isTauriEnvironment()) {
    return invoke<CrmListPage<CrmFollowup>>('list_crm_followups', { query });
  }
  return browserListCrmFollowups(browserRuntime, query);
}

export async function getCrmFollowupDetail(followupId: string): Promise<CrmFollowupDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmFollowupDetail>('get_crm_followup_detail', { followupId });
  }
  return browserGetCrmFollowupDetail(browserRuntime, followupId);
}

export async function saveCrmFollowup(input: SaveCrmFollowupInput): Promise<CrmFollowupDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmFollowupDetail>('save_crm_followup', { input });
  }
  return browserSaveCrmFollowup(browserRuntime, input);
}

export async function rescheduleCrmFollowup(
  input: RescheduleCrmFollowupInput,
): Promise<CrmFollowupDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmFollowupDetail>('reschedule_crm_followup', { input });
  }
  return browserRescheduleCrmFollowup(browserRuntime, input);
}

export async function decideCrmFollowup(
  input: DecideCrmFollowupInput,
): Promise<CrmFollowupDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmFollowupDetail>('decide_crm_followup', { input });
  }
  return browserDecideCrmFollowup(browserRuntime, input);
}

export async function stopCrmFollowup(
  followupId: string,
  reason?: string | null,
): Promise<CrmFollowupDetail> {
  if (isTauriEnvironment()) {
    return invoke<CrmFollowupDetail>('stop_crm_followup', {
      followupId,
      reason: reason ?? null,
    });
  }
  return browserStopCrmFollowup(browserRuntime, followupId, reason ?? null);
}

export async function listCrmTestInbox(limit = 50): Promise<CrmFollowupDelivery[]> {
  if (isTauriEnvironment()) {
    return invoke<CrmFollowupDelivery[]>('list_crm_test_inbox', { limit });
  }
  return browserListCrmTestInbox(limit);
}

export function toDatetimeLocalValue(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocalValue(raw: string): number | null {
  if (!raw.trim()) return null;
  const parsed = new Date(raw);
  const ms = parsed.getTime();
  return Number.isFinite(ms) ? ms : null;
}
