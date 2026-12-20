import { create } from 'zustand';
import { formatApiError } from '../lib/api';
import {
  createLibraryFolder,
  deleteLibraryFolder,
  deleteLibraryItem,
  getLibraryItemKnowledgeDetail,
  getLibraryItemPreview,
  getLibraryVersionPreview,
  listLibraryItems,
  renameLibraryFolder,
  replaceBrowserFile,
  restoreLibraryVersion,
  revokeLibraryItemAccess,
  setLibraryItemAccess,
  syncLibrary,
  updateLibraryItem,
  uploadBrowserFile,
  type LibraryAccessFilter,
  type LibraryBotFacet,
  type LibraryCategoryCounts,
  type LibraryDisplayMode,
  type LibraryFileCategory,
  type LibraryFolder,
  type LibraryItem,
  type LibraryItemKnowledgeDetail,
  type LibraryPreview,
  type LibraryQuery,
  type LibraryRecentRange,
  type LibrarySort,
  type LibraryViewFilter,
  type LibraryWorkflowFacet,
  type SetLibraryAccessInput,
} from '../lib/libraryApi';
import { getSetting, setSetting } from '../lib/tauri';

const PAGE_SIZE = 50;
const DISPLAY_MODE_KEY = 'library_view_mode';

const EMPTY_COUNTS: LibraryCategoryCounts = {
  all: 0,
  uploads: 0,
  botOutputs: 0,
  archived: 0,
  sharedKnowledge: 0,
  restricted: 0,
  privateOnly: 0,
  document: 0,
  spreadsheet: 0,
  image: 0,
  code: 0,
  media: 0,
  other: 0,
};

export interface LibraryFiltersState {
  search: string;
  view: LibraryViewFilter;
  accessFilter: LibraryAccessFilter;
  folderId: string | null;
  fileCategory: LibraryFileCategory | 'all';
  botKey: string | null;
  recentRange: LibraryRecentRange;
  workflowKey: string | null;
  sort: LibrarySort;
}

const DEFAULT_FILTERS: LibraryFiltersState = {
  search: '',
  view: 'all',
  accessFilter: 'all',
  folderId: null,
  fileCategory: 'all',
  botKey: null,
  recentRange: 'all',
  workflowKey: null,
  sort: 'updated_desc',
};

interface LibraryStoreState extends LibraryFiltersState {
  items: LibraryItem[];
  totalCount: number;
  hasMore: boolean;
  folders: LibraryFolder[];
  bots: LibraryBotFacet[];
  workflows: LibraryWorkflowFacet[];
  counts: LibraryCategoryCounts;
  displayMode: LibraryDisplayMode;
  displayModeHydrated: boolean;
  selectedItemId: string | null;
  preview: LibraryPreview | null;
  previewLoading: boolean;
  previewError: string | null;
  knowledgeDetail: LibraryItemKnowledgeDetail | null;
  knowledgeLoading: boolean;
  activeVersionNumber: number | null;
  loading: boolean;
  loadingMore: boolean;
  syncing: boolean;
  uploading: boolean;
  error: string | null;
  hasSyncedOnce: boolean;
  querySeq: number;
  previewSeq: number;

  hydrateDisplayMode: () => Promise<void>;
  setDisplayMode: (mode: LibraryDisplayMode) => Promise<void>;
  loadLibrary: (opts?: { syncFirst?: boolean }) => Promise<void>;
  loadMore: () => Promise<void>;
  refreshAndSync: () => Promise<{ newCount: number; indexedCount: number }>;
  setFilter: (patch: Partial<LibraryFiltersState>) => Promise<void>;
  clearFilters: () => Promise<void>;
  selectItem: (id: string | null) => Promise<void>;
  previewVersion: (itemId: string, versionNumber: number | null) => Promise<void>;
  replaceItemFile: (
    itemId: string,
    file: File,
    opts?: { changeNote?: string | null },
  ) => Promise<LibraryItemKnowledgeDetail>;
  restoreVersion: (
    itemId: string,
    versionNumber: number,
    changeNote?: string | null,
  ) => Promise<LibraryItemKnowledgeDetail>;
  updateItemAccess: (input: SetLibraryAccessInput) => Promise<LibraryItemKnowledgeDetail>;
  revokeItemAccess: (itemId: string) => Promise<LibraryItemKnowledgeDetail>;
  uploadFiles: (files: FileList | File[], folderId?: string | null) => Promise<LibraryItem[]>;
  createFolder: (name: string) => Promise<LibraryFolder>;
  renameFolder: (id: string, name: string) => Promise<LibraryFolder>;
  deleteFolder: (id: string) => Promise<void>;
  updateItem: (id: string, patch: { title?: string; folderId?: string | null }) => Promise<LibraryItem>;
  deleteItem: (id: string) => Promise<void>;
  reset: () => void;
}

