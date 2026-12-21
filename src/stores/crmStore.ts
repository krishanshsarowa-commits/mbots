import { create } from 'zustand';
import {
  getCrmCompanyDetail,
  getCrmContactDetail,
  getCrmDealDetail,
  getCrmFollowupDetail,
  getSavedCrmDealsViewMode,
  listCrmCompanies,
  listCrmContacts,
  listCrmDeals,
  listCrmFollowups,
  listCrmStages,
  listCrmTestInbox,
  moveCrmDealStage,
  saveCrmDealsViewMode,
  type CrmActivityKind,
  type CrmCompany,
  type CrmCompanyDetail,
  type CrmContact,
  type CrmContactDetail,
  type CrmDeal,
  type CrmDealDetail,
  type CrmDealSortBy,
  type CrmDealsViewMode,
  type CrmFollowup,
  type CrmFollowupDelivery,
  type CrmFollowupDetail,
  type CrmFollowupStatus,
  type CrmStage,
  type CrmStageOutcome,
} from '../lib/crmApi';

export type CrmTab = 'contacts' | 'companies' | 'deals' | 'followups';
export type CrmSelectedEntity =
  | { kind: 'contact'; id: string }
  | { kind: 'company'; id: string }
  | { kind: 'deal'; id: string }
  | { kind: 'followup'; id: string }
  | null;

interface CrmStoreState {
  tab: CrmTab;
  dealsViewMode: CrmDealsViewMode;
  dealsViewModeLoaded: boolean;

  search: string;
  companyFilterId: string;
  consentFilter: string;
  activityKindFilter: CrmActivityKind | 'all';
  companyTimelineContactFilter: string;

  // Deal pipeline filters & sort
  dealStageFilter: string;
  dealOutcomeFilter: CrmStageOutcome | '';
  dealOwnerFilter: string; // '' | '__unassigned__' | minionId
  dealCurrencyFilter: string;
  dealSortBy: CrmDealSortBy;
  dealSortDir: 'asc' | 'desc';

  companies: CrmCompany[];
  companiesTotal: number;
  companiesHasMore: boolean;

  contacts: CrmContact[];
  contactsTotal: number;
  contactsHasMore: boolean;

  stages: CrmStage[];
  deals: CrmDeal[];
  dealsTotal: number;
  dealsHasMore: boolean;

  followupStatusFilter: CrmFollowupStatus | '';
  followups: CrmFollowup[];
  followupsTotal: number;
  followupsHasMore: boolean;
  followupDetail: CrmFollowupDetail | null;
  testInbox: CrmFollowupDelivery[];

  selected: CrmSelectedEntity;
  companyDetail: CrmCompanyDetail | null;
  contactDetail: CrmContactDetail | null;
  dealDetail: CrmDealDetail | null;

  loadingList: boolean;
  loadingDetail: boolean;
  error: string | null;

  hydrateDealsViewMode: () => Promise<void>;
  setTab: (tab: CrmTab) => Promise<void>;
  setDealsViewMode: (mode: CrmDealsViewMode) => Promise<void>;
  setSearch: (search: string) => void;
  setCompanyFilterId: (companyId: string) => Promise<void>;
  setConsentFilter: (consent: string) => Promise<void>;
  setActivityKindFilter: (kind: CrmActivityKind | 'all') => void;
  setCompanyTimelineContactFilter: (contactId: string) => void;

  setDealStageFilter: (stageId: string) => Promise<void>;
  setDealOutcomeFilter: (outcome: CrmStageOutcome | '') => Promise<void>;
  setDealOwnerFilter: (owner: string) => Promise<void>;
  setDealCurrencyFilter: (currency: string) => Promise<void>;
  setDealSort: (sortBy: CrmDealSortBy, sortDir?: 'asc' | 'desc') => Promise<void>;
  setFollowupStatusFilter: (status: CrmFollowupStatus | '') => Promise<void>;

