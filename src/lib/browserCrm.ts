// Browser preview fallback for Bucket B.12 Contacts, Companies & Communication History.
// Mirrors src-tauri/src/crm.rs strictly (kept lazy inside CrmView chunk).
import type { BrowserRuntime } from './api';
import { browserRuntime } from './api';
import type {
  AddCrmNoteInput,
  CheckCrmDuplicatesInput,
  CrmActivity,
  CrmActivityQuery,
  CrmBotReportRow,
  CrmCompany,
  CrmCompanyDetail,
  CrmConsentStatus,
  CrmContact,
  CrmContactDetail,
  CrmCurrencyReport,
  CrmDeal,
  CrmDealDetail,
  CrmDealIntelligence,
  CrmDealQuery,
  CrmDuplicateCandidate,
  CrmFollowup,
  CrmFollowupAttachment,
  CrmFollowupChannelKind,
  CrmFollowupDecision,
  CrmFollowupDelivery,
  CrmFollowupDetail,
  CrmFollowupQuery,
  CrmFollowupStatus,
  CrmLeadScore,
  CrmLeadScoreFactor,
  CrmLinkableConversations,
  CrmListPage,
  CrmListQuery,
  CrmPeriodForecastRow,
  CrmPreferredChannel,
  CrmResearchCategory,
  CrmResearchConfidence,
  CrmResearchNote,
  CrmResearchSourceKind,
  CrmSalesReport,
  CrmSalesReportGranularity,
  CrmSalesReportQuery,
  CrmScoreAuditEvent,
  CrmStage,
  CrmStageOutcome,
  CrmStageReportRow,
  CrmTraceableDeal,
  CrmWonPeriodRow,
  DecideCrmFollowupInput,
  LinkCrmConversationInput,
  LinkCrmFileInput,
  LinkCrmMessageInput,
  LinkablePermittedMessage,
  MoveCrmDealStageInput,
  RescheduleCrmFollowupInput,
  SaveCrmCompanyInput,
  SaveCrmContactInput,
  SaveCrmDealInput,
  SaveCrmFollowupInput,
  SaveCrmResearchNoteInput,
  SaveCrmStageInput,
  SetCrmLeadScoreOverrideInput,
  StoredFollowupAttachment,
} from './crmApi';

export const BROWSER_CRM_STORAGE_KEY = 'mbots-v2-crm-preview-v1';
const LIBRARY_PREVIEW_STORAGE_KEY = 'mbots-v2-library-preview-v1';

