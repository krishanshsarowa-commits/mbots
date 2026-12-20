import { create } from 'zustand';
import {
  getCrmCompanyDetail,
  getCrmContactDetail,
  listCrmCompanies,
  listCrmContacts,
  type CrmActivityKind,
  type CrmCompany,
  type CrmCompanyDetail,
  type CrmContact,
  type CrmContactDetail,
} from '../lib/crmApi';

export type CrmTab = 'contacts' | 'companies';
export type CrmSelectedEntity =
  | { kind: 'contact'; id: string }
  | { kind: 'company'; id: string }
  | null;

interface CrmStoreState {
  tab: CrmTab;
  search: string;
  companyFilterId: string;
  consentFilter: string;
  activityKindFilter: CrmActivityKind | 'all';
  companyTimelineContactFilter: string;

  companies: CrmCompany[];
  companiesTotal: number;
  companiesHasMore: boolean;

  contacts: CrmContact[];
  contactsTotal: number;
  contactsHasMore: boolean;

  selected: CrmSelectedEntity;
  companyDetail: CrmCompanyDetail | null;
  contactDetail: CrmContactDetail | null;

  loadingList: boolean;
  loadingDetail: boolean;
  error: string | null;

  setTab: (tab: CrmTab) => Promise<void>;
  setSearch: (search: string) => void;
  setCompanyFilterId: (companyId: string) => Promise<void>;
  setConsentFilter: (consent: string) => Promise<void>;
  setActivityKindFilter: (kind: CrmActivityKind | 'all') => void;
  setCompanyTimelineContactFilter: (contactId: string) => void;

  loadDirectory: (append?: boolean) => Promise<void>;
  selectCompany: (companyId: string) => Promise<void>;
  selectContact: (contactId: string) => Promise<void>;
  clearSelection: () => void;
  refreshAll: () => Promise<void>;
  reset: () => void;
}

const PAGE_SIZE = 40;
let listRequestSeq = 0;
let detailRequestSeq = 0;

export const useCrmStore = create<CrmStoreState>((set, get) => ({
  tab: 'contacts',
  search: '',
  companyFilterId: '',
  consentFilter: '',
  activityKindFilter: 'all',
  companyTimelineContactFilter: 'all',

  companies: [],
  companiesTotal: 0,
  companiesHasMore: false,

  contacts: [],
  contactsTotal: 0,
  contactsHasMore: false,

  selected: null,
  companyDetail: null,
  contactDetail: null,

  loadingList: false,
  loadingDetail: false,
  error: null,

  setTab: async (tab) => {
    set({ tab, error: null });
    await get().loadDirectory(false);
  },

  setSearch: (search) => {
    set({ search });
  },

  setCompanyFilterId: async (companyFilterId) => {
    set({ companyFilterId });
    await get().loadDirectory(false);
  },

  setConsentFilter: async (consentFilter) => {
    set({ consentFilter });
    await get().loadDirectory(false);
  },

  setActivityKindFilter: (activityKindFilter) => set({ activityKindFilter }),
  setCompanyTimelineContactFilter: (companyTimelineContactFilter) =>
    set({ companyTimelineContactFilter }),

  loadDirectory: async (append = false) => {
    const seq = ++listRequestSeq;
    const { search, companyFilterId, consentFilter, companies, contacts } = get();
    set({ loadingList: true, error: null });
    try {
      const [coPage, ctPage] = await Promise.all([
        listCrmCompanies({
          search: search.trim() || undefined,
          limit: PAGE_SIZE,
          offset: append ? companies.length : 0,
        }),
        listCrmContacts({
          search: search.trim() || undefined,
          companyId: companyFilterId || undefined,
          consentStatus: consentFilter || undefined,
          limit: PAGE_SIZE,
          offset: append ? contacts.length : 0,
        }),
      ]);
      if (seq !== listRequestSeq) return;
      set({
        companies: append ? [...companies, ...coPage.items] : coPage.items,
        companiesTotal: coPage.total,
        companiesHasMore: coPage.hasMore,
        contacts: append ? [...contacts, ...ctPage.items] : ctPage.items,
        contactsTotal: ctPage.total,
        contactsHasMore: ctPage.hasMore,
        loadingList: false,
      });
    } catch (err) {
      if (seq !== listRequestSeq) return;
      set({
        loadingList: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectCompany: async (companyId) => {
    const seq = ++detailRequestSeq;
    set({
      selected: { kind: 'company', id: companyId },
      companyTimelineContactFilter: 'all',
      activityKindFilter: 'all',
      loadingDetail: true,
      error: null,
    });
    try {
      const detail = await getCrmCompanyDetail(companyId);
      if (seq !== detailRequestSeq) return;
      set({
        companyDetail: detail,
        contactDetail: null,
        loadingDetail: false,
      });
    } catch (err) {
      if (seq !== detailRequestSeq) return;
      set({
        loadingDetail: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectContact: async (contactId) => {
    const seq = ++detailRequestSeq;
    set({
      selected: { kind: 'contact', id: contactId },
      activityKindFilter: 'all',
      loadingDetail: true,
      error: null,
    });
    try {
      const detail = await getCrmContactDetail(contactId);
      if (seq !== detailRequestSeq) return;
      set({
        contactDetail: detail,
        companyDetail: null,
        loadingDetail: false,
      });
    } catch (err) {
      if (seq !== detailRequestSeq) return;
      set({
        loadingDetail: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  clearSelection: () =>
    set({
      selected: null,
      companyDetail: null,
      contactDetail: null,
    }),

  refreshAll: async () => {
    await get().loadDirectory(false);
    const sel = get().selected;
    if (sel?.kind === 'company') {
      await get().selectCompany(sel.id);
    } else if (sel?.kind === 'contact') {
      await get().selectContact(sel.id);
    }
  },

  reset: () =>
    set({
      tab: 'contacts',
      search: '',
      companyFilterId: '',
      consentFilter: '',
      activityKindFilter: 'all',
      companyTimelineContactFilter: 'all',
      companies: [],
      companiesTotal: 0,
      companiesHasMore: false,
      contacts: [],
      contactsTotal: 0,
      contactsHasMore: false,
      selected: null,
      companyDetail: null,
      contactDetail: null,
      loadingList: false,
      loadingDetail: false,
      error: null,
    }),
}));