  loadDirectory: (append?: boolean) => Promise<void>;
  loadPipeline: (append?: boolean) => Promise<void>;
  loadFollowups: (append?: boolean) => Promise<void>;
  loadTestInbox: () => Promise<void>;
  selectCompany: (companyId: string) => Promise<void>;
  selectContact: (contactId: string) => Promise<void>;
  selectDeal: (dealId: string) => Promise<void>;
  selectFollowup: (followupId: string) => Promise<void>;
  moveDealToStage: (
    dealId: string,
    stageId: string,
    targetPosition?: number | null,
    closeReason?: string | null,
  ) => Promise<CrmDeal>;
  clearSelection: () => void;
  refreshAll: () => Promise<void>;
  reset: () => void;
}

const PAGE_SIZE = 40;
const DEALS_PAGE_SIZE = 120;
const FOLLOWUPS_PAGE_SIZE = 80;
let listRequestSeq = 0;
let pipelineRequestSeq = 0;
let followupsRequestSeq = 0;
let detailRequestSeq = 0;

export const useCrmStore = create<CrmStoreState>((set, get) => ({
  tab: 'contacts',
  dealsViewMode: 'board',
  dealsViewModeLoaded: false,

  search: '',
  companyFilterId: '',
  consentFilter: '',
  activityKindFilter: 'all',
  companyTimelineContactFilter: 'all',

  dealStageFilter: '',
  dealOutcomeFilter: '',
  dealOwnerFilter: '',
  dealCurrencyFilter: '',
  dealSortBy: 'stage',
  dealSortDir: 'asc',

  companies: [],
  companiesTotal: 0,
  companiesHasMore: false,

  contacts: [],
  contactsTotal: 0,
  contactsHasMore: false,

  stages: [],
  deals: [],
  dealsTotal: 0,
  dealsHasMore: false,

  followupStatusFilter: '',
  followups: [],
  followupsTotal: 0,
  followupsHasMore: false,
  followupDetail: null,
  testInbox: [],

  selected: null,
  companyDetail: null,
  contactDetail: null,
  dealDetail: null,

  loadingList: false,
  loadingDetail: false,
  error: null,

  hydrateDealsViewMode: async () => {
    if (get().dealsViewModeLoaded) return;
    const saved = await getSavedCrmDealsViewMode();
    set({ dealsViewMode: saved, dealsViewModeLoaded: true });
  },

  setTab: async (tab) => {
    set({ tab, error: null });
    if (tab === 'deals') {
      await get().hydrateDealsViewMode();
      await Promise.all([get().loadPipeline(false), get().loadDirectory(false)]);
    } else if (tab === 'followups') {
      await Promise.all([
        get().loadFollowups(false),
        get().loadTestInbox(),
        get().loadDirectory(false),
        get().loadPipeline(false),
      ]);
    } else {
      await get().loadDirectory(false);
    }
  },

  setDealsViewMode: async (dealsViewMode) => {
    set({ dealsViewMode, dealsViewModeLoaded: true });
    await saveCrmDealsViewMode(dealsViewMode);
  },

  setSearch: (search) => {
    set({ search });
  },

  setCompanyFilterId: async (companyFilterId) => {
    set({ companyFilterId });
    await get().loadDirectory(false);
    if (get().tab === 'deals') await get().loadPipeline(false);
  },

  setConsentFilter: async (consentFilter) => {
    set({ consentFilter });
    await get().loadDirectory(false);
  },

  setActivityKindFilter: (activityKindFilter) => set({ activityKindFilter }),
  setCompanyTimelineContactFilter: (companyTimelineContactFilter) =>
    set({ companyTimelineContactFilter }),

  setDealStageFilter: async (dealStageFilter) => {
    set({ dealStageFilter });
    await get().loadPipeline(false);
  },

  setDealOutcomeFilter: async (dealOutcomeFilter) => {
    set({ dealOutcomeFilter });
    await get().loadPipeline(false);
  },

  setDealOwnerFilter: async (dealOwnerFilter) => {
    set({ dealOwnerFilter });
    await get().loadPipeline(false);
  },

  setDealCurrencyFilter: async (dealCurrencyFilter) => {
    set({ dealCurrencyFilter });
    await get().loadPipeline(false);
  },

  setDealSort: async (sortBy, sortDir) => {
    const prev = get();
    const nextDir: 'asc' | 'desc' =
      sortDir ??
      (prev.dealSortBy === sortBy
        ? prev.dealSortDir === 'asc'
          ? 'desc'
          : 'asc'
        : sortBy === 'amount_minor' || sortBy === 'updated_at'
          ? 'desc'
          : 'asc');
    set({ dealSortBy: sortBy, dealSortDir: nextDir });
    await get().loadPipeline(false);
  },

  setFollowupStatusFilter: async (followupStatusFilter) => {
    set({ followupStatusFilter });
    await get().loadFollowups(false);
  },

  loadDirectory: async (append = false) => {
    const seq = ++listRequestSeq;
    const { search, companyFilterId, consentFilter, companies, contacts } = get();
    set({ loadingList: true, error: null });
    try {
      const [coPage, ctPage, stageList, dealsMeta, followupsMeta, inboxList] = await Promise.all([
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
        listCrmStages(),
        listCrmDeals({ limit: 1, offset: 0 }),
        listCrmFollowups({ limit: 1, offset: 0 }),
        listCrmTestInbox(50),
      ]);
      if (seq !== listRequestSeq) return;
      set((state) => ({
        companies: append ? [...state.companies, ...coPage.items] : coPage.items,
        companiesTotal: coPage.total,
        companiesHasMore: coPage.hasMore,
        contacts: append ? [...state.contacts, ...ctPage.items] : ctPage.items,
        contactsTotal: ctPage.total,
        contactsHasMore: ctPage.hasMore,
        stages: stageList,
        dealsTotal: state.tab === 'deals' ? state.dealsTotal : dealsMeta.total,
        followupsTotal: state.tab === 'followups' ? state.followupsTotal : followupsMeta.total,
        testInbox: inboxList,
        loadingList: false,
      }));
    } catch (err) {
      if (seq !== listRequestSeq) return;
      set({
        loadingList: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  loadPipeline: async (append = false) => {
    const seq = ++pipelineRequestSeq;
    const {
      search,
      companyFilterId,
      dealStageFilter,
      dealOutcomeFilter,
      dealOwnerFilter,
      dealCurrencyFilter,
      dealSortBy,
      dealSortDir,
      deals,
    } = get();
    set({ loadingList: true, error: null });
    try {
      const [stages, dealPage] = await Promise.all([
        listCrmStages(),
        listCrmDeals({
          search: search.trim() || undefined,
          stageId: dealStageFilter || undefined,
          outcome: dealOutcomeFilter || undefined,
          ownerMinionId:
            dealOwnerFilter && dealOwnerFilter !== '__unassigned__'
              ? dealOwnerFilter
              : undefined,
          unassignedOnly: dealOwnerFilter === '__unassigned__' ? true : undefined,
          companyId: companyFilterId || undefined,
          currency: dealCurrencyFilter || undefined,
          sortBy: dealSortBy,
          sortDir: dealSortDir,
          limit: DEALS_PAGE_SIZE,
          offset: append ? deals.length : 0,
        }),
      ]);
      if (seq !== pipelineRequestSeq) return;
      set({
        stages,
        deals: append ? [...deals, ...dealPage.items] : dealPage.items,
        dealsTotal: dealPage.total,
        dealsHasMore: dealPage.hasMore,
        loadingList: false,
      });
    } catch (err) {
      if (seq !== pipelineRequestSeq) return;
      set({
        loadingList: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  loadFollowups: async (append = false) => {
    const seq = ++followupsRequestSeq;
    const { followupStatusFilter, followups } = get();
    set({ loadingList: true, error: null });
    try {
      const page = await listCrmFollowups({
        status: followupStatusFilter || undefined,
        includeTerminal: true,
        limit: FOLLOWUPS_PAGE_SIZE,
        offset: append ? followups.length : 0,
      });
      if (seq !== followupsRequestSeq) return;
      set({
        followups: append ? [...followups, ...page.items] : page.items,
        followupsTotal: page.total,
        followupsHasMore: page.hasMore,
        loadingList: false,
      });
    } catch (err) {
      if (seq !== followupsRequestSeq) return;
      set({
        loadingList: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  loadTestInbox: async () => {
    try {
      const items = await listCrmTestInbox(50);
      set({ testInbox: items });
    } catch {
      // ignore transient inbox load failure
    }
  },

  selectCompany: async (companyId) => {
    const seq = ++detailRequestSeq;
    set((state) => ({
      tab: state.tab === 'deals' || state.tab === 'followups' ? 'companies' : state.tab,
      selected: { kind: 'company', id: companyId },
      companyTimelineContactFilter: 'all',
      activityKindFilter: 'all',
      loadingDetail: true,
      error: null,
    }));
    try {
      const detail = await getCrmCompanyDetail(companyId);
      if (seq !== detailRequestSeq) return;
      set({
        companyDetail: detail,
        contactDetail: null,
        dealDetail: null,
        followupDetail: null,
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
    set((state) => ({
      tab: state.tab === 'deals' || state.tab === 'followups' ? 'contacts' : state.tab,
      selected: { kind: 'contact', id: contactId },
      activityKindFilter: 'all',
      loadingDetail: true,
      error: null,
    }));
    try {
      const detail = await getCrmContactDetail(contactId);
      if (seq !== detailRequestSeq) return;
      set({
        contactDetail: detail,
        companyDetail: null,
        dealDetail: null,
        followupDetail: null,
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

  selectDeal: async (dealId) => {
    const seq = ++detailRequestSeq;
    set({
      tab: 'deals',
      selected: { kind: 'deal', id: dealId },
      activityKindFilter: 'all',
      loadingDetail: true,
      error: null,
    });
    try {
      const detail = await getCrmDealDetail(dealId);
      if (seq !== detailRequestSeq) return;
      set({
        dealDetail: detail,
        companyDetail: null,
        contactDetail: null,
        followupDetail: null,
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

  selectFollowup: async (followupId) => {
    const seq = ++detailRequestSeq;
    set({
      tab: 'followups',
      selected: { kind: 'followup', id: followupId },
      loadingDetail: true,
      error: null,
    });
    try {
      const detail = await getCrmFollowupDetail(followupId);
      if (seq !== detailRequestSeq) return;
      set({
        followupDetail: detail,
        companyDetail: null,
        contactDetail: null,
        dealDetail: null,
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

  moveDealToStage: async (dealId, stageId, targetPosition = null, closeReason = null) => {
    const updated = await moveCrmDealStage({
      dealId,
      stageId,
      targetPosition,
      closeReason,
    });
    await Promise.all([get().loadPipeline(false), get().loadFollowups(false)]);
    const sel = get().selected;
    if (sel?.kind === 'deal' && sel.id === dealId) {
      await get().selectDeal(dealId);
    }
    return updated;
  },

  clearSelection: () =>
    set({
      selected: null,
      companyDetail: null,
      contactDetail: null,
      dealDetail: null,
      followupDetail: null,
    }),

  refreshAll: async () => {
    await Promise.all([
      get().loadDirectory(false),
      get().loadPipeline(false),
      get().loadFollowups(false),
      get().loadTestInbox(),
    ]);
    const sel = get().selected;
    if (sel?.kind === 'company') {
      await get().selectCompany(sel.id);
    } else if (sel?.kind === 'contact') {
      await get().selectContact(sel.id);
    } else if (sel?.kind === 'deal') {
      await get().selectDeal(sel.id);
    } else if (sel?.kind === 'followup') {
      await get().selectFollowup(sel.id);
    }
  },

  reset: () =>
    set({
      tab: 'contacts',
      dealsViewMode: 'board',
      dealsViewModeLoaded: false,
      search: '',
      companyFilterId: '',
      consentFilter: '',
      activityKindFilter: 'all',
      companyTimelineContactFilter: 'all',
      dealStageFilter: '',
      dealOutcomeFilter: '',
      dealOwnerFilter: '',
      dealCurrencyFilter: '',
      dealSortBy: 'stage',
      dealSortDir: 'asc',
      companies: [],
      companiesTotal: 0,
      companiesHasMore: false,
      contacts: [],
      contactsTotal: 0,
      contactsHasMore: false,
      stages: [],
      deals: [],
      dealsTotal: 0,
      dealsHasMore: false,
      followupStatusFilter: '',
      followups: [],
      followupsTotal: 0,
      followupsHasMore: false,
      followupDetail: null,
      testInbox: [],
      selected: null,
      companyDetail: null,
      contactDetail: null,
      dealDetail: null,
      loadingList: false,
      loadingDetail: false,
      error: null,
    }),
}));