function buildQuery(state: LibraryFiltersState, offset = 0): LibraryQuery {
  return {
    search: state.search.trim() || undefined,
    view: state.view,
    accessFilter: state.accessFilter !== 'all' ? state.accessFilter : undefined,
    folderId: state.folderId ?? undefined,
    fileCategory: state.fileCategory !== 'all' ? state.fileCategory : undefined,
    botKey: state.botKey ?? undefined,
    recentRange: state.recentRange !== 'all' ? state.recentRange : undefined,
    workflowKey: state.workflowKey ?? undefined,
    sort: state.sort,
    limit: PAGE_SIZE,
    offset,
  };
}

export const useLibraryStore = create<LibraryStoreState>((set, get) => ({
  ...DEFAULT_FILTERS,
  items: [],
  totalCount: 0,
  hasMore: false,
  folders: [],
  bots: [],
  workflows: [],
  counts: EMPTY_COUNTS,
  displayMode: 'grid',
  displayModeHydrated: false,
  selectedItemId: null,
  preview: null,
  previewLoading: false,
  previewError: null,
  knowledgeDetail: null,
  knowledgeLoading: false,
  activeVersionNumber: null,
  loading: false,
  loadingMore: false,
  syncing: false,
  uploading: false,
  error: null,
  hasSyncedOnce: false,
  querySeq: 0,
  previewSeq: 0,

  hydrateDisplayMode: async () => {
    if (get().displayModeHydrated) return;
    try {
      const saved = await getSetting(DISPLAY_MODE_KEY);
      if (saved === 'list' || saved === 'grid') {
        set({ displayMode: saved, displayModeHydrated: true });
      } else {
        set({ displayModeHydrated: true });
      }
    } catch {
      set({ displayModeHydrated: true });
    }
  },

  setDisplayMode: async (mode) => {
    set({ displayMode: mode, displayModeHydrated: true });
    await setSetting(DISPLAY_MODE_KEY, mode);
  },

  loadLibrary: async (opts) => {
    const seq = get().querySeq + 1;
    const shouldSync = opts?.syncFirst ?? !get().hasSyncedOnce;
    set({
      querySeq: seq,
      loading: true,
      syncing: shouldSync ? true : get().syncing,
      error: null,
    });
    try {
      if (shouldSync) {
        await syncLibrary().catch(() => {});
        if (get().querySeq !== seq) return;
        set({ hasSyncedOnce: true, syncing: false });
      }
      const page = await listLibraryItems(buildQuery(get(), 0));
      if (get().querySeq !== seq) return;
      const currentSelected = get().selectedItemId;
      const stillVisible = currentSelected
        ? page.items.some((i) => i.id === currentSelected)
        : false;
      set({
        items: page.items,
        totalCount: page.totalCount,
        hasMore: page.hasMore,
        folders: page.folders,
        bots: page.bots,
        workflows: page.workflows,
        counts: page.counts,
        loading: false,
        syncing: false,
        error: null,
        ...(currentSelected && !stillVisible ? {} : {}),
      });
    } catch (err) {
      if (get().querySeq !== seq) return;
      set({
        loading: false,
        syncing: false,
        error: formatApiError(err),
      });
    }
  },

  loadMore: async () => {
    const state = get();
    if (state.loadingMore || !state.hasMore) return;
    const seq = state.querySeq;
    set({ loadingMore: true });
    try {
      const page = await listLibraryItems(buildQuery(state, state.items.length));
      if (get().querySeq !== seq) return;
      const existingIds = new Set(get().items.map((i) => i.id));
      const nextItems = [...get().items, ...page.items.filter((i) => !existingIds.has(i.id))];
      set({
        items: nextItems,
        totalCount: page.totalCount,
        hasMore: page.hasMore,
        folders: page.folders,
        bots: page.bots,
        workflows: page.workflows,
        counts: page.counts,
        loadingMore: false,
      });
    } catch (err) {
      if (get().querySeq !== seq) return;
      set({ loadingMore: false, error: formatApiError(err) });
    }
  },

  refreshAndSync: async () => {
    set({ syncing: true, error: null });
    try {
      const summary = await syncLibrary();
      set({ hasSyncedOnce: true });
      await get().loadLibrary({ syncFirst: false });
      return { newCount: summary.newCount, indexedCount: summary.indexedCount };
    } finally {
      set({ syncing: false });
    }
  },

  setFilter: async (patch) => {
    set((prev) => ({
      ...prev,
      ...patch,
    }));
    await get().loadLibrary({ syncFirst: false });
  },

  clearFilters: async () => {
    set({ ...DEFAULT_FILTERS });
    await get().loadLibrary({ syncFirst: false });
  },

  selectItem: async (id) => {
    const seq = get().previewSeq + 1;
    if (!id) {
      set({
        selectedItemId: null,
        preview: null,
        previewLoading: false,
        previewError: null,
        knowledgeDetail: null,
        knowledgeLoading: false,
        activeVersionNumber: null,
        previewSeq: seq,
      });
      return;
    }
    set({
      selectedItemId: id,
      preview: null,
      previewLoading: true,
      previewError: null,
      knowledgeDetail: null,
      knowledgeLoading: true,
      activeVersionNumber: null,
      previewSeq: seq,
    });
    try {
      const [preview, detail] = await Promise.all([
        getLibraryItemPreview(id),
        getLibraryItemKnowledgeDetail(id).catch(() => null),
      ]);
      if (get().previewSeq !== seq) return;
      set({
        preview,
        previewLoading: false,
        previewError: null,
        knowledgeDetail: detail,
        knowledgeLoading: false,
        activeVersionNumber: preview.versionNumber ?? detail?.item.currentVersion ?? null,
      });
    } catch (err) {
      if (get().previewSeq !== seq) return;
      set({
        preview: null,
        previewLoading: false,
        previewError: formatApiError(err),
        knowledgeLoading: false,
      });
    }
  },

  previewVersion: async (itemId, versionNumber) => {
    const seq = get().previewSeq + 1;
    set({
      previewLoading: true,
      previewError: null,
      activeVersionNumber: versionNumber,
      previewSeq: seq,
    });
    try {
      const preview =
        versionNumber === null
          ? await getLibraryItemPreview(itemId)
          : await getLibraryVersionPreview(itemId, versionNumber);
      if (get().previewSeq !== seq) return;
      set({
        preview,
        previewLoading: false,
        previewError: null,
        activeVersionNumber: preview.versionNumber ?? versionNumber,
      });
    } catch (err) {
      if (get().previewSeq !== seq) return;
      set({
        previewLoading: false,
        previewError: formatApiError(err),
      });
    }
  },

  replaceItemFile: async (itemId, file, opts) => {
    set({ uploading: true, error: null });
    try {
      const detail = await replaceBrowserFile(itemId, file, {
        changeNote: opts?.changeNote ?? null,
      });
      const preview = await getLibraryItemPreview(itemId);
      set((prev) => ({
        items: prev.items.map((it) => (it.id === itemId ? detail.item : it)),
        knowledgeDetail: prev.selectedItemId === itemId ? detail : prev.knowledgeDetail,
        preview: prev.selectedItemId === itemId ? preview : prev.preview,
        activeVersionNumber:
          prev.selectedItemId === itemId ? detail.item.currentVersion : prev.activeVersionNumber,
      }));
      await get().loadLibrary({ syncFirst: false });
      return detail;
    } finally {
      set({ uploading: false });
    }
  },

  restoreVersion: async (itemId, versionNumber, changeNote) => {
    const detail = await restoreLibraryVersion(itemId, versionNumber, changeNote ?? null);
    const preview = await getLibraryItemPreview(itemId);
    set((prev) => ({
      items: prev.items.map((it) => (it.id === itemId ? detail.item : it)),
      knowledgeDetail: prev.selectedItemId === itemId ? detail : prev.knowledgeDetail,
      preview: prev.selectedItemId === itemId ? preview : prev.preview,
      activeVersionNumber:
        prev.selectedItemId === itemId ? detail.item.currentVersion : prev.activeVersionNumber,
    }));
    await get().loadLibrary({ syncFirst: false });
    return detail;
  },

  updateItemAccess: async (input) => {
    const detail = await setLibraryItemAccess(input);
    set((prev) => ({
      items: prev.items.map((it) => (it.id === input.itemId ? detail.item : it)),
      knowledgeDetail: prev.selectedItemId === input.itemId ? detail : prev.knowledgeDetail,
    }));
    await get().loadLibrary({ syncFirst: false });
    return detail;
  },

  revokeItemAccess: async (itemId) => {
    const detail = await revokeLibraryItemAccess(itemId);
    set((prev) => ({
      items: prev.items.map((it) => (it.id === itemId ? detail.item : it)),
      knowledgeDetail: prev.selectedItemId === itemId ? detail : prev.knowledgeDetail,
    }));
    await get().loadLibrary({ syncFirst: false });
    return detail;
  },

  uploadFiles: async (files, folderId) => {
    const list = Array.from(files);
    if (list.length === 0) return [];
    set({ uploading: true, error: null });
    const uploaded: LibraryItem[] = [];
    try {
      const targetFolder =
        folderId !== undefined
          ? folderId
          : get().folderId && get().folderId !== '__unfiled__'
            ? get().folderId
            : null;
      for (const file of list) {
        const item = await uploadBrowserFile(file, { folderId: targetFolder });
        uploaded.push(item);
      }
      await get().loadLibrary({ syncFirst: false });
      return uploaded;
    } finally {
      set({ uploading: false });
    }
  },

  createFolder: async (name) => {
    const folder = await createLibraryFolder(name, null);
    await get().loadLibrary({ syncFirst: false });
    return folder;
  },

  renameFolder: async (id, name) => {
    const folder = await renameLibraryFolder(id, name);
    await get().loadLibrary({ syncFirst: false });
    return folder;
  },

  deleteFolder: async (id) => {
    await deleteLibraryFolder(id);
    if (get().folderId === id) {
      set({ folderId: null, view: 'all' });
    }
    await get().loadLibrary({ syncFirst: false });
  },

  updateItem: async (id, patch) => {
    const updated = await updateLibraryItem({ id, ...patch });
    set((prev) => ({
      items: prev.items.map((item) => (item.id === id ? updated : item)),
    }));
    await get().loadLibrary({ syncFirst: false });
    return updated;
  },

  deleteItem: async (id) => {
    await deleteLibraryItem(id);
    if (get().selectedItemId === id) {
      set({
        selectedItemId: null,
        preview: null,
        previewLoading: false,
        previewError: null,
        knowledgeDetail: null,
        knowledgeLoading: false,
        activeVersionNumber: null,
      });
    }
    await get().loadLibrary({ syncFirst: false });
  },

  reset: () => {
    set({
      ...DEFAULT_FILTERS,
      items: [],
      totalCount: 0,
      hasMore: false,
      folders: [],
      bots: [],
      workflows: [],
      counts: EMPTY_COUNTS,
      displayMode: 'grid',
      displayModeHydrated: false,
      selectedItemId: null,
      preview: null,
      previewLoading: false,
      previewError: null,
      knowledgeDetail: null,
      knowledgeLoading: false,
      activeVersionNumber: null,
      loading: false,
      loadingMore: false,
      syncing: false,
      uploading: false,
      error: null,
      hasSyncedOnce: false,
      querySeq: 0,
      previewSeq: 0,
    });
  },
}));
