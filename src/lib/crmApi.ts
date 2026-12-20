import { invoke } from '@tauri-apps/api/core';
import { browserRuntime } from './api';
import { isTauriEnvironment } from './tauri';
import {
  browserAddCrmNote,
  browserArchiveCrmCompany,
  browserArchiveCrmContact,
  browserCheckCrmDuplicates,
  browserDeleteCrmActivity,
  browserGetCrmCompanyDetail,
  browserGetCrmContactDetail,
  browserLinkCrmConversation,
  browserLinkCrmFile,
  browserLinkCrmPermittedMessage,
  browserListCrmActivities,
  browserListCrmCompanies,
  browserListCrmContacts,
  browserListCrmLinkableConversations,
  browserListLinkablePermittedMessages,
  browserMergeCrmCompanies,
  browserMergeCrmContacts,
  browserSaveCrmCompany,
  browserSaveCrmContact,
} from './browserCrm';

export type CrmConsentStatus = 'unknown' | 'opted_in' | 'opted_out';
export type CrmPreferredChannel = 'email' | 'phone' | 'slack' | 'chat';
export type CrmActivityKind = 'note' | 'call' | 'meeting' | 'message' | 'file' | 'conversation';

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
  activities: CrmActivity[];
  totalActivities: number;
}

export interface CrmContactDetail {
  contact: CrmContact;
  company: CrmCompany | null;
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
  kind?: CrmActivityKind | null;
  limit?: number;
  offset?: number;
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
  kind?: 'note' | 'call' | 'meeting';
  title: string;
  body: string;
  occurredAt?: number | null;
}

export interface LinkCrmFileInput {
  companyId?: string | null;
  contactId?: string | null;
  libraryItemId: string;
  note?: string | null;
}

export interface LinkCrmConversationInput {
  companyId?: string | null;
  contactId?: string | null;
  threadId?: string | null;
  channelId?: string | null;
  note?: string | null;
}

export interface LinkCrmMessageInput {
  companyId?: string | null;
  contactId?: string | null;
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