interface StoredCompany {
  id: string;
  name: string;
  normalizedName: string;
  domain: string | null;
  normalizedDomain: string | null;
  industry: string | null;
  website: string | null;
  phone: string | null;
  location: string | null;
  summary: string;
  ownerMinionId: string | null;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

interface StoredContact {
  id: string;
  companyId: string | null;
  fullName: string;
  normalizedName: string;
  jobTitle: string | null;
  email: string | null;
  normalizedEmail: string | null;
  phone: string | null;
  normalizedPhone: string | null;
  preferredChannel: CrmPreferredChannel | null;
  consentStatus: CrmConsentStatus;
  notesSummary: string;
  ownerMinionId: string | null;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

interface StoredStage {
  id: string;
  name: string;
  normalizedName: string;
  sortOrder: number;
  defaultProbability: number;
  outcome: CrmStageOutcome;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

interface StoredDeal {
  id: string;
  title: string;
  normalizedTitle: string;
  companyId: string | null;
  primaryContactId: string | null;
  stageId: string;
  stagePosition: number;
  amountMinor: number;
  currency: string;
  manualProbability: number | null;
  expectedCloseDate: string | null;
  closedAt: number | null;
  closeReason: string;
  ownerMinionId: string | null;
  ownerMinionNameSnapshot: string | null;
  ownerMinionRoleSnapshot: string | null;
  nextStep: string;
  summary: string;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

interface StoredFollowup {
  id: string;
  occurrenceKey: string;
  dealId: string | null;
  companyId: string | null;
  contactId: string | null;
  minionId: string | null;
  minionNameSnapshot: string | null;
  minionRoleSnapshot: string | null;
  dueAt: number;
  status: CrmFollowupStatus;
  channelKind: CrmFollowupChannelKind;
  appId: string | null;
  appNameSnapshot: string;
  recipientName: string;
  recipientEmail: string;
  subject: string;
  body: string;
  attachments: StoredFollowupAttachment[];
  draftRevision: number;
  draftHash: string;
  approvedRevision: number | null;
  approvedHash: string | null;
  approvedAt: number | null;
  stoppedReason: string;
  stoppedAt: number | null;
  deliveredAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredLeadScore {
  dealId: string;
  suggestedScore: number;
  scoreBand: 'high' | 'medium' | 'low';
  factors: CrmLeadScoreFactor[];
  ownerOverrideScore: number | null;
  ownerOverrideReason: string;
  ownerOverrideAt: number | null;
  computedAt: number;
  updatedAt: number;
}

interface StoredCrmState {
  companies: StoredCompany[];
  contacts: StoredContact[];
  stages: StoredStage[];
  deals: StoredDeal[];
  activities: CrmActivity[];
  followups: StoredFollowup[];
  followupDecisions: CrmFollowupDecision[];
  followupDeliveries: CrmFollowupDelivery[];
  researchNotes: CrmResearchNote[];
  leadScores: Record<string, StoredLeadScore>;
  scoreAuditEvents: CrmScoreAuditEvent[];
}

function defaultStagesSeed(now: number): StoredStage[] {
  return [
    { id: 'stage-lead', name: 'Lead', normalizedName: 'lead', sortOrder: 10, defaultProbability: 10, outcome: 'open', isDefault: true, createdAt: now, updatedAt: now },
    { id: 'stage-qualified', name: 'Qualified', normalizedName: 'qualified', sortOrder: 20, defaultProbability: 25, outcome: 'open', isDefault: true, createdAt: now, updatedAt: now },
    { id: 'stage-proposal', name: 'Proposal', normalizedName: 'proposal', sortOrder: 30, defaultProbability: 50, outcome: 'open', isDefault: true, createdAt: now, updatedAt: now },
    { id: 'stage-negotiation', name: 'Negotiation', normalizedName: 'negotiation', sortOrder: 40, defaultProbability: 75, outcome: 'open', isDefault: true, createdAt: now, updatedAt: now },
    { id: 'stage-won', name: 'Won', normalizedName: 'won', sortOrder: 50, defaultProbability: 100, outcome: 'won', isDefault: true, createdAt: now, updatedAt: now },
    { id: 'stage-lost', name: 'Lost', normalizedName: 'lost', sortOrder: 60, defaultProbability: 0, outcome: 'lost', isDefault: true, createdAt: now, updatedAt: now },
  ];
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readState(): StoredCrmState {
  const now = Date.now();
  try {
    const raw = window.localStorage.getItem(BROWSER_CRM_STORAGE_KEY);
    if (!raw) {
      return {
        companies: [],
        contacts: [],
        stages: defaultStagesSeed(now),
        deals: [],
        activities: [],
        followups: [],
        followupDecisions: [],
        followupDeliveries: [],
        researchNotes: [],
        leadScores: {},
        scoreAuditEvents: [],
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredCrmState>;
    const stages =
      Array.isArray(parsed.stages) && parsed.stages.length > 0
        ? parsed.stages
        : defaultStagesSeed(now);
    return {
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      stages,
      deals: Array.isArray(parsed.deals) ? parsed.deals : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
      followups: Array.isArray(parsed.followups) ? parsed.followups : [],
      followupDecisions: Array.isArray(parsed.followupDecisions) ? parsed.followupDecisions : [],
      followupDeliveries: Array.isArray(parsed.followupDeliveries) ? parsed.followupDeliveries : [],
      researchNotes: Array.isArray(parsed.researchNotes) ? parsed.researchNotes : [],
      leadScores:
        parsed.leadScores &&
        typeof parsed.leadScores === 'object' &&
        !Array.isArray(parsed.leadScores)
          ? parsed.leadScores
          : {},
      scoreAuditEvents: Array.isArray(parsed.scoreAuditEvents) ? parsed.scoreAuditEvents : [],
    };
  } catch {
    return {
      companies: [],
      contacts: [],
      stages: defaultStagesSeed(now),
      deals: [],
      activities: [],
      followups: [],
      followupDecisions: [],
      followupDeliveries: [],
      researchNotes: [],
      leadScores: {},
      scoreAuditEvents: [],
    };
  }
}

function writeState(state: StoredCrmState): void {
  window.localStorage.setItem(BROWSER_CRM_STORAGE_KEY, JSON.stringify(state));
}

export function resetBrowserCrmState(): void {
  try {
    window.localStorage.removeItem(BROWSER_CRM_STORAGE_KEY);
  } catch {
    // ignore
  }
}

const LEGAL_SUFFIXES = new Set([
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'corp',
  'corporation',
  'co',
  'company',
  'plc',
  'gmbh',
]);

export function normalizeCompanyName(raw: string): string {
  const parts = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (parts.length > 1 && LEGAL_SUFFIXES.has(parts[parts.length - 1]!)) {
    parts.pop();
  }
  return parts.join(' ');
}

export function normalizePersonName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^(https?:\/\/|\/\/)/, '');
  s = s.split(/[/?#]/)[0] ?? '';
  const atIdx = s.lastIndexOf('@');
  if (atIdx !== -1) s = s.slice(atIdx + 1);
  if (s.startsWith('www.')) s = s.slice(4);
  s = s.replace(/^\.+|\.+$/g, '').trim();
  if (!s || !s.includes('.') || /\s/.test(s)) return null;
  return s;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s || !s.includes('@') || /\s/.test(s)) return null;
  return s;
}

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 6 ? digits : null;
}

function optTrimmed(raw: string | null | undefined, max: number): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  return s.slice(0, max);
}

function consentRank(c: CrmConsentStatus): number {
  if (c === 'opted_out') return 3;
  if (c === 'opted_in') return 2;
  return 1;
}

function validateCurrency(raw?: string | null): string {
  const code = (raw ?? '').trim().toUpperCase() || 'USD';
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new Error('Use a 3-letter currency code such as USD, EUR, or GBP.');
  }
  return code;
}

function validateCloseDate(raw?: string | null): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('Use YYYY-MM-DD for expected close date.');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1970 || y > 2100 || mo < 1 || mo > 12) {
    throw new Error('Enter a valid expected close date.');
  }
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const maxDay = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo] ?? 0;
  if (d < 1 || d > maxDay) {
    throw new Error('Enter a valid calendar day for expected close date.');
  }
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function hydrateCompany(state: StoredCrmState, co: StoredCompany): CrmCompany {
  const contactCount = state.contacts.filter((c) => !c.archived && c.companyId === co.id).length;
  const dealCount = state.deals.filter((d) => !d.archived && d.companyId === co.id).length;
  const acts = state.activities.filter((a) => a.companyId === co.id);
  const lastActivityAt = acts.length > 0 ? Math.max(...acts.map((a) => a.occurredAt)) : null;
  return {
    id: co.id,
    name: co.name,
    domain: co.domain,
    industry: co.industry,
    website: co.website,
    phone: co.phone,
    location: co.location,
    summary: co.summary,
    ownerMinionId: co.ownerMinionId,
    archived: co.archived,
    contactCount,
    dealCount,
    activityCount: acts.length,
    lastActivityAt,
    createdAt: co.createdAt,
    updatedAt: co.updatedAt,
  };
}

function hydrateContact(state: StoredCrmState, ct: StoredContact): CrmContact {
  const co = ct.companyId ? state.companies.find((x) => x.id === ct.companyId) ?? null : null;
  const dealCount = state.deals.filter((d) => !d.archived && d.primaryContactId === ct.id).length;
  const acts = state.activities.filter((a) => a.contactId === ct.id);
  const lastActivityAt = acts.length > 0 ? Math.max(...acts.map((a) => a.occurredAt)) : null;
  return {
    id: ct.id,
    companyId: ct.companyId,
    companyName: co?.name ?? null,
    companyDomain: co?.domain ?? null,
    fullName: ct.fullName,
    jobTitle: ct.jobTitle,
    email: ct.email,
    phone: ct.phone,
    preferredChannel: ct.preferredChannel,
    consentStatus: ct.consentStatus,
    notesSummary: ct.notesSummary,
    ownerMinionId: ct.ownerMinionId,
    archived: ct.archived,
    dealCount,
    activityCount: acts.length,
    lastActivityAt,
    createdAt: ct.createdAt,
    updatedAt: ct.updatedAt,
  };
}

function hydrateStage(state: StoredCrmState, s: StoredStage): CrmStage {
  const dealCount = state.deals.filter((d) => !d.archived && d.stageId === s.id).length;
  return {
    id: s.id,
    name: s.name,
    sortOrder: s.sortOrder,
    defaultProbability: s.defaultProbability,
    outcome: s.outcome,
    isDefault: s.isDefault,
    dealCount,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

function hydrateDeal(
  runtime: BrowserRuntime,
  state: StoredCrmState,
  d: StoredDeal,
): CrmDeal {
  const stage =
    state.stages.find((s) => s.id === d.stageId) ?? state.stages[0] ?? defaultStagesSeed(Date.now())[0]!;
  const co = d.companyId ? state.companies.find((x) => x.id === d.companyId) ?? null : null;
  const ct = d.primaryContactId
    ? state.contacts.find((x) => x.id === d.primaryContactId) ?? null
    : null;
  const db = runtime.readBrowserDb();
  const liveMinion = d.ownerMinionId
    ? db.minions.find((m) => m.id === d.ownerMinionId) ?? null
    : null;
  const liveRole = liveMinion
    ? db.roles.find((r) => r.id === liveMinion.roleId)?.name ?? liveMinion.roleId
    : null;
  const hasSnapshot = Boolean((d.ownerMinionNameSnapshot ?? '').trim());
  const ownerMinionId = liveMinion ? liveMinion.id : null;
  const ownerMinionArchived = !liveMinion && hasSnapshot;
  const acts = state.activities.filter((a) => a.dealId === d.id);
  const lastActivityAt = acts.length > 0 ? Math.max(...acts.map((a) => a.occurredAt)) : null;

  return {
    id: d.id,
    title: d.title,
    companyId: d.companyId,
    companyName: co?.name ?? null,
    primaryContactId: d.primaryContactId,
    primaryContactName: ct?.fullName ?? null,
    primaryContactEmail: ct?.email ?? null,
    stageId: stage.id,
    stageName: stage.name,
    stageOutcome: stage.outcome,
    stageDefaultProbability: stage.defaultProbability,
    stagePosition: d.stagePosition,
    amountMinor: d.amountMinor,
    currency: d.currency,
    manualProbability: d.manualProbability,
    effectiveProbability: d.manualProbability ?? stage.defaultProbability,
    expectedCloseDate: d.expectedCloseDate,
    closedAt: d.closedAt,
    closeReason: d.closeReason,
    ownerMinionId,
    ownerMinionName: liveMinion?.name ?? d.ownerMinionNameSnapshot ?? null,
    ownerMinionRoleName: liveRole ?? d.ownerMinionRoleSnapshot ?? null,
    ownerMinionCharacterId: liveMinion?.characterId ?? null,
    ownerMinionPaletteId: liveMinion?.paletteId ?? null,
    ownerMinionArchived,
    nextStep: d.nextStep,
    summary: d.summary,
    archived: d.archived,
    activityCount: acts.length,
    lastActivityAt,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

function hydrateActivity(state: StoredCrmState, a: CrmActivity): CrmActivity {
  const co = a.companyId ? state.companies.find((x) => x.id === a.companyId) ?? null : null;
  const ct = a.contactId ? state.contacts.find((x) => x.id === a.contactId) ?? null : null;
  const dl = a.dealId ? state.deals.find((x) => x.id === a.dealId) ?? null : null;
  return {
    ...a,
    dealId: a.dealId ?? null,
    dealTitleSnapshot: dl?.title ?? a.dealTitleSnapshot ?? null,
    companyNameSnapshot: co?.name ?? a.companyNameSnapshot ?? null,
    contactNameSnapshot: ct?.fullName ?? a.contactNameSnapshot ?? null,
  };
}

function resolveTarget(
  state: StoredCrmState,
  companyId?: string | null,
  contactId?: string | null,
  dealId?: string | null,
): { companyId: string | null; contactId: string | null; dealId: string | null } {
  const did = (dealId ?? '').trim() || null;
  let cid = (contactId ?? '').trim() || null;
  let coId = (companyId ?? '').trim() || null;
  if (!did && !cid && !coId) throw new Error('Choose a deal, contact, or company first.');
  if (did) {
    const foundDeal = state.deals.find((d) => d.id === did);
    if (!foundDeal) throw new Error('Selected deal does not exist.');
    if (!coId) coId = foundDeal.companyId;
    if (!cid) cid = foundDeal.primaryContactId;
  }
  if (cid) {
    const found = state.contacts.find((c) => c.id === cid);
    if (!found) throw new Error('Selected contact does not exist.');
    if (!coId) coId = found.companyId;
  }
  if (coId && !state.companies.some((c) => c.id === coId)) {
    throw new Error('Selected company does not exist.');
  }
  return { companyId: coId, contactId: cid, dealId: did };
}

export function browserListCrmCompanies(query: CrmListQuery = {}): CrmListPage<CrmCompany> {
  const state = readState();
  const limit = Math.max(1, Math.min(200, query.limit ?? 50));
  const offset = Math.max(0, query.offset ?? 0);
  const q = (query.search ?? '').trim().toLowerCase();

  let list = state.companies.filter((c) => (query.includeArchived ? true : !c.archived));
  if (q) {
    list = list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.domain ?? '').toLowerCase().includes(q) ||
        (c.industry ?? '').toLowerCase().includes(q) ||
        (c.location ?? '').toLowerCase().includes(q) ||
        c.summary.toLowerCase().includes(q),
    );
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  const total = list.length;
  const items = list.slice(offset, offset + limit).map((c) => hydrateCompany(state, c));
  return { items, total, hasMore: offset + items.length < total };
}

export function browserListCrmContacts(query: CrmListQuery = {}): CrmListPage<CrmContact> {
  const state = readState();
  const limit = Math.max(1, Math.min(200, query.limit ?? 50));
  const offset = Math.max(0, query.offset ?? 0);
  const q = (query.search ?? '').trim().toLowerCase();

  let list = state.contacts.filter((c) => (query.includeArchived ? true : !c.archived));
  if (query.companyId) list = list.filter((c) => c.companyId === query.companyId);
  if (query.consentStatus) list = list.filter((c) => c.consentStatus === query.consentStatus);
  if (q) {
    list = list.filter((c) => {
      const co = c.companyId ? state.companies.find((x) => x.id === c.companyId) : null;
      return (
        c.fullName.toLowerCase().includes(q) ||
        (c.email ?? '').toLowerCase().includes(q) ||
        (c.jobTitle ?? '').toLowerCase().includes(q) ||
        (c.phone ?? '').toLowerCase().includes(q) ||
        (co?.name ?? '').toLowerCase().includes(q) ||
        (co?.domain ?? '').toLowerCase().includes(q) ||
        c.notesSummary.toLowerCase().includes(q)
      );
    });
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt || a.fullName.localeCompare(b.fullName));
  const total = list.length;
  const items = list.slice(offset, offset + limit).map((c) => hydrateContact(state, c));
  return { items, total, hasMore: offset + items.length < total };
}

export function browserListCrmActivities(query: CrmActivityQuery = {}): CrmListPage<CrmActivity> {
  const state = readState();
  const limit = Math.max(1, Math.min(200, query.limit ?? 50));
  const offset = Math.max(0, query.offset ?? 0);
  let list = [...state.activities];
  if (query.dealId) list = list.filter((a) => a.dealId === query.dealId);
  else if (query.contactId) list = list.filter((a) => a.contactId === query.contactId);
  else if (query.companyId) list = list.filter((a) => a.companyId === query.companyId);
  if (query.kind) list = list.filter((a) => a.kind === query.kind);
  list.sort((a, b) => b.occurredAt - a.occurredAt || b.createdAt - a.createdAt);
  const total = list.length;
  const items = list.slice(offset, offset + limit).map((a) => hydrateActivity(state, a));
  return { items, total, hasMore: offset + items.length < total };
}

export function browserGetCrmCompanyDetail(companyId: string): CrmCompanyDetail {
  const state = readState();
  const co = state.companies.find((c) => c.id === companyId);
  if (!co) throw new Error('Company not found.');
  const contacts = state.contacts
    .filter((c) => !c.archived && c.companyId === companyId)
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((c) => hydrateContact(state, c));
  const deals = browserListCrmDeals(browserRuntime, { companyId, limit: 50, offset: 0 }).items;
  const acts = browserListCrmActivities({ companyId, limit: 100, offset: 0 });
  return {
    company: hydrateCompany(state, co),
    contacts,
    deals,
    activities: acts.items,
    totalActivities: acts.total,
  };
}

export function browserGetCrmContactDetail(contactId: string): CrmContactDetail {
  const state = readState();
  const ct = state.contacts.find((c) => c.id === contactId);
  if (!ct) throw new Error('Contact not found.');
  const co = ct.companyId ? state.companies.find((c) => c.id === ct.companyId) ?? null : null;
  const deals = browserListCrmDeals(browserRuntime, { contactId, limit: 50, offset: 0 }).items;
  const acts = browserListCrmActivities({ contactId, limit: 100, offset: 0 });
  return {
    contact: hydrateContact(state, ct),
    company: co ? hydrateCompany(state, co) : null,
    deals,
    activities: acts.items,
    totalActivities: acts.total,
  };
}

export function browserCheckCrmDuplicates(
  input: CheckCrmDuplicatesInput,
): CrmDuplicateCandidate[] {
  const state = readState();
  const out: CrmDuplicateCandidate[] = [];
  const seen = new Set<string>();

  if (input.entityKind === 'company') {
    const nd = normalizeDomain(input.domain);
    const nn = input.name ? normalizeCompanyName(input.name) : '';
    if (nd) {
      for (const co of state.companies) {
        if (co.archived || co.id === input.excludeId) continue;
        if (co.normalizedDomain === nd && !seen.has(co.id)) {
          seen.add(co.id);
          out.push({
            entityKind: 'company',
            id: co.id,
            displayName: co.name,
            subtitle: [co.domain, co.industry].filter(Boolean).join(' · '),
            matchReason: `Same website domain (${nd})`,
            exactConflict: true,
          });
        }
      }
    }
    if (nn) {
      for (const co of state.companies) {
        if (co.archived || co.id === input.excludeId) continue;
        if (co.normalizedName === nn && !seen.has(co.id)) {
          seen.add(co.id);
          out.push({
            entityKind: 'company',
            id: co.id,
            displayName: co.name,
            subtitle: [co.domain, co.industry].filter(Boolean).join(' · '),
            matchReason: 'Matching company name',
            exactConflict: false,
          });
        }
      }
    }
    return out;
  }

  const ne = normalizeEmail(input.email);
  const np = normalizePhone(input.phone);
  const nn = input.name ? normalizePersonName(input.name) : '';

  if (ne) {
    for (const ct of state.contacts) {
      if (ct.archived || ct.id === input.excludeId) continue;
      if (ct.normalizedEmail === ne && !seen.has(ct.id)) {
        seen.add(ct.id);
        const coName = ct.companyId
          ? state.companies.find((x) => x.id === ct.companyId)?.name
          : null;
        out.push({
          entityKind: 'contact',
          id: ct.id,
          displayName: ct.fullName,
          subtitle: [coName, ct.email].filter(Boolean).join(' · '),
          matchReason: `Same email address (${ne})`,
          exactConflict: true,
        });
      }
    }
  }
  if (np) {
    for (const ct of state.contacts) {
      if (ct.archived || ct.id === input.excludeId) continue;
      if (ct.normalizedPhone === np && !seen.has(ct.id)) {
        seen.add(ct.id);
        const coName = ct.companyId
          ? state.companies.find((x) => x.id === ct.companyId)?.name
          : null;
        out.push({
          entityKind: 'contact',
          id: ct.id,
          displayName: ct.fullName,
          subtitle: [coName, ct.phone].filter(Boolean).join(' · '),
          matchReason: 'Same phone number',
          exactConflict: false,
        });
      }
    }
  }
  if (nn) {
    for (const ct of state.contacts) {
      if (ct.archived || ct.id === input.excludeId) continue;
      if (ct.normalizedName === nn && !seen.has(ct.id)) {
        seen.add(ct.id);
        const coName = ct.companyId
          ? state.companies.find((x) => x.id === ct.companyId)?.name
          : null;
        const sameCo = Boolean(input.companyId && ct.companyId === input.companyId);
        out.push({
          entityKind: 'contact',
          id: ct.id,
          displayName: ct.fullName,
          subtitle: [coName, ct.email].filter(Boolean).join(' · '),
          matchReason: sameCo ? 'Same name at this company' : 'Matching full name',
          exactConflict: false,
        });
      }
    }
  }
  return out;
}

export function browserSaveCrmCompany(input: SaveCrmCompanyInput): CrmCompany {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new Error('Company name is required.');
  const state = readState();
  const now = Date.now();
  const website = optTrimmed(input.website, 240);
  const rawDom = optTrimmed(input.domain, 160) ?? website;
  const nd = normalizeDomain(rawDom);
  const displayDomain = nd ?? optTrimmed(input.domain, 160);

  if (!input.allowDuplicate && nd) {
    const dup = state.companies.find(
      (c) => !c.archived && c.normalizedDomain === nd && c.id !== input.id,
    );
    if (dup) {
      throw new Error(
        `DUPLICATE_COMPANY:${dup.id}:A company with domain ${nd} already exists (${dup.name}). Open or merge instead.`,
      );
    }
  }

  if (input.id) {
    const existing = state.companies.find((c) => c.id === input.id);
    if (!existing) throw new Error('Company not found.');
    existing.name = name;
    existing.normalizedName = normalizeCompanyName(name);
    existing.domain = displayDomain;
    existing.normalizedDomain = nd;
    existing.industry = optTrimmed(input.industry, 100);
    existing.website = website;
    existing.phone = optTrimmed(input.phone, 60);
    existing.location = optTrimmed(input.location, 140);
    existing.summary = (input.summary ?? '').trim().slice(0, 2000);
    existing.ownerMinionId = optTrimmed(input.ownerMinionId, 80);
    existing.updatedAt = now;
    writeState(state);
    return hydrateCompany(state, existing);
  }

  const created: StoredCompany = {
    id: createId('co'),
    name,
    normalizedName: normalizeCompanyName(name),
    domain: displayDomain,
    normalizedDomain: nd,
    industry: optTrimmed(input.industry, 100),
    website,
    phone: optTrimmed(input.phone, 60),
    location: optTrimmed(input.location, 140),
    summary: (input.summary ?? '').trim().slice(0, 2000),
    ownerMinionId: optTrimmed(input.ownerMinionId, 80),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  state.companies.push(created);
  writeState(state);
  return hydrateCompany(state, created);
}

export function browserSaveCrmContact(input: SaveCrmContactInput): CrmContact {
  const fullName = input.fullName.trim().slice(0, 120);
  if (!fullName) throw new Error('Contact name is required.');
  const state = readState();
  const now = Date.now();
  const companyId = optTrimmed(input.companyId, 80);
  if (companyId && !state.companies.some((c) => c.id === companyId)) {
    throw new Error('Selected company does not exist.');
  }
  const email = optTrimmed(input.email, 160);
  const ne = normalizeEmail(email);
  if (ne) {
    const dup = state.contacts.find(
      (c) => !c.archived && c.normalizedEmail === ne && c.id !== input.id,
    );
    if (dup) {
      throw new Error(
        `DUPLICATE_CONTACT:${dup.id}:A contact with email ${ne} already exists (${dup.fullName}). Open or merge instead.`,
      );
    }
  }
  const phone = optTrimmed(input.phone, 60);
  const np = normalizePhone(phone);

  if (input.id) {
    const existing = state.contacts.find((c) => c.id === input.id);
    if (!existing) throw new Error('Contact not found.');
    existing.companyId = companyId;
    existing.fullName = fullName;
    existing.normalizedName = normalizePersonName(fullName);
    existing.jobTitle = optTrimmed(input.jobTitle, 100);
    existing.email = email;
    existing.normalizedEmail = ne;
    existing.phone = phone;
    existing.normalizedPhone = np;
    existing.preferredChannel = input.preferredChannel ?? null;
    existing.consentStatus = input.consentStatus ?? existing.consentStatus;
    existing.notesSummary = (input.notesSummary ?? '').trim().slice(0, 2000);
    existing.ownerMinionId = optTrimmed(input.ownerMinionId, 80);
    existing.updatedAt = now;
    if (companyId) {
      for (const act of state.activities) {
        if (act.contactId === existing.id && !act.companyId) {
          act.companyId = companyId;
        }
      }
    }
    if (existing.consentStatus === 'opted_out') {
      stopActiveFollowupsForContactInState(
        state,
        existing.id,
        'Stopped automatically: contact opted out of outreach.',
        now,
      );
    }
    writeState(state);
    return hydrateContact(state, existing);
  }

  const created: StoredContact = {
    id: createId('ct'),
    companyId,
    fullName,
    normalizedName: normalizePersonName(fullName),
    jobTitle: optTrimmed(input.jobTitle, 100),
    email,
    normalizedEmail: ne,
    phone,
    normalizedPhone: np,
    preferredChannel: input.preferredChannel ?? null,
    consentStatus: input.consentStatus ?? 'unknown',
    notesSummary: (input.notesSummary ?? '').trim().slice(0, 2000),
    ownerMinionId: optTrimmed(input.ownerMinionId, 80),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  state.contacts.push(created);
  if (companyId) {
    const co = state.companies.find((c) => c.id === companyId);
    if (co) co.updatedAt = now;
  }
  writeState(state);
  return hydrateContact(state, created);
}

export function browserArchiveCrmCompany(companyId: string, archived: boolean): void {
  const state = readState();
  const co = state.companies.find((c) => c.id === companyId);
  if (!co) throw new Error('Company not found.');
  co.archived = archived;
  co.updatedAt = Date.now();
  writeState(state);
}

export function browserArchiveCrmContact(contactId: string, archived: boolean): void {
  const state = readState();
  const ct = state.contacts.find((c) => c.id === contactId);
  if (!ct) throw new Error('Contact not found.');
  ct.archived = archived;
  ct.updatedAt = Date.now();
  writeState(state);
}

export function browserMergeCrmContacts(sourceId: string, targetId: string): CrmContact {
  if (sourceId === targetId) throw new Error('Choose two different contacts to merge.');
  const state = readState();
  const source = state.contacts.find((c) => c.id === sourceId);
  const target = state.contacts.find((c) => c.id === targetId);
  if (!source || !target) throw new Error('Contact not found.');
  const now = Date.now();

  target.companyId = target.companyId ?? source.companyId;
  target.jobTitle = target.jobTitle ?? source.jobTitle;
  target.email = target.email ?? source.email;
  target.normalizedEmail = normalizeEmail(target.email);
  target.phone = target.phone ?? source.phone;
  target.normalizedPhone = normalizePhone(target.phone);
  target.preferredChannel = target.preferredChannel ?? source.preferredChannel;
  if (consentRank(source.consentStatus) > consentRank(target.consentStatus)) {
    target.consentStatus = source.consentStatus;
  }
  if (source.notesSummary.trim()) {
    if (!target.notesSummary.trim()) target.notesSummary = source.notesSummary;
    else if (target.notesSummary.trim() !== source.notesSummary.trim()) {
      target.notesSummary = `${target.notesSummary.trim()}\n\n[Merged from ${source.fullName}]\n${source.notesSummary.trim()}`;
    }
  }
  target.updatedAt = now;

  // Deduplicate overlapping external messages before moving
  const targetExtKeys = new Set(
    state.activities
      .filter((a) => a.contactId === targetId && a.externalMessageId)
      .map((a) => `${a.appId ?? ''}:${a.externalMessageId}`),
  );
  state.activities = state.activities.filter((a) => {
    if (a.contactId === sourceId && a.externalMessageId) {
      if (targetExtKeys.has(`${a.appId ?? ''}:${a.externalMessageId}`)) return false;
    }
    return true;
  });
  for (const act of state.activities) {
    if (act.contactId === sourceId) {
      act.contactId = targetId;
      act.companyId = target.companyId ?? act.companyId;
      act.updatedAt = now;
    }
  }
  for (const dl of state.deals) {
    if (dl.primaryContactId === sourceId) {
      dl.primaryContactId = targetId;
      dl.companyId = target.companyId ?? dl.companyId;
      dl.updatedAt = now;
    }
  }
  for (const f of state.followups) {
    if (f.contactId === sourceId) {
      f.contactId = targetId;
      f.companyId = target.companyId ?? f.companyId;
      f.updatedAt = now;
    }
  }
  for (const n of state.researchNotes) {
    if (n.contactId === sourceId) {
      n.contactId = targetId;
      n.companyId = target.companyId ?? n.companyId;
      n.updatedAt = now;
    }
  }
  if (target.consentStatus === 'opted_out') {
    stopActiveFollowupsForContactInState(
      state,
      targetId,
      'Stopped automatically: merged contact opted out of outreach.',
      now,
    );
  }
  state.contacts = state.contacts.filter((c) => c.id !== sourceId);
  writeState(state);
  return hydrateContact(state, target);
}

export function browserMergeCrmCompanies(sourceId: string, targetId: string): CrmCompany {
  if (sourceId === targetId) throw new Error('Choose two different companies to merge.');
  const state = readState();
  const source = state.companies.find((c) => c.id === sourceId);
  const target = state.companies.find((c) => c.id === targetId);
  if (!source || !target) throw new Error('Company not found.');
  const now = Date.now();

  target.domain = target.domain ?? source.domain;
  target.normalizedDomain = normalizeDomain(target.domain);
  target.industry = target.industry ?? source.industry;
  target.website = target.website ?? source.website;
  target.phone = target.phone ?? source.phone;
  target.location = target.location ?? source.location;
  if (source.summary.trim()) {
    if (!target.summary.trim()) target.summary = source.summary;
    else if (target.summary.trim() !== source.summary.trim()) {
      target.summary = `${target.summary.trim()}\n\n[Merged from ${source.name}]\n${source.summary.trim()}`;
    }
  }
  target.updatedAt = now;

  for (const ct of state.contacts) {
    if (ct.companyId === sourceId) {
      ct.companyId = targetId;
      ct.updatedAt = now;
    }
  }
  for (const act of state.activities) {
    if (act.companyId === sourceId) {
      act.companyId = targetId;
      act.updatedAt = now;
    }
  }
  for (const dl of state.deals) {
    if (dl.companyId === sourceId) {
      dl.companyId = targetId;
      dl.updatedAt = now;
    }
  }
  for (const f of state.followups) {
    if (f.companyId === sourceId) {
      f.companyId = targetId;
      f.updatedAt = now;
    }
  }
  for (const n of state.researchNotes) {
    if (n.companyId === sourceId) {
      n.companyId = targetId;
      n.updatedAt = now;
    }
  }
  state.companies = state.companies.filter((c) => c.id !== sourceId);
  writeState(state);
  return hydrateCompany(state, target);
}

export function browserAddCrmNote(input: AddCrmNoteInput): CrmActivity {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title && !body) throw new Error('Write a note title or summary first.');
  const state = readState();
  const { companyId, contactId, dealId } = resolveTarget(
    state,
    input.companyId,
    input.contactId,
    input.dealId,
  );
  const now = Date.now();
  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
    dealId,
    dealTitleSnapshot: null,
    kind: input.kind ?? 'note',
    direction: 'internal',
    title: (title || body).slice(0, 160),
    body: body.slice(0, 8000),
    authorKind: 'owner',
    authorName: 'Owner',
    minionId: null,
    appId: null,
    appSlug: null,
    appNameSnapshot: null,
    externalMessageId: null,
    externalThreadRef: null,
    senderRef: null,
    recipientRef: null,
    libraryItemId: null,
    libraryVersionNumber: null,
    libraryTitleSnapshot: null,
    threadId: null,
    channelId: null,
    messageId: null,
    conversationTitleSnapshot: null,
    permissionCheckedAt: null,
    occurredAt: input.occurredAt ?? now,
    createdAt: now,
    updatedAt: now,
  };
  state.activities.push(act);
  touchTargets(state, companyId, contactId, dealId, now);
  writeState(state);
  return hydrateActivity(state, act);
}

export function browserLinkCrmFile(input: LinkCrmFileInput): CrmActivity {
  const state = readState();
  const { companyId, contactId, dealId } = resolveTarget(
    state,
    input.companyId,
    input.contactId,
    input.dealId,
  );
  interface BrowserLibRef {
    id: string;
    title: string;
    filename: string;
    currentVersion?: number;
  }
  let libItem: BrowserLibRef | null = null;
  try {
    const raw = window.localStorage.getItem(LIBRARY_PREVIEW_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { items?: BrowserLibRef[] };
      libItem = (parsed.items ?? []).find((x) => x && x.id === input.libraryItemId) ?? null;
    }
  } catch {
    // ignore
  }
  if (!libItem) throw new Error('That Library file is no longer available.');
  const now = Date.now();
  const version = libItem.currentVersion ?? 1;
  const noteBody = (input.note ?? '').trim().slice(0, 1000);

  const existing = state.activities.find(
    (a) =>
      a.kind === 'file' &&
      a.libraryItemId === libItem.id &&
      a.contactId === contactId &&
      a.companyId === companyId &&
      (a.dealId ?? null) === dealId,
  );
  if (existing) {
    existing.libraryVersionNumber = version;
    existing.libraryTitleSnapshot = libItem.title;
    existing.title = `${libItem.title} (${libItem.filename})`;
    if (noteBody) existing.body = noteBody;
    existing.updatedAt = now;
    touchTargets(state, companyId, contactId, dealId, now);
    writeState(state);
    return hydrateActivity(state, existing);
  }

  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
    dealId,
    dealTitleSnapshot: null,
    kind: 'file',
    direction: 'internal',
    title: `${libItem.title} (${libItem.filename})`,
    body: noteBody,
    authorKind: 'owner',
    authorName: 'Owner',
    minionId: null,
    appId: null,
    appSlug: null,
    appNameSnapshot: null,
    externalMessageId: null,
    externalThreadRef: null,
    senderRef: null,
    recipientRef: null,
    libraryItemId: libItem.id,
    libraryVersionNumber: version,
    libraryTitleSnapshot: libItem.title,
    threadId: null,
    channelId: null,
    messageId: null,
    conversationTitleSnapshot: null,
    permissionCheckedAt: null,
    occurredAt: now,
    createdAt: now,
    updatedAt: now,
  };
  state.activities.push(act);
  touchTargets(state, companyId, contactId, dealId, now);
  writeState(state);
  return hydrateActivity(state, act);
}

export function browserListCrmLinkableConversations(
  runtime: BrowserRuntime,
): CrmLinkableConversations {
  const db = runtime.readBrowserDb();
  const minionById = new Map(db.minions.map((m) => [m.id, m.name]));
  const allThreads = Object.values(db.threadsByMinionId).flat();
  const threads = allThreads
    .filter((t) => minionById.has(t.minionId))
    .map((t) => ({
      threadId: t.id,
      minionId: t.minionId,
      minionName: minionById.get(t.minionId) ?? 'Bot',
      title: t.title,
      messageCount: (db.messagesByThreadId[t.id] ?? []).length,
      updatedAt: t.updatedAt,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 60);

  const channels = db.channels
    .map((c) => ({
      channelId: c.id,
      name: c.name,
      description: c.description,
      updatedAt: c.updatedAt,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 40);

  return { threads, channels };
}

export function browserLinkCrmConversation(
  runtime: BrowserRuntime,
  input: LinkCrmConversationInput,
): CrmActivity {
  const state = readState();
  const { companyId, contactId, dealId } = resolveTarget(
    state,
    input.companyId,
    input.contactId,
    input.dealId,
  );
  const db = runtime.readBrowserDb();
  let minionId: string | null = null;
  let title = '';
  let threadId: string | null = null;
  let channelId: string | null = null;

  if (input.threadId) {
    const allThreads = Object.values(db.threadsByMinionId).flat();
    const t = allThreads.find((x) => x.id === input.threadId);
    if (!t) throw new Error('That chat thread is no longer available.');
    const m = db.minions.find((x) => x.id === t.minionId);
    minionId = t.minionId;
    threadId = t.id;
    title = `${m?.name ?? 'Bot'} · ${t.title}`;
  } else if (input.channelId) {
    const c = db.channels.find((x) => x.id === input.channelId);
    if (!c) throw new Error('That channel is no longer available.');
    channelId = c.id;
    title = `#${c.name}`;
  } else {
    throw new Error('Choose a chat thread or channel to link.');
  }

  const now = Date.now();
  const noteBody = (input.note ?? '').trim().slice(0, 1000);
  const existing = state.activities.find(
    (a) =>
      a.kind === 'conversation' &&
      a.threadId === threadId &&
      a.channelId === channelId &&
      a.contactId === contactId &&
      a.companyId === companyId &&
      (a.dealId ?? null) === dealId,
  );
  if (existing) {
    existing.title = title;
    existing.conversationTitleSnapshot = title;
    if (noteBody) existing.body = noteBody;
    existing.updatedAt = now;
    touchTargets(state, companyId, contactId, dealId, now);
    writeState(state);
    return hydrateActivity(state, existing);
  }

  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
    dealId,
    dealTitleSnapshot: null,
    kind: 'conversation',
    direction: 'internal',
    title,
    body: noteBody,
    authorKind: 'owner',
    authorName: 'Owner',
    minionId,
    appId: null,
    appSlug: null,
    appNameSnapshot: null,
    externalMessageId: null,
    externalThreadRef: null,
    senderRef: null,
    recipientRef: null,
    libraryItemId: null,
    libraryVersionNumber: null,
    libraryTitleSnapshot: null,
    threadId,
    channelId,
    messageId: null,
    conversationTitleSnapshot: title,
    permissionCheckedAt: null,
    occurredAt: now,
    createdAt: now,
    updatedAt: now,
  };
  state.activities.push(act);
  touchTargets(state, companyId, contactId, dealId, now);
  writeState(state);
  return hydrateActivity(state, act);
}

export function browserListLinkablePermittedMessages(
  runtime: BrowserRuntime,
  contactId: string | null,
  companyId: string | null,
): LinkablePermittedMessage[] {
  const db = runtime.readBrowserDb();
  const state = readState();
  const contact = contactId ? state.contacts.find((c) => c.id === contactId) ?? null : null;
  const effCoId = companyId ?? contact?.companyId ?? null;
  const company = effCoId ? state.companies.find((c) => c.id === effCoId) ?? null : null;
  const contactEmail = contact?.normalizedEmail ?? null;
  const companyDomain = company?.normalizedDomain ?? null;

  const connectedApps = new Map(
    db.connectedApps.filter((a) => a.status === 'connected').map((a) => [a.id, a]),
  );
  const out: LinkablePermittedMessage[] = [];

  for (const ap of db.actionApprovals) {
    if (ap.status !== 'completed' || !ap.appId) continue;
    const app = connectedApps.get(ap.appId);
    if (!app) continue;
    if (ap.riskLevel !== 'send' && !['gmail', 'slack', 'hubspot'].includes(app.slug)) continue;

    let recipientRef: string | null = null;
    let subject: string | null = null;
    let bodyPreview: string | null = null;
    for (const f of ap.summaryFields) {
      const lbl = f.label.toLowerCase();
      if (['to', 'recipient', 'email', 'channel', 'customer'].includes(lbl)) recipientRef = f.value;
      else if (['subject', 'title'].includes(lbl)) subject = f.value;
      else if (['message', 'body', 'text', 'preview'].includes(lbl)) bodyPreview = f.value;
    }
    const hay = `${recipientRef ?? ''} ${subject ?? ''} ${bodyPreview ?? ''} ${ap.resultSummary ?? ''}`.toLowerCase();
    if (contactEmail && recipientRef && !hay.includes(contactEmail) && (!companyDomain || !hay.includes(companyDomain))) {
      continue;
    }

    const extId = `approval:${ap.id}`;
    const alreadyLinked = state.activities.some(
      (a) =>
        a.appId === app.id &&
        a.externalMessageId === extId &&
        (!contactId || a.contactId === contactId),
    );
    out.push({
      appId: app.id,
      appSlug: app.slug,
      appName: app.name,
      externalMessageId: extId,
      externalThreadRef: null,
      direction: 'outbound',
      subject: subject ?? ap.actionTitle,
      snippet: bodyPreview ?? ap.resultSummary ?? 'Approved message sent via connected app.',
      senderRef: 'Owner (approved)',
      recipientRef,
      occurredAt: ap.completedAt ?? ap.decidedAt ?? ap.createdAt,
      sourceKind: 'approval',
      alreadyLinked,
    });
  }

  return out.sort((a, b) => b.occurredAt - a.occurredAt);
}

export function browserLinkCrmPermittedMessage(
  runtime: BrowserRuntime,
  input: LinkCrmMessageInput,
): CrmActivity {
  const extId = input.externalMessageId.trim();
  if (!extId) throw new Error('Message reference is required.');
  const subject = input.subject.trim();
  if (!subject) throw new Error('Message subject is required.');

  const db = runtime.readBrowserDb();
  const app = db.connectedApps.find((a) => a.id === input.appId);
  if (!app) throw new Error('Connected app not found. Connect the app in Apps first.');
  if (app.status !== 'connected') {
    throw new Error(
      `Cannot link message because ${app.name} is currently ${app.status}. Reconnect it in Apps first.`,
    );
  }

  const state = readState();
  const { companyId, contactId, dealId } = resolveTarget(
    state,
    input.companyId,
    input.contactId,
    input.dealId,
  );

  const existing = state.activities.find(
    (a) =>
      a.appId === app.id &&
      a.externalMessageId === extId &&
      a.contactId === contactId &&
      (contactId !== null || a.companyId === companyId),
  );
  if (existing) {
    if (dealId && !existing.dealId) {
      existing.dealId = dealId;
      existing.updatedAt = Date.now();
      writeState(state);
    }
    return hydrateActivity(state, existing);
  }

  const now = Date.now();
  const direction = input.direction === 'outbound' ? 'outbound' : 'inbound';
  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
    dealId,
    dealTitleSnapshot: null,
    kind: 'message',
    direction,
    title: subject.slice(0, 200),
    body: input.snippet.trim().slice(0, 4000),
    authorKind: direction === 'outbound' ? 'owner' : 'external',
    authorName: (input.senderRef ?? (direction === 'outbound' ? 'Owner' : 'Contact')).trim().slice(0, 120),
    minionId: null,
    appId: app.id,
    appSlug: app.slug,
    appNameSnapshot: app.name,
    externalMessageId: extId,
    externalThreadRef: optTrimmed(input.externalThreadRef, 200),
    senderRef: optTrimmed(input.senderRef, 160),
    recipientRef: optTrimmed(input.recipientRef, 160),
    libraryItemId: null,
    libraryVersionNumber: null,
    libraryTitleSnapshot: null,
    threadId: null,
    channelId: null,
    messageId: null,
    conversationTitleSnapshot: null,
    permissionCheckedAt: now,
    occurredAt: input.occurredAt ?? now,
    createdAt: now,
    updatedAt: now,
  };
  state.activities.push(act);
  touchTargets(state, companyId, contactId, dealId, now);
  writeState(state);
  return hydrateActivity(state, act);
}

export function browserDeleteCrmActivity(activityId: string): void {
  const state = readState();
  const before = state.activities.length;
  state.activities = state.activities.filter((a) => a.id !== activityId);
  if (state.activities.length === before) throw new Error('History item not found.');
  writeState(state);
}

// ---- Pipeline Stages & Deals (B.13) ----

export function browserListCrmStages(): CrmStage[] {
  const state = readState();
  return [...state.stages]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
    .map((s) => hydrateStage(state, s));
}

export function browserSaveCrmStage(input: SaveCrmStageInput): CrmStage {
  const name = input.name.trim().slice(0, 48);
  if (!name) throw new Error('Stage name is required.');
  const norm = normalizePersonName(name);
  if (!['open', 'won', 'lost'].includes(input.outcome)) {
    throw new Error('Stage outcome must be open, won, or lost.');
  }
  const prob = Math.round(input.defaultProbability);
  if (!Number.isFinite(prob) || prob < 0 || prob > 100) {
    throw new Error('Default stage probability must be between 0 and 100.');
  }

  const state = readState();
  const dup = state.stages.find((s) => s.normalizedName === norm && s.id !== input.id);
  if (dup) throw new Error('A pipeline stage with that name already exists.');

  const now = Date.now();
  if (input.id) {
    const existing = state.stages.find((s) => s.id === input.id);
    if (!existing) throw new Error('Pipeline stage not found.');
    if (existing.outcome !== input.outcome) {
      const remainingSame = state.stages.filter(
        (s) => s.outcome === existing.outcome && s.id !== existing.id,
      ).length;
      if (remainingSame === 0) {
        throw new Error(`Keep at least one '${existing.outcome}' stage in the pipeline.`);
      }
    }
    existing.name = name;
    existing.normalizedName = norm;
    existing.defaultProbability = prob;
    existing.outcome = input.outcome;
    existing.updatedAt = now;
    writeState(state);
    return hydrateStage(state, existing);
  }

  const maxOrder = state.stages.reduce((m, s) => Math.max(m, s.sortOrder), 0);
  const created: StoredStage = {
    id: createId('stage'),
    name,
    normalizedName: norm,
    sortOrder: maxOrder + 10,
    defaultProbability: prob,
    outcome: input.outcome,
    isDefault: false,
    createdAt: now,
    updatedAt: now,
  };
  state.stages.push(created);
  writeState(state);
  return hydrateStage(state, created);
}

export function browserReorderCrmStages(stageIds: string[]): CrmStage[] {
  const state = readState();
  const now = Date.now();
  let order = 10;
  const seen = new Set<string>();
  for (const id of stageIds) {
    const clean = id.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const s = state.stages.find((x) => x.id === clean);
    if (s) {
      s.sortOrder = order;
      s.updatedAt = now;
      order += 10;
    }
  }
  writeState(state);
  return browserListCrmStages();
}

export function browserDeleteCrmStage(stageId: string, reassignStageId: string | null): void {
  const state = readState();
  const target = state.stages.find((s) => s.id === stageId);
  if (!target) throw new Error('Pipeline stage not found.');
  const remainingSame = state.stages.filter(
    (s) => s.outcome === target.outcome && s.id !== target.id,
  ).length;
  if (remainingSame === 0) {
    throw new Error(
      `Cannot delete '${target.name}' because at least one '${target.outcome}' stage is required.`,
    );
  }
  const affected = state.deals.filter((d) => d.stageId === stageId);
  if (affected.length > 0) {
    const destId = (reassignStageId ?? '').trim();
    if (!destId || destId === stageId) {
      throw new Error(
        `Choose a replacement stage for the ${affected.length} deal(s) currently in '${target.name}'.`,
      );
    }
    const dest = state.stages.find((s) => s.id === destId);
    if (!dest) throw new Error('Replacement stage not found.');
    const now = Date.now();
    for (const d of affected) {
      d.stageId = dest.id;
      d.closedAt = dest.outcome === 'open' ? null : d.closedAt ?? now;
      d.updatedAt = now;
    }
  }
  state.stages = state.stages.filter((s) => s.id !== stageId);
  writeState(state);
}

export function browserListCrmDeals(
  runtime: BrowserRuntime,
  query: CrmDealQuery = {},
): CrmListPage<CrmDeal> {
  const state = readState();
  const limit = Math.max(1, Math.min(300, query.limit ?? 100));
  const offset = Math.max(0, query.offset ?? 0);
  const q = (query.search ?? '').trim().toLowerCase();
  const stageOrder = new Map(state.stages.map((s) => [s.id, s.sortOrder]));

  let list = state.deals
    .filter((d) => (query.includeArchived ? true : !d.archived))
    .map((d) => hydrateDeal(runtime, state, d));

  if (query.stageId) list = list.filter((d) => d.stageId === query.stageId);
  if (query.outcome) list = list.filter((d) => d.stageOutcome === query.outcome);
  if (query.unassignedOnly) list = list.filter((d) => d.ownerMinionId === null);
  else if (query.ownerMinionId) list = list.filter((d) => d.ownerMinionId === query.ownerMinionId);
  if (query.companyId) list = list.filter((d) => d.companyId === query.companyId);
  if (query.contactId) list = list.filter((d) => d.primaryContactId === query.contactId);
  if (query.currency) {
    const cur = query.currency.trim().toUpperCase();
    list = list.filter((d) => d.currency.toUpperCase() === cur);
  }
  if (q) {
    list = list.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.companyName ?? '').toLowerCase().includes(q) ||
        (d.primaryContactName ?? '').toLowerCase().includes(q) ||
        (d.ownerMinionName ?? '').toLowerCase().includes(q) ||
        d.nextStep.toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q),
    );
  }

  const mul = query.sortDir === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    switch (query.sortBy) {
      case 'amount_minor':
        return (a.amountMinor - b.amountMinor) * mul || b.updatedAt - a.updatedAt;
      case 'expected_close_date': {
        if (!a.expectedCloseDate && !b.expectedCloseDate) return b.updatedAt - a.updatedAt;
        if (!a.expectedCloseDate) return 1;
        if (!b.expectedCloseDate) return -1;
        return a.expectedCloseDate.localeCompare(b.expectedCloseDate) * mul;
      }
      case 'title':
        return a.title.localeCompare(b.title) * mul;
      case 'updated_at':
        return (a.updatedAt - b.updatedAt) * mul;
      case 'stage': {
        const oa = stageOrder.get(a.stageId) ?? 0;
        const ob = stageOrder.get(b.stageId) ?? 0;
        return (oa - ob) * mul || a.stagePosition - b.stagePosition || b.updatedAt - a.updatedAt;
      }
      default: {
        const oa = stageOrder.get(a.stageId) ?? 0;
        const ob = stageOrder.get(b.stageId) ?? 0;
        return oa - ob || a.stagePosition - b.stagePosition || b.updatedAt - a.updatedAt;
      }
    }
  });

