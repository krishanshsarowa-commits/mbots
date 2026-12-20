// Browser preview fallback for Bucket B.12 Contacts, Companies & Communication History.
// Mirrors src-tauri/src/crm.rs strictly (kept lazy inside CrmView chunk).
import type { BrowserRuntime } from './api';
import type {
  AddCrmNoteInput,
  CheckCrmDuplicatesInput,
  CrmActivity,
  CrmActivityQuery,
  CrmCompany,
  CrmCompanyDetail,
  CrmConsentStatus,
  CrmContact,
  CrmContactDetail,
  CrmDuplicateCandidate,
  CrmLinkableConversations,
  CrmListPage,
  CrmListQuery,
  CrmPreferredChannel,
  LinkCrmConversationInput,
  LinkCrmFileInput,
  LinkCrmMessageInput,
  LinkablePermittedMessage,
  SaveCrmCompanyInput,
  SaveCrmContactInput,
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

interface StoredCrmState {
  companies: StoredCompany[];
  contacts: StoredContact[];
  activities: CrmActivity[];
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readState(): StoredCrmState {
  try {
    const raw = window.localStorage.getItem(BROWSER_CRM_STORAGE_KEY);
    if (!raw) return { companies: [], contacts: [], activities: [] };
    const parsed = JSON.parse(raw) as Partial<StoredCrmState>;
    return {
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
    };
  } catch {
    return { companies: [], contacts: [], activities: [] };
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

function hydrateCompany(state: StoredCrmState, co: StoredCompany): CrmCompany {
  const contactCount = state.contacts.filter((c) => !c.archived && c.companyId === co.id).length;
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
    activityCount: acts.length,
    lastActivityAt,
    createdAt: co.createdAt,
    updatedAt: co.updatedAt,
  };
}

function hydrateContact(state: StoredCrmState, ct: StoredContact): CrmContact {
  const co = ct.companyId ? state.companies.find((x) => x.id === ct.companyId) ?? null : null;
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
    activityCount: acts.length,
    lastActivityAt,
    createdAt: ct.createdAt,
    updatedAt: ct.updatedAt,
  };
}

function hydrateActivity(state: StoredCrmState, a: CrmActivity): CrmActivity {
  const co = a.companyId ? state.companies.find((x) => x.id === a.companyId) ?? null : null;
  const ct = a.contactId ? state.contacts.find((x) => x.id === a.contactId) ?? null : null;
  return {
    ...a,
    companyNameSnapshot: co?.name ?? a.companyNameSnapshot ?? null,
    contactNameSnapshot: ct?.fullName ?? a.contactNameSnapshot ?? null,
  };
}

function resolveTarget(
  state: StoredCrmState,
  companyId?: string | null,
  contactId?: string | null,
): { companyId: string | null; contactId: string | null } {
  const cid = (contactId ?? '').trim() || null;
  let coId = (companyId ?? '').trim() || null;
  if (!cid && !coId) throw new Error('Choose a contact or company first.');
  if (cid) {
    const found = state.contacts.find((c) => c.id === cid);
    if (!found) throw new Error('Selected contact does not exist.');
    if (!coId) coId = found.companyId;
  }
  if (coId && !state.companies.some((c) => c.id === coId)) {
    throw new Error('Selected company does not exist.');
  }
  return { companyId: coId, contactId: cid };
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
  if (query.contactId) list = list.filter((a) => a.contactId === query.contactId);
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
  const acts = browserListCrmActivities({ companyId, limit: 100, offset: 0 });
  return {
    company: hydrateCompany(state, co),
    contacts,
    activities: acts.items,
    totalActivities: acts.total,
  };
}

export function browserGetCrmContactDetail(contactId: string): CrmContactDetail {
  const state = readState();
  const ct = state.contacts.find((c) => c.id === contactId);
  if (!ct) throw new Error('Contact not found.');
  const co = ct.companyId ? state.companies.find((c) => c.id === ct.companyId) ?? null : null;
  const acts = browserListCrmActivities({ contactId, limit: 100, offset: 0 });
  return {
    contact: hydrateContact(state, ct),
    company: co ? hydrateCompany(state, co) : null,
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
  state.companies = state.companies.filter((c) => c.id !== sourceId);
  writeState(state);
  return hydrateCompany(state, target);
}

export function browserAddCrmNote(input: AddCrmNoteInput): CrmActivity {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title && !body) throw new Error('Write a note title or summary first.');
  const state = readState();
  const { companyId, contactId } = resolveTarget(state, input.companyId, input.contactId);
  const now = Date.now();
  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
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
  touchTargets(state, companyId, contactId, now);
  writeState(state);
  return hydrateActivity(state, act);
}

export function browserLinkCrmFile(input: LinkCrmFileInput): CrmActivity {
  const state = readState();
  const { companyId, contactId } = resolveTarget(state, input.companyId, input.contactId);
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
      a.companyId === companyId,
  );
  if (existing) {
    existing.libraryVersionNumber = version;
    existing.libraryTitleSnapshot = libItem.title;
    existing.title = `${libItem.title} (${libItem.filename})`;
    if (noteBody) existing.body = noteBody;
    existing.updatedAt = now;
    touchTargets(state, companyId, contactId, now);
    writeState(state);
    return hydrateActivity(state, existing);
  }

  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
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
  touchTargets(state, companyId, contactId, now);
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
  const { companyId, contactId } = resolveTarget(state, input.companyId, input.contactId);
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
      a.companyId === companyId,
  );
  if (existing) {
    existing.title = title;
    existing.conversationTitleSnapshot = title;
    if (noteBody) existing.body = noteBody;
    existing.updatedAt = now;
    touchTargets(state, companyId, contactId, now);
    writeState(state);
    return hydrateActivity(state, existing);
  }

  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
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
  touchTargets(state, companyId, contactId, now);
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
  const { companyId, contactId } = resolveTarget(state, input.companyId, input.contactId);

  const existing = state.activities.find(
    (a) =>
      a.appId === app.id &&
      a.externalMessageId === extId &&
      a.contactId === contactId &&
      (contactId !== null || a.companyId === companyId),
  );
  if (existing) return hydrateActivity(state, existing);

  const now = Date.now();
  const direction = input.direction === 'outbound' ? 'outbound' : 'inbound';
  const act: CrmActivity = {
    id: createId('act'),
    companyId,
    companyNameSnapshot: null,
    contactId,
    contactNameSnapshot: null,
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
  touchTargets(state, companyId, contactId, now);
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

function touchTargets(
  state: StoredCrmState,
  companyId: string | null,
  contactId: string | null,
  now: number,
): void {
  if (contactId) {
    const ct = state.contacts.find((c) => c.id === contactId);
    if (ct) ct.updatedAt = now;
  }
  if (companyId) {
    const co = state.companies.find((c) => c.id === companyId);
    if (co) co.updatedAt = now;
  }
}