  const total = list.length;
  const items = list.slice(offset, offset + limit);
  return { items, total, hasMore: offset + items.length < total };
}

export function browserGetCrmDealDetail(runtime: BrowserRuntime, dealId: string): CrmDealDetail {
  const state = readState();
  const d = state.deals.find((x) => x.id === dealId);
  if (!d) throw new Error('Deal not found.');
  const deal = hydrateDeal(runtime, state, d);
  const st = state.stages.find((s) => s.id === deal.stageId) ?? state.stages[0]!;
  const co = deal.companyId ? state.companies.find((x) => x.id === deal.companyId) ?? null : null;
  const ct = deal.primaryContactId
    ? state.contacts.find((x) => x.id === deal.primaryContactId) ?? null
    : null;
  const acts = browserListCrmActivities({ dealId, limit: 100, offset: 0 });
  return {
    deal,
    stage: hydrateStage(state, st),
    company: co ? hydrateCompany(state, co) : null,
    primaryContact: ct ? hydrateContact(state, ct) : null,
    activities: acts.items,
    totalActivities: acts.total,
  };
}

function appendStageChangeActivity(
  state: StoredCrmState,
  deal: StoredDeal,
  fromName: string,
  toName: string,
  closeReason: string,
  now: number,
): void {
  state.activities.push({
    id: createId('act'),
    companyId: deal.companyId,
    companyNameSnapshot: null,
    contactId: deal.primaryContactId,
    contactNameSnapshot: null,
    dealId: deal.id,
    dealTitleSnapshot: deal.title,
    kind: 'stage_change',
    direction: 'internal',
    title: `Moved from ${fromName} to ${toName}`,
    body: closeReason.trim() ? `Reason: ${closeReason.trim()}` : '',
    authorKind: 'owner',
    authorName: 'Owner',
    minionId: null,
    appId: null,
    appSlug: null,
    appNameSnapshot: null,
    externalMessageId: null,
    externalThreadRef: null,
    senderRef: null,
    recipientRef: null,
    libraryItemId: null,
    libraryVersionNumber: null,
    libraryTitleSnapshot: null,
    threadId: null,
    channelId: null,
    messageId: null,
    conversationTitleSnapshot: null,
    permissionCheckedAt: null,
    occurredAt: now,
    createdAt: now,
    updatedAt: now,
  });
}

export function browserSaveCrmDeal(runtime: BrowserRuntime, input: SaveCrmDealInput): CrmDeal {
  const title = input.title.trim().slice(0, 160);
  if (!title) throw new Error('Deal title is required.');
  const amountMinor = Math.round(input.amountMinor ?? 0);
  if (!Number.isFinite(amountMinor) || amountMinor < 0) {
    throw new Error('Deal value cannot be negative.');
  }
  const currency = validateCurrency(input.currency);
  if (
    input.manualProbability !== undefined &&
    input.manualProbability !== null &&
    (input.manualProbability < 0 || input.manualProbability > 100)
  ) {
    throw new Error('Manual probability must be between 0 and 100.');
  }
  const expectedCloseDate = validateCloseDate(input.expectedCloseDate);
  const state = readState();
  const now = Date.now();

  let companyId = optTrimmed(input.companyId, 80);
  const primaryContactId = optTrimmed(input.primaryContactId, 80);
  if (primaryContactId) {
    const ct = state.contacts.find((c) => c.id === primaryContactId);
    if (!ct) throw new Error('Selected contact does not exist.');
    if (!companyId) companyId = ct.companyId;
  }
  if (companyId && !state.companies.some((c) => c.id === companyId)) {
    throw new Error('Selected company does not exist.');
  }

  const stage = input.stageId
    ? state.stages.find((s) => s.id === input.stageId)
    : [...state.stages]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .find((s) => s.outcome === 'open');
  if (!stage) throw new Error('Pipeline stage not found.');

  const ownerMinionId = optTrimmed(input.ownerMinionId, 80);
  let ownerNameSnap: string | null = null;
  let ownerRoleSnap: string | null = null;
  if (ownerMinionId) {
    const db = runtime.readBrowserDb();
    const m = db.minions.find((x) => x.id === ownerMinionId);
    if (!m) throw new Error('Selected bot is no longer on the team.');
    const r = db.roles.find((x) => x.id === m.roleId);
    ownerNameSnap = m.name;
    ownerRoleSnap = r?.name ?? m.roleId;
  }

  const closeReasonInput = (input.closeReason ?? '').trim().slice(0, 240);
  const nextStep = (input.nextStep ?? '').trim().slice(0, 240);
  const summary = (input.summary ?? '').trim().slice(0, 2000);

  if (input.id) {
    const existing = state.deals.find((d) => d.id === input.id);
    if (!existing) throw new Error('Deal not found.');
    const prevStage = state.stages.find((s) => s.id === existing.stageId);
    const stageChanged = existing.stageId !== stage.id;
    existing.title = title;
    existing.normalizedTitle = normalizePersonName(title);
    existing.companyId = companyId;
    existing.primaryContactId = primaryContactId;
    if (stageChanged) {
      const maxPos = state.deals
        .filter((d) => !d.archived && d.stageId === stage.id && d.id !== existing.id)
        .reduce((m, d) => Math.max(m, d.stagePosition), -10);
      existing.stageId = stage.id;
      existing.stagePosition = maxPos + 10;
    }
    existing.amountMinor = amountMinor;
    existing.currency = currency;
    if (input.clearManualProbability) {
      existing.manualProbability = null;
    } else if (input.manualProbability !== undefined && input.manualProbability !== null) {
      existing.manualProbability = Math.round(input.manualProbability);
    }
    existing.expectedCloseDate = expectedCloseDate;
    if (stage.outcome === 'open') {
      existing.closedAt = null;
      existing.closeReason = '';
    } else {
      existing.closedAt = existing.closedAt ?? now;
      if (closeReasonInput) existing.closeReason = closeReasonInput;
    }
    existing.ownerMinionId = ownerMinionId;
    existing.ownerMinionNameSnapshot = ownerNameSnap;
    existing.ownerMinionRoleSnapshot = ownerRoleSnap;
    existing.nextStep = nextStep;
    existing.summary = summary;
    existing.updatedAt = now;

    if (stageChanged && prevStage) {
      appendStageChangeActivity(
        state,
        existing,
        prevStage.name,
        stage.name,
        existing.closeReason,
        now,
      );
    }
    if (stage.outcome !== 'open') {
      stopActiveFollowupsForDealInState(
        state,
        existing.id,
        `Stopped automatically: deal closed as ${stage.name}.`,
        now,
      );
    }
    touchTargets(state, companyId, primaryContactId, existing.id, now);
    writeState(state);
    return hydrateDeal(runtime, state, existing);
  }

  const maxPos = state.deals
    .filter((d) => !d.archived && d.stageId === stage.id)
    .reduce((m, d) => Math.max(m, d.stagePosition), -10);
  const created: StoredDeal = {
    id: createId('deal'),
    title,
    normalizedTitle: normalizePersonName(title),
    companyId,
    primaryContactId,
    stageId: stage.id,
    stagePosition: maxPos + 10,
    amountMinor,
    currency,
    manualProbability: input.clearManualProbability
      ? null
      : input.manualProbability !== undefined && input.manualProbability !== null
        ? Math.round(input.manualProbability)
        : null,
    expectedCloseDate,
    closedAt: stage.outcome === 'open' ? null : now,
    closeReason: stage.outcome === 'open' ? '' : closeReasonInput,
    ownerMinionId,
    ownerMinionNameSnapshot: ownerNameSnap,
    ownerMinionRoleSnapshot: ownerRoleSnap,
    nextStep,
    summary,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  state.deals.push(created);
  touchTargets(state, companyId, primaryContactId, created.id, now);
  writeState(state);
  return hydrateDeal(runtime, state, created);
}

export function browserMoveCrmDealStage(
  runtime: BrowserRuntime,
  input: MoveCrmDealStageInput,
): CrmDeal {
  const state = readState();
  const deal = state.deals.find((d) => d.id === input.dealId.trim());
  if (!deal) throw new Error('Deal not found.');
  const dest = state.stages.find((s) => s.id === input.stageId.trim());
  if (!dest) throw new Error('Pipeline stage not found.');
  const prevStage = state.stages.find((s) => s.id === deal.stageId);
  const now = Date.now();

  const siblings = state.deals
    .filter((d) => !d.archived && d.stageId === dest.id && d.id !== deal.id)
    .sort((a, b) => a.stagePosition - b.stagePosition || b.updatedAt - a.updatedAt);

  const idx =
    input.targetPosition !== undefined && input.targetPosition !== null && input.targetPosition >= 0
      ? Math.min(input.targetPosition, siblings.length)
      : siblings.length;
  siblings.splice(idx, 0, deal);

  const stageChanged = deal.stageId !== dest.id;
  deal.stageId = dest.id;
  if (dest.outcome === 'open') {
    deal.closedAt = null;
    deal.closeReason = '';
  } else {
    deal.closedAt = deal.closedAt ?? now;
    const reason = (input.closeReason ?? '').trim().slice(0, 240);
    if (reason) deal.closeReason = reason;
  }
  deal.updatedAt = now;

  siblings.forEach((d, i) => {
    d.stagePosition = i * 10;
  });

  if (stageChanged && prevStage) {
    appendStageChangeActivity(state, deal, prevStage.name, dest.name, deal.closeReason, now);
  }
  if (dest.outcome !== 'open') {
    stopActiveFollowupsForDealInState(
      state,
      deal.id,
      `Stopped automatically: deal closed as ${dest.name}.`,
      now,
    );
  }
  touchTargets(state, deal.companyId, deal.primaryContactId, deal.id, now);
  writeState(state);
  return hydrateDeal(runtime, state, deal);
}

export function browserArchiveCrmDeal(dealId: string, archived: boolean): void {
  const state = readState();
  const d = state.deals.find((x) => x.id === dealId);
  if (!d) throw new Error('Deal not found.');
  const now = Date.now();
  d.archived = archived;
  d.updatedAt = now;
  if (archived) {
    stopActiveFollowupsForDealInState(
      state,
      d.id,
      'Stopped automatically: deal was archived.',
      now,
    );
  }
  writeState(state);
}

// ---- Automated Customer Follow-Ups & Local Test Inbox (B.14) ----

interface PreviewLibraryGrant {
  itemId: string;
  grantKind: 'role' | 'minion';
  targetId: string;
}

interface PreviewLibraryVersion {
  itemId: string;
  versionNumber: number;
  sha256?: string | null;
}

interface PreviewLibraryItem {
  id: string;
  title: string;
  filename: string;
  currentVersion?: number;
  sha256?: string | null;
  knowledgeScope?: 'private' | 'selected' | 'team';
  minionId?: string | null;
}

interface PreviewLibraryStore {
  items?: PreviewLibraryItem[];
  versions?: PreviewLibraryVersion[];
  grants?: PreviewLibraryGrant[];
}

function readPreviewLibrary(): PreviewLibraryStore {
  try {
    const raw = window.localStorage.getItem(LIBRARY_PREVIEW_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as PreviewLibraryStore;
  } catch {
    return {};
  }
}

function canMinionAccessPreviewLibraryItem(
  lib: PreviewLibraryStore,
  item: PreviewLibraryItem,
  minionId: string,
  roleId: string | null,
): boolean {
  const scope = item.knowledgeScope ?? 'private';
  if (scope === 'team') return true;
  if (item.minionId && item.minionId === minionId) return true;
  if (scope === 'selected') {
    const grants = (lib.grants ?? []).filter((g) => g.itemId === item.id);
    return grants.some(
      (g) =>
        (g.grantKind === 'minion' && g.targetId === minionId) ||
        (g.grantKind === 'role' && roleId !== null && g.targetId === roleId),
    );
  }
  return false;
}

function deterministicHashHex(text: string): string {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeBrowserFollowupDraftHash(
  channelKind: CrmFollowupChannelKind,
  appId: string | null,
  recipientName: string,
  recipientEmail: string,
  subject: string,
  body: string,
  attachments: StoredFollowupAttachment[],
): string {
  const sortedAtt = [...attachments]
    .map((a) => ({ id: a.libraryItemId, v: a.versionNumber, sha: a.sha256 }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return deterministicHashHex(
    JSON.stringify({
      channel: channelKind,
      appId: appId ?? '',
      recipientName: recipientName.trim(),
      recipientEmail: recipientEmail.trim().toLowerCase(),
      subject: subject.trim(),
      body: body.trim(),
      attachments: sortedAtt,
    }),
  );
}

function appendFollowupActivity(
  state: StoredCrmState,
  companyId: string | null,
  contactId: string | null,
  dealId: string | null,
  kind: 'followup_decision' | 'followup_delivery' | 'followup_stopped',
  title: string,
  body: string,
  direction: 'internal' | 'outbound',
  recipientEmail: string | null,
  appId: string | null,
  appName: string | null,
  deliveryRef: string | null,
  now: number,
): void {
  if (!companyId && !contactId && !dealId) return;
  state.activities.push({
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
    dealId,
    dealTitleSnapshot: null,
    kind,
    direction,
    title: title.slice(0, 200),
    body: body.slice(0, 4000),
    authorKind: 'owner',
    authorName: 'Owner',
    minionId: null,
    appId,
    appSlug: null,
    appNameSnapshot: appName,
    externalMessageId: deliveryRef,
    externalThreadRef: null,
    senderRef: direction === 'outbound' ? 'Owner (approved)' : null,
    recipientRef: recipientEmail,
    libraryItemId: null,
    libraryVersionNumber: null,
    libraryTitleSnapshot: null,
    threadId: null,
    channelId: null,
    messageId: null,
    conversationTitleSnapshot: null,
    permissionCheckedAt: now,
    occurredAt: now,
    createdAt: now,
    updatedAt: now,
  });
}

function stopSingleFollowupInState(
  state: StoredCrmState,
  followupId: string,
  reason: string,
  now: number,
): boolean {
  const f = state.followups.find((x) => x.id === followupId);
  if (!f || f.status === 'delivered' || f.status === 'stopped') return false;
  f.status = 'stopped';
  f.stoppedReason = reason.trim().slice(0, 400);
  f.stoppedAt = now;
  f.approvedRevision = null;
  f.approvedHash = null;
  f.approvedAt = null;
  f.updatedAt = now;

  state.followupDecisions.push({
    id: createId('fdec'),
    followupId: f.id,
    draftRevision: f.draftRevision,
    draftHash: f.draftHash,
    decision: 'stopped',
    note: f.stoppedReason,
    decidedBy: 'system',
    decidedAt: now,
  });
  appendFollowupActivity(
    state,
    f.companyId,
    f.contactId,
    f.dealId,
    'followup_stopped',
    `Follow-up stopped: ${f.subject || 'Untitled follow-up'}`,
    f.stoppedReason,
    'internal',
    f.recipientEmail,
    null,
    null,
    null,
    now,
  );
  return true;
}

function stopActiveFollowupsForContactInState(
  state: StoredCrmState,
  contactId: string,
  reason: string,
  now: number,
): number {
  let count = 0;
  for (const f of state.followups) {
    if (f.contactId === contactId && f.status !== 'delivered' && f.status !== 'stopped') {
      if (stopSingleFollowupInState(state, f.id, reason, now)) count += 1;
    }
  }
  return count;
}

function stopActiveFollowupsForDealInState(
  state: StoredCrmState,
  dealId: string,
  reason: string,
  now: number,
): number {
  let count = 0;
  for (const f of state.followups) {
    if (f.dealId === dealId && f.status !== 'delivered' && f.status !== 'stopped') {
      if (stopSingleFollowupInState(state, f.id, reason, now)) count += 1;
    }
  }
  return count;
}

function processDueFollowupsInState(state: StoredCrmState, nowMs: number): boolean {
  let changed = false;
  for (const f of state.followups) {
    if (f.status !== 'scheduled' || f.dueAt > nowMs) continue;
    const ct = f.contactId ? state.contacts.find((c) => c.id === f.contactId) ?? null : null;
    const dl = f.dealId ? state.deals.find((d) => d.id === f.dealId) ?? null : null;
    const st = dl ? state.stages.find((s) => s.id === dl.stageId) ?? null : null;
    if (ct?.consentStatus === 'opted_out') {
      if (
        stopSingleFollowupInState(
          state,
          f.id,
          'Stopped automatically: contact opted out of outreach.',
          nowMs,
        )
      ) {
        changed = true;
      }
      continue;
    }
    if (dl && (dl.archived || (st && st.outcome !== 'open'))) {
      const reason = dl.archived
        ? 'Stopped automatically: deal was archived.'
        : `Stopped automatically: deal closed as ${st?.name ?? 'closed'}.`;
      if (stopSingleFollowupInState(state, f.id, reason, nowMs)) {
        changed = true;
      }
      continue;
    }
    f.status = 'pending_approval';
    f.updatedAt = nowMs;
    changed = true;
  }
  return changed;
}

function hydrateFollowup(
  runtime: BrowserRuntime,
  state: StoredCrmState,
  f: StoredFollowup,
): CrmFollowup {
  const dl = f.dealId ? state.deals.find((d) => d.id === f.dealId) ?? null : null;
  const st = dl ? state.stages.find((s) => s.id === dl.stageId) ?? null : null;
  const co = f.companyId ? state.companies.find((c) => c.id === f.companyId) ?? null : null;
  const ct = f.contactId ? state.contacts.find((c) => c.id === f.contactId) ?? null : null;
  const db = runtime.readBrowserDb();
  const liveMinion = f.minionId ? db.minions.find((m) => m.id === f.minionId) ?? null : null;
  const liveRole = liveMinion
    ? db.roles.find((r) => r.id === liveMinion.roleId)?.name ?? liveMinion.roleId
    : null;
  const minionArchived = !liveMinion && Boolean((f.minionNameSnapshot ?? '').trim());
  const lib = readPreviewLibrary();
  const libById = new Map((lib.items ?? []).map((i) => [i.id, i]));

  const attachments: CrmFollowupAttachment[] = f.attachments.map((att) => {
    const live = libById.get(att.libraryItemId) ?? null;
    const currentVersion = live ? (live.currentVersion ?? 1) : null;
    const missingOnDisk = !live;
    const isStale = missingOnDisk || currentVersion !== att.versionNumber;
    return {
      ...att,
      currentVersion,
      isStale,
      missingOnDisk,
    };
  });
  const hasStaleAttachments = attachments.some((a) => a.isStale || a.missingOnDisk);
  const liveEmail = normalizeEmail(ct?.email);
  const draftEmail = normalizeEmail(f.recipientEmail);
  const recipientEmailDrifted = Boolean(liveEmail && draftEmail && liveEmail !== draftEmail);
  const app = f.appId ? db.connectedApps.find((a) => a.id === f.appId) ?? null : null;
  const appName =
    f.channelKind === 'test_inbox'
      ? 'Local Test Inbox'
      : app?.name ?? (f.appNameSnapshot || 'Connected app');
  const decisionCount = state.followupDecisions.filter((d) => d.followupId === f.id).length;
  const deliveryCount = state.followupDeliveries.filter(
    (d) => d.followupId === f.id && d.status === 'delivered',
  ).length;

  return {
    id: f.id,
    occurrenceKey: f.occurrenceKey,
    dealId: f.dealId,
    dealTitle: dl?.title ?? null,
    dealStageOutcome: st?.outcome ?? null,
    dealArchived: dl?.archived ?? false,
    companyId: f.companyId,
    companyName: co?.name ?? null,
    contactId: f.contactId,
    contactName: ct?.fullName ?? null,
    contactEmail: ct?.email ?? null,
    contactConsentStatus: ct?.consentStatus ?? null,
    minionId: liveMinion?.id ?? null,
    minionName: liveMinion?.name ?? f.minionNameSnapshot ?? null,
    minionRoleName: liveRole ?? f.minionRoleSnapshot ?? null,
    minionCharacterId: liveMinion?.characterId ?? null,
    minionPaletteId: liveMinion?.paletteId ?? null,
    minionArchived,
    dueAt: f.dueAt,
    status: f.status,
    channelKind: f.channelKind,
    appId: f.appId,
    appName,
    recipientName: f.recipientName,
    recipientEmail: f.recipientEmail,
    recipientEmailDrifted,
    subject: f.subject,
    body: f.body,
    attachments,
    hasStaleAttachments,
    draftRevision: f.draftRevision,
    draftHash: f.draftHash,
    approvedRevision: f.approvedRevision,
    approvedHash: f.approvedHash,
    approvedAt: f.approvedAt,
    stoppedReason: f.stoppedReason,
    stoppedAt: f.stoppedAt,
    deliveredAt: f.deliveredAt,
    lastError: f.lastError,
    decisionCount,
    deliveryCount,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  };
}

function buildFollowupDetail(
  runtime: BrowserRuntime,
  state: StoredCrmState,
  followupId: string,
): CrmFollowupDetail {
  const f = state.followups.find((x) => x.id === followupId);
  if (!f) throw new Error('Follow-up not found.');
  const decisions = state.followupDecisions
    .filter((d) => d.followupId === followupId)
    .sort((a, b) => b.decidedAt - a.decidedAt);
  const deliveries = state.followupDeliveries
    .filter((d) => d.followupId === followupId)
    .sort((a, b) => b.deliveredAt - a.deliveredAt);
  return {
    followup: hydrateFollowup(runtime, state, f),
    decisions,
    deliveries,
  };
}

export function browserListCrmFollowups(
  runtime: BrowserRuntime,
  query: CrmFollowupQuery = {},
): CrmListPage<CrmFollowup> {
  const state = readState();
  if (processDueFollowupsInState(state, Date.now())) {
    writeState(state);
  }
  const limit = Math.max(1, Math.min(200, query.limit ?? 80));
  const offset = Math.max(0, query.offset ?? 0);
  const includeTerminal = query.includeTerminal ?? true;

  let list = [...state.followups];
  if (query.dealId) list = list.filter((f) => f.dealId === query.dealId);
  if (query.contactId) list = list.filter((f) => f.contactId === query.contactId);
  if (query.companyId) list = list.filter((f) => f.companyId === query.companyId);
  if (query.status) list = list.filter((f) => f.status === query.status);
  else if (!includeTerminal) {
    list = list.filter((f) => f.status !== 'delivered' && f.status !== 'stopped');
  }

  const priority = (s: CrmFollowupStatus) => {
    if (s === 'pending_approval') return 0;
    if (s === 'approved') return 1;
    if (s === 'scheduled') return 2;
    if (s === 'rejected') return 3;
    if (s === 'failed') return 4;
    if (s === 'delivered') return 5;
    return 6;
  };
  list.sort((a, b) => priority(a.status) - priority(b.status) || a.dueAt - b.dueAt);

  const total = list.length;
  const items = list.slice(offset, offset + limit).map((f) => hydrateFollowup(runtime, state, f));
  return { items, total, hasMore: offset + items.length < total };
}

export function browserGetCrmFollowupDetail(
  runtime: BrowserRuntime,
  followupId: string,
): CrmFollowupDetail {
  const state = readState();
  if (processDueFollowupsInState(state, Date.now())) {
    writeState(state);
  }
  return buildFollowupDetail(runtime, state, followupId);
}

export function browserSaveCrmFollowup(
  runtime: BrowserRuntime,
  input: SaveCrmFollowupInput,
): CrmFollowupDetail {
  const subject = input.subject.trim().slice(0, 200);
  if (!subject) throw new Error('Follow-up subject is required.');
  const body = input.body.trim().slice(0, 8000);
  if (!body) throw new Error('Follow-up message body is required.');
  const recipientEmail = input.recipientEmail.trim().slice(0, 160);
  if (!recipientEmail || !recipientEmail.includes('@') || /\s/.test(recipientEmail)) {
    throw new Error('Enter a valid recipient email address.');
  }
  if (!Number.isFinite(input.dueAt) || input.dueAt <= 0) {
    throw new Error('Choose a valid reminder date and time.');
  }

  const channelKind: CrmFollowupChannelKind =
    input.channelKind === 'connected_app' ? 'connected_app' : 'test_inbox';
  const state = readState();
  const db = runtime.readBrowserDb();
  const now = Date.now();

  const dealId = optTrimmed(input.dealId, 80);
  let companyId = optTrimmed(input.companyId, 80);
  let contactId = optTrimmed(input.contactId, 80);
  if (dealId) {
    const dl = state.deals.find((d) => d.id === dealId);
    if (!dl) throw new Error('Selected deal no longer exists.');
    const st = state.stages.find((s) => s.id === dl.stageId);
    if (dl.archived || (st && st.outcome !== 'open')) {
      throw new Error(`Cannot schedule a follow-up on a closed deal (${st?.name ?? 'Archived'}).`);
    }
    if (!companyId) companyId = dl.companyId;
    if (!contactId) contactId = dl.primaryContactId;
  }
  if (contactId) {
    const ct = state.contacts.find((c) => c.id === contactId);
    if (!ct) throw new Error('Selected contact no longer exists.');
    if (ct.consentStatus === 'opted_out') {
      throw new Error(
        `Cannot schedule a follow-up for ${ct.fullName} because they have opted out of outreach.`,
      );
    }
    if (!companyId) companyId = ct.companyId;
  }
  if (companyId && !state.companies.some((c) => c.id === companyId)) {
    throw new Error('Selected company no longer exists.');
  }

  let appId: string | null = null;
  let appNameSnapshot = 'Local Test Inbox';
  if (channelKind === 'connected_app') {
    const requestedAppId = optTrimmed(input.appId, 80);
    if (!requestedAppId) throw new Error('Choose a connected app or use Local Test Inbox.');
    const app = db.connectedApps.find((a) => a.id === requestedAppId);
    if (!app) throw new Error('Connected app not found.');
    if (app.status !== 'connected') {
      throw new Error(`Cannot use ${app.name} because it is currently ${app.status}.`);
    }
    appId = app.id;
    appNameSnapshot = app.name;
  }

  const minionId = optTrimmed(input.minionId, 80);
  let minionNameSnapshot: string | null = null;
  let minionRoleSnapshot: string | null = null;
  let minionRoleId: string | null = null;
  if (minionId) {
    const m = db.minions.find((x) => x.id === minionId);
    if (!m) throw new Error('Selected bot is no longer on the team.');
    minionNameSnapshot = m.name;
    minionRoleId = m.roleId;
    minionRoleSnapshot = db.roles.find((r) => r.id === m.roleId)?.name ?? m.roleId;
  }

  // Resolve Library attachments at current version + check live B.10 ACL for assigned bot
  const lib = readPreviewLibrary();
  const libById = new Map((lib.items ?? []).map((i) => [i.id, i]));
  const attachments: StoredFollowupAttachment[] = [];
  const seenAtt = new Set<string>();
  for (const rawId of input.attachmentItemIds ?? []) {
    const id = rawId.trim();
    if (!id || seenAtt.has(id)) continue;
    seenAtt.add(id);
    const item = libById.get(id);
    if (!item) throw new Error('Attached Library file is no longer available.');
    if (minionId && !canMinionAccessPreviewLibraryItem(lib, item, minionId, minionRoleId)) {
      throw new Error(
        `Assigned bot cannot access "${item.title}". Update its Library sharing permissions first.`,
      );
    }
    const ver = item.currentVersion ?? 1;
    const verSha =
      (lib.versions ?? []).find((v) => v.itemId === item.id && v.versionNumber === ver)?.sha256 ??
      item.sha256 ??
      `${item.id}:v${ver}`;
    attachments.push({
      libraryItemId: item.id,
      titleSnapshot: item.title,
      filenameSnapshot: item.filename,
      versionNumber: ver,
      sha256: verSha,
    });
  }

  const recipientName = (input.recipientName ?? '').trim().slice(0, 120);
  const newHash = computeBrowserFollowupDraftHash(
    channelKind,
    appId,
    recipientName,
    recipientEmail,
    subject,
    body,
    attachments,
  );

  if (input.id) {
    const existing = state.followups.find((x) => x.id === input.id);
    if (!existing) throw new Error('Follow-up not found.');
    if (existing.status === 'delivered') {
      throw new Error('This follow-up was already delivered and cannot be edited.');
    }
    if (existing.status === 'stopped') {
      throw new Error('Stopped follow-ups cannot be edited. Schedule a new follow-up instead.');
    }
    const contentChanged = existing.draftHash !== newHash;
    const wasApproved = existing.approvedHash !== null || existing.status === 'approved';
    if (contentChanged) {
      existing.draftRevision += 1;
      existing.draftHash = newHash;
      if (wasApproved) {
        existing.approvedRevision = null;
        existing.approvedHash = null;
        existing.approvedAt = null;
        state.followupDecisions.push({
          id: createId('fdec'),
          followupId: existing.id,
          draftRevision: existing.draftRevision,
          draftHash: existing.draftHash,
          decision: 'invalidated',
          note: `Prior approval cleared because draft changed to revision v${existing.draftRevision}.`,
          decidedBy: 'owner',
          decidedAt: now,
        });
        appendFollowupActivity(
          state,
          companyId,
          contactId,
          dealId,
          'followup_decision',
          `Approval invalidated after draft edit: ${subject}`,
          `Draft revised to v${existing.draftRevision}; re-approval is required before sending.`,
          'internal',
          recipientEmail,
          null,
          null,
          null,
          now,
        );
      }
      if (existing.status === 'approved' || existing.status === 'rejected' || existing.status === 'failed') {
        existing.status =
          input.markReadyForReview || input.dueAt <= now ? 'pending_approval' : 'scheduled';
      }
    } else if (input.markReadyForReview && existing.status === 'scheduled') {
      existing.status = 'pending_approval';
    }

    existing.dealId = dealId;
    existing.companyId = companyId;
    existing.contactId = contactId;
    existing.minionId = minionId;
    existing.minionNameSnapshot = minionNameSnapshot;
    existing.minionRoleSnapshot = minionRoleSnapshot;
    existing.dueAt = input.dueAt;
    existing.channelKind = channelKind;
    existing.appId = appId;
    existing.appNameSnapshot = appNameSnapshot;
    existing.recipientName = recipientName;
    existing.recipientEmail = recipientEmail;
    existing.subject = subject;
    existing.body = body;
    existing.attachments = attachments;
    existing.lastError = null;
    existing.updatedAt = now;

    touchTargets(state, companyId, contactId, dealId, now);
    writeState(state);
    return buildFollowupDetail(runtime, state, existing.id);
  }

  const id = createId('fup');
  const created: StoredFollowup = {
    id,
    occurrenceKey: `followup:${id}`,
    dealId,
    companyId,
    contactId,
    minionId,
    minionNameSnapshot,
    minionRoleSnapshot,
    dueAt: input.dueAt,
    status: input.markReadyForReview || input.dueAt <= now ? 'pending_approval' : 'scheduled',
    channelKind,
    appId,
    appNameSnapshot,
    recipientName,
    recipientEmail,
    subject,
    body,
    attachments,
    draftRevision: 1,
    draftHash: newHash,
    approvedRevision: null,
    approvedHash: null,
    approvedAt: null,
    stoppedReason: '',
    stoppedAt: null,
    deliveredAt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
  state.followups.push(created);
  touchTargets(state, companyId, contactId, dealId, now);
  writeState(state);
  return buildFollowupDetail(runtime, state, created.id);
}

export function browserRescheduleCrmFollowup(
  runtime: BrowserRuntime,
  input: RescheduleCrmFollowupInput,
): CrmFollowupDetail {
  if (!Number.isFinite(input.dueAt) || input.dueAt <= 0) {
    throw new Error('Choose a valid new reminder date and time.');
  }
  const state = readState();
  const f = state.followups.find((x) => x.id === input.followupId.trim());
  if (!f) throw new Error('Follow-up not found.');
  if (f.status === 'delivered') throw new Error('Delivered follow-ups cannot be rescheduled.');
  if (f.status === 'stopped') throw new Error('Stopped follow-ups cannot be rescheduled.');

  const now = Date.now();
  const ct = f.contactId ? state.contacts.find((c) => c.id === f.contactId) ?? null : null;
  if (ct?.consentStatus === 'opted_out') {
    stopSingleFollowupInState(
      state,
      f.id,
      'Stopped automatically: contact opted out of outreach.',
      now,
    );
    writeState(state);
    throw new Error('This contact opted out of outreach. The follow-up has been stopped.');
  }
  const dl = f.dealId ? state.deals.find((d) => d.id === f.dealId) ?? null : null;
  const st = dl ? state.stages.find((s) => s.id === dl.stageId) ?? null : null;
  if (dl && (dl.archived || (st && st.outcome !== 'open'))) {
    stopSingleFollowupInState(
      state,
      f.id,
      dl.archived
        ? 'Stopped automatically: deal was archived.'
        : `Stopped automatically: deal closed as ${st?.name ?? 'closed'}.`,
      now,
    );
    writeState(state);
    throw new Error('This deal is closed. The follow-up has been stopped.');
  }

  f.dueAt = input.dueAt;
  if (f.status === 'scheduled' && input.dueAt <= now) {
    f.status = 'pending_approval';
  }
  f.updatedAt = now;
  writeState(state);
  return buildFollowupDetail(runtime, state, f.id);
}

export function browserDecideCrmFollowup(
  runtime: BrowserRuntime,
  input: DecideCrmFollowupInput,
): CrmFollowupDetail {
  const state = readState();
  const f = state.followups.find((x) => x.id === input.followupId.trim());
  if (!f) throw new Error('Follow-up not found.');
  if (f.status === 'delivered') {
    throw new Error('This follow-up was already delivered once and cannot be sent again.');
  }
  if (f.status === 'stopped') {
    throw new Error('This follow-up is stopped and can no longer be approved or sent.');
  }
  if (input.expectedDraftHash && input.expectedDraftHash !== f.draftHash) {
    throw new Error(
      'The draft changed while you were reviewing it. Refresh and review the latest version before deciding.',
    );
  }

  const now = Date.now();
  const note = (input.note ?? '').trim().slice(0, 1000);

  if (input.action === 'reject') {
    f.status = 'rejected';
    f.approvedRevision = null;
    f.approvedHash = null;
    f.approvedAt = null;
    f.updatedAt = now;
    state.followupDecisions.push({
      id: createId('fdec'),
      followupId: f.id,
      draftRevision: f.draftRevision,
      draftHash: f.draftHash,
      decision: 'rejected',
      note,
      decidedBy: 'owner',
      decidedAt: now,
    });
    appendFollowupActivity(
      state,
      f.companyId,
      f.contactId,
      f.dealId,
      'followup_decision',
      `Follow-up draft v${f.draftRevision} rejected: ${f.subject}`,
      note || 'Rejected during review; revise and approve before sending.',
      'internal',
      f.recipientEmail,
      null,
      null,
      null,
      now,
    );
    touchTargets(state, f.companyId, f.contactId, f.dealId, now);
    writeState(state);
    return buildFollowupDetail(runtime, state, f.id);
  }

  // Live pre-approval / pre-send recheck (consent, deal stage, recipient email, attachments, app)
  const ct = f.contactId ? state.contacts.find((c) => c.id === f.contactId) ?? null : null;
  if (ct?.consentStatus === 'opted_out') {
    stopSingleFollowupInState(
      state,
      f.id,
      'Stopped automatically: contact opted out of outreach.',
      now,
    );
    writeState(state);
    throw new Error(
      `Blocked send: ${ct.fullName} opted out of outreach. The follow-up has been stopped.`,
    );
  }
  const dl = f.dealId ? state.deals.find((d) => d.id === f.dealId) ?? null : null;
  const st = dl ? state.stages.find((s) => s.id === dl.stageId) ?? null : null;
  if (dl && (dl.archived || (st && st.outcome !== 'open'))) {
    stopSingleFollowupInState(
      state,
      f.id,
      dl.archived
        ? 'Stopped automatically: deal was archived.'
        : `Stopped automatically: deal closed as ${st?.name ?? 'closed'}.`,
      now,
    );
    writeState(state);
    throw new Error(
      `Blocked send: deal "${dl.title}" is closed (${st?.name ?? 'Archived'}). The follow-up has been stopped.`,
    );
  }
  const liveEmail = normalizeEmail(ct?.email);
  const draftEmail = normalizeEmail(f.recipientEmail);
  if (liveEmail && draftEmail && liveEmail !== draftEmail) {
    throw new Error(
      `Recipient email changed to ${ct?.email}. Update the draft recipient and review again before sending.`,
    );
  }

  const db = runtime.readBrowserDb();
  const lib = readPreviewLibrary();
  const libById = new Map((lib.items ?? []).map((i) => [i.id, i]));
  const liveMinion = f.minionId ? db.minions.find((m) => m.id === f.minionId) ?? null : null;
  for (const att of f.attachments) {
    const liveItem = libById.get(att.libraryItemId);
    if (!liveItem) {
      throw new Error(
        `Attachment "${att.titleSnapshot}" is no longer available in Library. Update the draft before sending.`,
      );
    }
    const curVer = liveItem.currentVersion ?? 1;
    if (curVer !== att.versionNumber) {
      throw new Error(
        `Attachment "${att.titleSnapshot}" was updated to v${curVer} (draft pins v${att.versionNumber}). Refresh the draft and review again before sending.`,
      );
    }
    if (
      liveMinion &&
      !canMinionAccessPreviewLibraryItem(lib, liveItem, liveMinion.id, liveMinion.roleId)
    ) {
      throw new Error(
        `Blocked send: ${liveMinion.name} no longer has Library access to "${liveItem.title}".`,
      );
    }
  }

  let appName = 'Local Test Inbox';
  let appSlug = 'test_inbox';
  if (f.channelKind === 'connected_app') {
    const app = f.appId ? db.connectedApps.find((a) => a.id === f.appId) ?? null : null;
    if (!app || app.status !== 'connected') {
      throw new Error('Connected app is not connected. Reconnect it in Apps or switch to Local Test Inbox.');
    }
    appName = app.name;
    appSlug = app.slug;
  }

  // Record approval decision separately from delivery
  f.approvedRevision = f.draftRevision;
  f.approvedHash = f.draftHash;
  f.approvedAt = now;
  f.status = 'approved';
  f.updatedAt = now;
  state.followupDecisions.push({
    id: createId('fdec'),
    followupId: f.id,
    draftRevision: f.draftRevision,
    draftHash: f.draftHash,
    decision: 'approved',
    note,
    decidedBy: 'owner',
    decidedAt: now,
  });
  appendFollowupActivity(
    state,
    f.companyId,
    f.contactId,
    f.dealId,
    'followup_decision',
    `Follow-up draft v${f.draftRevision} approved: ${f.subject}`,
    note || `Approved revision v${f.draftRevision} for ${f.recipientEmail}.`,
    'internal',
    f.recipientEmail,
    f.appId,
    appName,
    null,
    now,
  );

  if (input.action === 'approve_and_send') {
    if (state.followupDeliveries.some((d) => d.followupId === f.id && d.status === 'delivered')) {
      throw new Error('This follow-up was already delivered once and cannot be sent again.');
    }
    const delId = createId('fdel');
    const deliveryRef =
      f.channelKind === 'test_inbox' ? `test-inbox:${delId}` : `app:${appSlug}:${delId}`;
    const delivery: CrmFollowupDelivery = {
      id: delId,
      followupId: f.id,
      draftRevision: f.draftRevision,
      draftHash: f.draftHash,
      channelKind: f.channelKind,
      appId: f.appId,
      appNameSnapshot: appName,
      recipientName: f.recipientName,
      recipientEmail: f.recipientEmail,
      subject: f.subject,
      body: f.body,
      attachments: f.attachments,
      consentSnapshot: ct?.consentStatus ?? 'unknown',
      status: 'delivered',
      deliveryRef,
      errorMessage: null,
      deliveredAt: now,
    };
    state.followupDeliveries.push(delivery);
    f.status = 'delivered';
    f.deliveredAt = now;
    f.updatedAt = now;

    const attSummary =
      f.attachments.length > 0
        ? `\n\nAttachments: ${f.attachments.map((a) => `${a.titleSnapshot} (v${a.versionNumber})`).join(', ')}`
        : '';
    appendFollowupActivity(
      state,
      f.companyId,
      f.contactId,
      f.dealId,
      'followup_delivery',
      `Delivered (${appName}): ${f.subject}`,
      `To ${f.recipientEmail} · draft v${f.draftRevision}\n\n${f.body}${attSummary}`,
      'outbound',
      f.recipientEmail,
      f.appId,
      appName,
      deliveryRef,
      now,
    );
  }

  touchTargets(state, f.companyId, f.contactId, f.dealId, now);
  writeState(state);
  return buildFollowupDetail(runtime, state, f.id);
}

export function browserStopCrmFollowup(
  runtime: BrowserRuntime,
  followupId: string,
  reason: string | null,
): CrmFollowupDetail {
  const state = readState();
  const f = state.followups.find((x) => x.id === followupId.trim());
  if (!f) throw new Error('Follow-up not found.');
  if (f.status === 'delivered') throw new Error('Delivered follow-ups cannot be stopped.');
  const now = Date.now();
  const cleanReason = (reason ?? '').trim() || 'Stopped by owner.';
  stopSingleFollowupInState(state, f.id, cleanReason, now);
  touchTargets(state, f.companyId, f.contactId, f.dealId, now);
  writeState(state);
  return buildFollowupDetail(runtime, state, f.id);
}

export function browserListCrmTestInbox(limit = 50): CrmFollowupDelivery[] {
  const state = readState();
  return state.followupDeliveries
    .filter((d) => d.channelKind === 'test_inbox')
    .sort((a, b) => b.deliveredAt - a.deliveredAt)
    .slice(0, Math.max(1, Math.min(200, limit)));
}

// ---- AI Research, Explainable Lead Scoring, Forecasts & Sales Reports (B.15) ----

const MONTH_SHORTS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function browserWeightedMinor(amountMinor: number, probPercent: number): number {
  const p = Math.max(0, Math.min(100, Math.round(probPercent)));
  if (amountMinor <= 0 || p === 0) return 0;
  return Math.floor((amountMinor * p + 50) / 100);
}

function browserScoreBand(score: number): 'high' | 'medium' | 'low' {
  if (score >= 70) return 'high';
  if (score >= 40) return 'medium';
  return 'low';
}

function todayIsoBrowser(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function periodFromIsoBrowser(
  iso: string | null | undefined,
  granularity: CrmSalesReportGranularity,
): { key: string; label: string } {
  const raw = (iso ?? '').trim();
  if (raw.length < 7) return { key: 'unscheduled', label: 'Unscheduled (no close date)' };
  const parts = raw.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return { key: 'unscheduled', label: 'Unscheduled (no close date)' };
  }
  if (granularity === 'quarter') {
    const q = Math.floor((month - 1) / 3) + 1;
    return { key: `${String(year).padStart(4, '0')}-Q${q}`, label: `Q${q} ${year}` };
  }
  return {
    key: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`,
    label: `${MONTH_SHORTS[month - 1] ?? 'Month'} ${year}`,
  };
}

function periodFromTimestampBrowser(
  ts: number,
  granularity: CrmSalesReportGranularity,
): { key: string; label: string } {
  const d = new Date(ts);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return periodFromIsoBrowser(iso, granularity);
}

function recordBrowserScoreAudit(
  state: StoredCrmState,
  dealId: string,
  eventKind: CrmScoreAuditEvent['eventKind'],
  previousScore: number | null,
  newScore: number | null,
  suggestedScore: number | null,
  note: string,
  actorName: string,
  now: number,
): void {
  state.scoreAuditEvents.push({
    id: createId('saud'),
    dealId,
    eventKind,
    previousScore,
    newScore,
    suggestedScore,
    note: note.slice(0, 600),
    actorName: actorName.slice(0, 120),
    createdAt: now,
  });
}

function computeAndStoreBrowserLeadScore(
  runtime: BrowserRuntime,
  state: StoredCrmState,
  dealId: string,
  now: number,
): CrmLeadScore {
  const storedDeal = state.deals.find((d) => d.id === dealId);
  if (!storedDeal) throw new Error('Deal not found.');
  const deal = hydrateDeal(runtime, state, storedDeal);
  const existing = state.leadScores[dealId];

  // 1. Buyer & consent readiness (0..20)
  const ct = deal.primaryContactId
    ? state.contacts.find((c) => c.id === deal.primaryContactId) ?? null
    : null;
  let buyerPts = 0;
  let buyerEv = 'No primary contact linked to this deal yet.';
  if (ct) {
    if (ct.consentStatus === 'opted_out') {
      buyerPts = 0;
      buyerEv = `${ct.fullName} opted out of outreach — hold outreach and confirm account status.`;
    } else {
      buyerPts = 8;
      const bits = [`Primary contact ${ct.fullName} linked`];
      if (ct.email && ct.email.trim()) {
        buyerPts += 5;
        bits.push('email verified');
      } else {
        bits.push('missing email');
      }
      if (ct.consentStatus === 'opted_in') {
        buyerPts += 7;
        bits.push('opted in');
      } else {
        buyerPts += 3;
        bits.push('consent unknown');
      }
      buyerEv = bits.join(' · ');
    }
  }

  // 2. Verified research & signals (0..25)
  const notes = state.researchNotes.filter((n) => n.dealId === dealId);
  let rawRes = 0;
  let posCount = 0;
  let verCount = 0;
  let riskCount = 0;
  for (const n of notes) {
    if (n.category === 'risk') {
      riskCount += 1;
      rawRes -= n.confidence === 'high' ? 10 : n.confidence === 'medium' ? 6 : 3;
    } else {
      posCount += 1;
      if (n.verifiedByOwner) verCount += 1;
      if (n.confidence === 'high') rawRes += n.verifiedByOwner ? 10 : 8;
      else if (n.confidence === 'medium') rawRes += n.verifiedByOwner ? 7 : 5;
      else rawRes += n.verifiedByOwner ? 4 : 3;
    }
  }
  const researchPts = Math.max(0, Math.min(25, rawRes));
  let researchEv =
    'No research inputs recorded yet. Refresh from CRM & Library or add a cited fact.';
  if (notes.length > 0) {
    const parts = [
      `${posCount} positive signal${posCount === 1 ? '' : 's'} (${verCount} owner-verified)`,
    ];
    if (riskCount > 0) {
      parts.push(`${riskCount} active risk${riskCount === 1 ? '' : 's'} reducing score`);
    }
    researchEv = parts.join(' · ');
  }

  // 3. Communication & evidence depth (0..20)
  const relActs = state.activities.filter(
    (a) => a.dealId === dealId || (deal.primaryContactId !== null && a.contactId === deal.primaryContactId),
  );
  const nonStage = relActs.filter((a) => a.kind !== 'stage_change').length;
  const files = relActs.filter((a) => a.kind === 'file').length;
  const msgsOrChats = relActs.filter(
    (a) => a.kind === 'message' || a.kind === 'conversation' || a.kind === 'followup_delivery',
  ).length;
  let engPts = Math.min(12, nonStage * 4);
  if (files > 0) engPts += 4;
  if (msgsOrChats > 0) engPts += 4;
  engPts = Math.max(0, Math.min(20, engPts));
  const engEv =
    nonStage === 0
      ? 'No linked notes, files, messages, or conversations yet.'
      : `${nonStage} history item${nonStage === 1 ? '' : 's'} (${files} Library file${files === 1 ? '' : 's'}, ${msgsOrChats} message/chat link${msgsOrChats === 1 ? '' : 's'})`;

  // 4. Follow-up momentum (0..15)
  const fups = state.followups.filter((f) => f.dealId === dealId);
  const delFups = fups.filter((f) => f.status === 'delivered').length;
  const actFups = fups.filter((f) =>
    ['scheduled', 'pending_approval', 'approved'].includes(f.status),
  ).length;
  let fupPts = 0;
  let fupEv = 'No customer follow-up scheduled yet.';
  if (delFups > 0) {
    fupPts = 15;
    fupEv = `${delFups} confirmed follow-up delivery on record`;
  } else if (actFups > 0) {
    fupPts = 11;
    fupEv = `${actFups} active follow-up scheduled or awaiting review`;
  } else if (fups.length > 0) {
    fupPts = 4;
    fupEv = 'Prior follow-up was rejected or stopped; review next outreach step.';
  }

  // 5. Execution & close readiness (0..20)
  const today = todayIsoBrowser();
  let execPts = 0;
  const execBits: string[] = [];
  if (deal.amountMinor > 0) {
    execPts += 5;
    execBits.push(`value set (${deal.currency})`);
  } else {
    execBits.push('value $0');
  }
  if (deal.ownerMinionId && !deal.ownerMinionArchived) {
    execPts += 5;
    execBits.push(`assigned to ${deal.ownerMinionName ?? 'bot'}`);
  } else {
    execBits.push('no active bot owner');
  }
  if (deal.nextStep.trim()) {
    execPts += 4;
    execBits.push('next step defined');
  }
  if (deal.expectedCloseDate) {
    if (deal.stageOutcome !== 'open' || deal.expectedCloseDate >= today) {
      execPts += 6;
      execBits.push(`close target ${deal.expectedCloseDate}`);
    } else {
      execPts += 1;
      execBits.push(`close target ${deal.expectedCloseDate} overdue`);
    }
  } else {
    execBits.push('no close date set');
  }
  execPts = Math.max(0, Math.min(20, execPts));

  const suggestedScore = Math.max(
    0,
    Math.min(100, buyerPts + researchPts + engPts + fupPts + execPts),
  );
  const scoreBand = browserScoreBand(suggestedScore);
  const factors: CrmLeadScoreFactor[] = [
    {
      key: 'buyer_consent',
      label: 'Buyer & consent readiness',
      points: buyerPts,
      maxPoints: 20,
      evidenceSummary: buyerEv,
      sourceKind: 'crm_contact',
      sourceRef: deal.primaryContactId,
    },
    {
      key: 'research_signals',
      label: 'Verified research & signals',
      points: researchPts,
      maxPoints: 25,
      evidenceSummary: researchEv,
      sourceKind: 'crm_research',
      sourceRef: deal.id,
    },
    {
      key: 'engagement_depth',
      label: 'Communication & evidence depth',
      points: engPts,
      maxPoints: 20,
      evidenceSummary: engEv,
      sourceKind: 'crm_activity',
      sourceRef: deal.id,
    },
    {
      key: 'followup_momentum',
      label: 'Follow-up momentum',
      points: fupPts,
      maxPoints: 15,
      evidenceSummary: fupEv,
      sourceKind: 'crm_followup',
      sourceRef: deal.id,
    },
    {
      key: 'execution_readiness',
      label: 'Execution & close readiness',
      points: execPts,
      maxPoints: 20,
      evidenceSummary: execBits.join(' · '),
      sourceKind: 'crm_deal',
      sourceRef: deal.id,
    },
  ];

  const ownerOverrideScore = existing?.ownerOverrideScore ?? null;
  const ownerOverrideReason = existing?.ownerOverrideReason ?? '';
  const ownerOverrideAt = existing?.ownerOverrideAt ?? null;
  state.leadScores[dealId] = {
    dealId,
    suggestedScore,
    scoreBand,
    factors,
    ownerOverrideScore,
    ownerOverrideReason,
    ownerOverrideAt,
    computedAt: now,
    updatedAt: now,
  };
  if (!existing) {
    recordBrowserScoreAudit(
      state,
      dealId,
      'score_computed',
      null,
      suggestedScore,
      suggestedScore,
      'Initial explainable lead score computed from current CRM evidence.',
      'System',
      now,
    );
  }
  return {
    dealId,
    suggestedScore,
    scoreBand,
    effectiveScore: ownerOverrideScore ?? suggestedScore,
    isOverridden: ownerOverrideScore !== null,
    factors,
    ownerOverrideScore,
    ownerOverrideReason,
    ownerOverrideAt,
    computedAt: now,
    updatedAt: now,
  };
}

function buildBrowserDealIntelligence(
  runtime: BrowserRuntime,
  state: StoredCrmState,
  dealId: string,
  now: number,
): CrmDealIntelligence {
  const leadScore = computeAndStoreBrowserLeadScore(runtime, state, dealId, now);
  const researchNotes = state.researchNotes
    .filter((n) => n.dealId === dealId)
    .sort((a, b) => Number(b.verifiedByOwner) - Number(a.verifiedByOwner) || b.updatedAt - a.updatedAt);
  const auditEvents = state.scoreAuditEvents
    .filter((e) => e.dealId === dealId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 40);
  return { dealId, researchNotes, leadScore, auditEvents };
}

export function browserGetCrmDealIntelligence(
  runtime: BrowserRuntime,
  dealId: string,
): CrmDealIntelligence {
  const state = readState();
  const intel = buildBrowserDealIntelligence(runtime, state, dealId, Date.now());
  writeState(state);
  return intel;
}

export function browserRefreshCrmDealResearch(
  runtime: BrowserRuntime,
  dealId: string,
): CrmDealIntelligence {
  const state = readState();
  const storedDeal = state.deals.find((d) => d.id === dealId);
  if (!storedDeal) throw new Error('Deal not found.');
  const deal = hydrateDeal(runtime, state, storedDeal);
  const now = Date.now();
  const prevSugg = state.leadScores[dealId]?.suggestedScore ?? null;
  let added = 0;

  const upsertIfNew = (
    category: CrmResearchCategory,
    factTitle: string,
    factSummary: string,
    confidence: CrmResearchConfidence,
    sourceKind: CrmResearchSourceKind,
    sourceLabel: string,
    sourceRef: string,
    sourceVersionNumber: number | null,
  ) => {
    const exists = state.researchNotes.some(
      (n) => n.dealId === dealId && n.sourceKind === sourceKind && n.sourceRef === sourceRef,
    );
    if (exists) return;
    state.researchNotes.push({
      id: createId('res'),
      dealId,
      companyId: deal.companyId,
      contactId: deal.primaryContactId,
      category,
      factTitle: factTitle.slice(0, 160),
      factSummary: factSummary.slice(0, 1200),
      confidence,
      sourceKind,
      sourceLabel: sourceLabel.slice(0, 180),
      sourceRef,
      sourceVersionNumber,
      authorKind: 'bot',
      authorName: deal.ownerMinionName ?? 'CRM Research',
      minionId: deal.ownerMinionId,
      verifiedByOwner: false,
      createdAt: now,
      updatedAt: now,
    });
    added += 1;
  };

  if (deal.companyId) {
    const co = state.companies.find((c) => c.id === deal.companyId);
    if (co) {
      const detail =
        [co.industry, co.location, co.domain, co.summary.trim()].filter(Boolean).join(' · ') ||
        `${co.name} is linked as the customer account.`;
      upsertIfNew(
        'company_profile',
        `Account profile: ${co.name}`,
        detail,
        'high',
        'crm_activity',
        `CRM Company · ${co.name}`,
        `company:${co.id}`,
        null,
      );
    }
  }

  if (deal.primaryContactId) {
    const ct = state.contacts.find((c) => c.id === deal.primaryContactId);
    if (ct) {
      const isOptOut = ct.consentStatus === 'opted_out';
      upsertIfNew(
        isOptOut ? 'risk' : 'stakeholder',
        isOptOut
          ? `Outreach opt-out risk: ${ct.fullName}`
          : `Primary buyer: ${ct.fullName}${ct.jobTitle ? ` (${ct.jobTitle})` : ''}`,
        `Contact ${ct.email ?? 'no email on file'} · consent: ${ct.consentStatus === 'opted_in' ? 'opted in' : isOptOut ? 'opted out' : 'unknown'}`,
        'high',
        'crm_activity',
        `CRM Contact · ${ct.fullName}`,
        `contact:${ct.id}`,
        null,
      );
    }
  }

  const acts = state.activities
    .filter(
      (a) =>
        (a.dealId === dealId || (deal.primaryContactId && a.contactId === deal.primaryContactId)) &&
        ['file', 'note', 'call', 'meeting', 'message', 'conversation'].includes(a.kind),
    )
    .sort((a, b) => b.occurredAt - a.occurredAt)
    .slice(0, 12);

  for (const act of acts) {
    if (act.kind === 'file' && act.libraryItemId) {
      const ver = act.libraryVersionNumber ?? 1;
      const title = act.libraryTitleSnapshot ?? act.title;
      const lower = `${title} ${act.body}`.toLowerCase();
      const cat: CrmResearchCategory =
        /price|quote|proposal|budget/.test(lower) ? 'budget_signal' : 'company_profile';
      upsertIfNew(
        cat,
        `Document evidence: ${title}`,
        act.body.trim() || `Linked Library document "${title}" (v${ver}) attached to customer record.`,
        'high',
        'library_file',
        `Library · ${title} (v${ver})`,
        act.libraryItemId,
        ver,
      );
    } else if (act.kind === 'conversation') {
      const refId = act.threadId
        ? `thread:${act.threadId}`
        : act.channelId
          ? `channel:${act.channelId}`
          : `activity:${act.id}`;
      upsertIfNew(
        'timeline',
        `Team discussion: ${act.title}`,
        act.body.trim() || 'Linked team conversation providing deal context.',
        'medium',
        'conversation',
        `Conversation · ${act.title}`,
        refId,
        null,
      );
    } else {
      const lower = `${act.title} ${act.body}`.toLowerCase();
      const cat: CrmResearchCategory = /risk|blocker|delay|concern/.test(lower)
        ? 'risk'
        : /budget|price|seat|quote/.test(lower)
          ? 'budget_signal'
          : /timeline|quarter|deadline|launch/.test(lower)
            ? 'timeline'
            : 'custom';
      upsertIfNew(
        cat,
        act.title,
        act.body.trim() || 'Recorded in CRM communication history.',
        'medium',
        'crm_activity',
        `CRM ${act.kind} · ${act.title}`,
        `activity:${act.id}`,
        null,
      );
    }
  }

  if (deal.stageOutcome === 'open' && deal.expectedCloseDate && deal.expectedCloseDate < todayIsoBrowser()) {
    upsertIfNew(
      'risk',
      `Expected close date (${deal.expectedCloseDate}) is overdue`,
      'Update expected close date or confirm current buying timeline with the buyer.',
      'medium',
      'crm_activity',
      `Deal timeline · ${deal.title}`,
      `deal-overdue:${dealId}`,
      null,
    );
  }

  const intel = buildBrowserDealIntelligence(runtime, state, dealId, now);
  if (added > 0) {
    recordBrowserScoreAudit(
      state,
      dealId,
      'research_added',
      prevSugg,
      intel.leadScore.suggestedScore,
      intel.leadScore.suggestedScore,
      `Synthesized ${added} source-backed research input${added === 1 ? '' : 's'} from CRM & Library.`,
      'CRM Research',
      now,
    );
  }
  writeState(state);
  return buildBrowserDealIntelligence(runtime, state, dealId, now);
}

export function browserSaveCrmResearchNote(
  runtime: BrowserRuntime,
  input: SaveCrmResearchNoteInput,
): CrmDealIntelligence {
  const dealId = input.dealId.trim();
  if (!dealId) throw new Error('Deal ID is required for a research note.');
  const factTitle = input.factTitle.trim().slice(0, 160);
  if (!factTitle) throw new Error('Research fact title is required.');
  const factSummary = (input.factSummary ?? '').trim().slice(0, 1600);
  const category: CrmResearchCategory = input.category ?? 'company_profile';
  const confidence: CrmResearchConfidence = input.confidence ?? 'medium';
  const sourceKind: CrmResearchSourceKind = input.sourceKind ?? 'owner_input';
  const sourceRef = optTrimmed(input.sourceRef, 500);
  if (sourceKind === 'web_url') {
    if (!sourceRef || !/^https?:\/\/\S+$/i.test(sourceRef)) {
      throw new Error('External research URLs must start with https:// or http://.');
    }
  }
  const sourceLabel =
    optTrimmed(input.sourceLabel, 180) ??
    (sourceKind === 'web_url'
      ? sourceRef ?? 'Web source'
      : sourceKind === 'library_file'
        ? 'Library document'
        : sourceKind === 'crm_activity'
          ? 'CRM record'
          : sourceKind === 'conversation'
            ? 'Team conversation'
            : sourceKind === 'connected_app'
              ? 'Connected app'
              : 'Owner verified input');

  const state = readState();
  const deal = state.deals.find((d) => d.id === dealId);
  if (!deal) throw new Error('Deal not found.');
  const now = Date.now();
  const prevSugg = state.leadScores[dealId]?.suggestedScore ?? null;

  let sourceVersionNumber = input.sourceVersionNumber ?? null;
  if (sourceKind === 'library_file' && sourceRef) {
    const lib = readPreviewLibrary();
    const found = (lib.items ?? []).find((x) => x.id === sourceRef);
    if (!found) throw new Error('Cited Library file no longer exists.');
    sourceVersionNumber = found.currentVersion ?? 1;
  }

  if (input.id) {
    const existing = state.researchNotes.find((n) => n.id === input.id && n.dealId === dealId);
    if (!existing) throw new Error('Research note not found on this deal.');
    existing.category = category;
    existing.factTitle = factTitle;
    existing.factSummary = factSummary;
    existing.confidence = confidence;
    existing.sourceKind = sourceKind;
    existing.sourceLabel = sourceLabel;
    existing.sourceRef = sourceRef;
    existing.sourceVersionNumber = sourceVersionNumber;
    existing.verifiedByOwner = input.verifiedByOwner ?? true;
    existing.updatedAt = now;

    const score = computeAndStoreBrowserLeadScore(runtime, state, dealId, now);
    const noteText =
      (input.correctionNote ?? '').trim() ||
      `Corrected input: "${factTitle}" (${category}, ${confidence}).`;
    recordBrowserScoreAudit(
      state,
      dealId,
      'research_corrected',
      prevSugg,
      score.suggestedScore,
      score.suggestedScore,
      noteText,
      'Owner',
      now,
    );
    writeState(state);
    return buildBrowserDealIntelligence(runtime, state, dealId, now);
  }

  state.researchNotes.push({
    id: createId('res'),
    dealId,
    companyId: deal.companyId,
    contactId: deal.primaryContactId,
    category,
    factTitle,
    factSummary,
    confidence,
    sourceKind,
    sourceLabel,
    sourceRef,
    sourceVersionNumber,
    authorKind: 'owner',
    authorName: 'Owner',
    minionId: null,
    verifiedByOwner: input.verifiedByOwner ?? true,
    createdAt: now,
    updatedAt: now,
  });

  const score = computeAndStoreBrowserLeadScore(runtime, state, dealId, now);
  recordBrowserScoreAudit(
    state,
    dealId,
    'research_added',
    prevSugg,
    score.suggestedScore,
    score.suggestedScore,
    `Added research input: "${factTitle}" (${sourceLabel}).`,
    'Owner',
    now,
  );
  writeState(state);
  return buildBrowserDealIntelligence(runtime, state, dealId, now);
}

export function browserDeleteCrmResearchNote(
  runtime: BrowserRuntime,
  noteId: string,
): CrmDealIntelligence {
  const state = readState();
  const idx = state.researchNotes.findIndex((n) => n.id === noteId);
  if (idx === -1) throw new Error('Research note not found.');
  const removed = state.researchNotes[idx]!;
  if (!removed.dealId) throw new Error('Research note not linked to a deal.');
  const dealId = removed.dealId;
  const now = Date.now();
  const prevSugg = state.leadScores[dealId]?.suggestedScore ?? null;
  state.researchNotes.splice(idx, 1);
  const score = computeAndStoreBrowserLeadScore(runtime, state, dealId, now);
  recordBrowserScoreAudit(
    state,
    dealId,
    'research_corrected',
    prevSugg,
    score.suggestedScore,
    score.suggestedScore,
    `Removed research input: "${removed.factTitle}".`,
    'Owner',
    now,
  );
  writeState(state);
  return buildBrowserDealIntelligence(runtime, state, dealId, now);
}

export function browserSetCrmDealScoreOverride(
  runtime: BrowserRuntime,
  input: SetCrmLeadScoreOverrideInput,
): CrmDealIntelligence {
  const dealId = input.dealId.trim();
  if (!dealId) throw new Error('Deal ID is required.');
  if (input.overrideScore !== null && (input.overrideScore < 0 || input.overrideScore > 100)) {
    throw new Error('Lead score override must be between 0 and 100.');
  }
  const state = readState();
  const now = Date.now();
  const base = computeAndStoreBrowserLeadScore(runtime, state, dealId, now);
  const prevEff = base.effectiveScore;
  const entry = state.leadScores[dealId]!;
  const reason = (input.reason ?? '').trim().slice(0, 500);

  if (input.overrideScore !== null) {
    const score = Math.round(input.overrideScore);
    entry.ownerOverrideScore = score;
    entry.ownerOverrideReason = reason;
    entry.ownerOverrideAt = now;
    entry.updatedAt = now;
    recordBrowserScoreAudit(
      state,
      dealId,
      'score_overridden',
      prevEff,
      score,
      base.suggestedScore,
      reason
        ? `Overrode suggested score (${base.suggestedScore}) to ${score}: ${reason}`
        : `Overrode suggested score (${base.suggestedScore}) to ${score}.`,
      'Owner',
      now,
    );
  } else {
    entry.ownerOverrideScore = null;
    entry.ownerOverrideReason = '';
    entry.ownerOverrideAt = null;
    entry.updatedAt = now;
    recordBrowserScoreAudit(
      state,
      dealId,
      'override_cleared',
      prevEff,
      base.suggestedScore,
      base.suggestedScore,
      'Cleared manual lead score override; using explainable suggested score.',
      'Owner',
      now,
    );
  }
  writeState(state);
  return buildBrowserDealIntelligence(runtime, state, dealId, now);
}

export function browserGetCrmSalesReport(
  runtime: BrowserRuntime,
  query: CrmSalesReportQuery = {},
): CrmSalesReport {
  const granularity: CrmSalesReportGranularity =
    query.granularity === 'quarter' ? 'quarter' : 'month';
  const currencyFilter = (query.currency ?? '').trim().toUpperCase() || null;
  const ownerFilter = (query.ownerMinionId ?? '').trim() || null;
  const state = readState();
  const now = Date.now();

  const stages = [...state.stages].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  const availCurrencies = new Set<string>();
  const traceableDeals: CrmTraceableDeal[] = [];
  const byCurrency = new Map<string, CrmTraceableDeal[]>();

  const activeDeals = state.deals
    .filter((d) => !d.archived)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  for (const rawDeal of activeDeals) {
    const d = hydrateDeal(runtime, state, rawDeal);
    const cur = d.currency.toUpperCase();
    availCurrencies.add(cur);
    if (currencyFilter && cur !== currencyFilter) continue;
    if (ownerFilter === '__unassigned__') {
      if (d.ownerMinionId !== null) continue;
    } else if (ownerFilter && d.ownerMinionId !== ownerFilter) {
      continue;
    }

    const score = computeAndStoreBrowserLeadScore(runtime, state, d.id, now);
    const effProb = d.effectiveProbability;
    const wMinor =
      d.stageOutcome === 'open'
        ? browserWeightedMinor(d.amountMinor, effProb)
        : d.stageOutcome === 'won'
          ? d.amountMinor
          : 0;
    const closePeriod = periodFromIsoBrowser(d.expectedCloseDate, granularity);
    const wonPeriodKey =
      d.stageOutcome === 'won'
        ? (d.closedAt
            ? periodFromTimestampBrowser(d.closedAt, granularity)
            : periodFromIsoBrowser(d.expectedCloseDate, granularity)
          ).key
        : null;

    const td: CrmTraceableDeal = {
      id: d.id,
      title: d.title,
      companyId: d.companyId,
      companyName: d.companyName,
      primaryContactId: d.primaryContactId,
      primaryContactName: d.primaryContactName,
      stageId: d.stageId,
      stageName: d.stageName,
      stageOutcome: d.stageOutcome,
      stageDefaultProbability: d.stageDefaultProbability,
      manualProbability: d.manualProbability,
      effectiveStageProbability: effProb,
      amountMinor: d.amountMinor,
      weightedMinor: wMinor,
      currency: cur,
      expectedCloseDate: d.expectedCloseDate,
      closePeriodKey: closePeriod.key,
      closedAt: d.closedAt,
      wonPeriodKey,
      closeReason: d.closeReason,
      ownerMinionId: d.ownerMinionId,
      ownerName: d.ownerMinionName ?? 'Unassigned',
      ownerArchived: d.ownerMinionArchived,
      suggestedScore: score.suggestedScore,
      effectiveLeadScore: score.effectiveScore,
      isScoreOverridden: score.isOverridden,
    };
    traceableDeals.push(td);
    const arr = byCurrency.get(cur) ?? [];
    arr.push(td);
    byCurrency.set(cur, arr);
  }

  writeState(state);

  const currencies: CrmCurrencyReport[] = [];
  for (const cur of Array.from(byCurrency.keys()).sort()) {
    const list = byCurrency.get(cur) ?? [];
    let openDealCount = 0;
    let openGrossMinor = 0;
    let openWeightedMinor = 0;
    let wonDealCount = 0;
    let wonTotalMinor = 0;
    let lostDealCount = 0;
    let lostTotalMinor = 0;
    const wonDealIds: string[] = [];
    const lostDealIds: string[] = [];

    const stageMap = new Map<string, { count: number; gross: number; weighted: number; ids: string[] }>();
    const periodMap = new Map<string, CrmPeriodForecastRow>();
    const wonPeriodMap = new Map<string, CrmWonPeriodRow>();
    const botMap = new Map<string, CrmBotReportRow>();

    for (const d of list) {
      const ownerKey = d.ownerMinionId
        ? `minion:${d.ownerMinionId}`
        : d.ownerArchived
          ? `archived:${d.ownerName.toLowerCase()}`
          : 'unassigned';
      let bot = botMap.get(ownerKey);
      if (!bot) {
        bot = {
          ownerKey,
          ownerMinionId: d.ownerMinionId,
          ownerName: d.ownerName,
          ownerRoleName: null,
          ownerArchived: d.ownerArchived,
          openCount: 0,
          openGrossMinor: 0,
          openWeightedMinor: 0,
          wonCount: 0,
          wonMinor: 0,
          lostCount: 0,
          lostMinor: 0,
          openDealIds: [],
          wonDealIds: [],
        };
        botMap.set(ownerKey, bot);
      }

      if (d.stageOutcome === 'open') {
        openDealCount += 1;
        openGrossMinor += d.amountMinor;
        openWeightedMinor += d.weightedMinor;

        const sb = stageMap.get(d.stageId) ?? { count: 0, gross: 0, weighted: 0, ids: [] };
        sb.count += 1;
        sb.gross += d.amountMinor;
        sb.weighted += d.weightedMinor;
        sb.ids.push(d.id);
        stageMap.set(d.stageId, sb);

        const cp = periodFromIsoBrowser(d.expectedCloseDate, granularity);
        let pb = periodMap.get(cp.key);
        if (!pb) {
          pb = {
            periodKey: cp.key,
            periodLabel: cp.label,
            dealCount: 0,
            grossMinor: 0,
            weightedMinor: 0,
            dealIds: [],
          };
          periodMap.set(cp.key, pb);
        }
        pb.dealCount += 1;
        pb.grossMinor += d.amountMinor;
        pb.weightedMinor += d.weightedMinor;
        pb.dealIds.push(d.id);

        bot.openCount += 1;
        bot.openGrossMinor += d.amountMinor;
        bot.openWeightedMinor += d.weightedMinor;
        bot.openDealIds.push(d.id);
      } else if (d.stageOutcome === 'won') {
        wonDealCount += 1;
        wonTotalMinor += d.amountMinor;
        wonDealIds.push(d.id);

        const wp = d.closedAt
          ? periodFromTimestampBrowser(d.closedAt, granularity)
          : periodFromIsoBrowser(d.expectedCloseDate, granularity);
        let wb = wonPeriodMap.get(wp.key);
        if (!wb) {
          wb = {
            periodKey: wp.key,
            periodLabel: wp.label,
            dealCount: 0,
            wonMinor: 0,
            dealIds: [],
          };
          wonPeriodMap.set(wp.key, wb);
        }
        wb.dealCount += 1;
        wb.wonMinor += d.amountMinor;
        wb.dealIds.push(d.id);

        bot.wonCount += 1;
        bot.wonMinor += d.amountMinor;
        bot.wonDealIds.push(d.id);
      } else {
        lostDealCount += 1;
        lostTotalMinor += d.amountMinor;
        lostDealIds.push(d.id);

        bot.lostCount += 1;
        bot.lostMinor += d.amountMinor;
      }
    }

    const stageRows: CrmStageReportRow[] = stages
      .filter((s) => s.outcome === 'open')
      .map((s) => {
        const sb = stageMap.get(s.id);
        return {
          stageId: s.id,
          stageName: s.name,
          defaultProbability: s.defaultProbability,
          dealCount: sb?.count ?? 0,
          grossMinor: sb?.gross ?? 0,
          weightedMinor: sb?.weighted ?? 0,
          dealIds: sb?.ids ?? [],
        };
      });

    const closePeriods = Array.from(periodMap.values()).sort((a, b) => {
      if (a.periodKey === 'unscheduled') return 1;
      if (b.periodKey === 'unscheduled') return -1;
      return a.periodKey.localeCompare(b.periodKey);
    });
    const wonPeriods = Array.from(wonPeriodMap.values()).sort((a, b) =>
      a.periodKey.localeCompare(b.periodKey),
    );
    const bots = Array.from(botMap.values()).sort(
      (a, b) =>
        b.openWeightedMinor - a.openWeightedMinor ||
        b.wonMinor - a.wonMinor ||
        a.ownerName.localeCompare(b.ownerName),
    );
    const closedTotal = wonDealCount + lostDealCount;
    const winRatePercent =
      closedTotal > 0 ? Math.floor((wonDealCount * 100 + Math.floor(closedTotal / 2)) / closedTotal) : null;

    currencies.push({
      currency: cur,
      openDealCount,
      openGrossMinor,
      openWeightedMinor,
      wonDealCount,
      wonTotalMinor,
      lostDealCount,
      lostTotalMinor,
      winRatePercent,
      stages: stageRows,
      closePeriods,
      wonPeriods,
      wonDealIds,
      lostDealIds,
      bots,
    });
  }

  currencies.sort(
    (a, b) =>
      b.openGrossMinor + b.wonTotalMinor - (a.openGrossMinor + a.wonTotalMinor) ||
      b.openDealCount + b.wonDealCount - (a.openDealCount + a.wonDealCount) ||
      a.currency.localeCompare(b.currency),
  );

  return {
    granularity,
    generatedAt: now,
    availableCurrencies: Array.from(availCurrencies).sort(),
    currencies,
    deals: traceableDeals,
  };
}

function touchTargets(
  state: StoredCrmState,
  companyId: string | null,
  contactId: string | null,
  dealId: string | null,
  now: number,
): void {
  if (dealId) {
    const dl = state.deals.find((d) => d.id === dealId);
    if (dl) dl.updatedAt = now;
  }
  if (contactId) {
    const ct = state.contacts.find((c) => c.id === contactId);
    if (ct) ct.updatedAt = now;
  }
  if (companyId) {
    const co = state.companies.find((c) => c.id === companyId);
    if (co) co.updatedAt = now;
  }
}
