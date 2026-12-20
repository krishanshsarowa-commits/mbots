import { create } from 'zustand';
import { formatApiError } from '../lib/api';
import {
  createLibraryFolder,
  deleteLibraryFolder,
  deleteLibraryItem,
  getLibraryItemPreview,
  listLibraryItems,
  renameLibraryFolder,
  syncLibrary,
  updateLibraryItem,
  uploadBrowserFile,
  type LibraryBotFacet,
  type LibraryCategoryCounts,
  type LibraryDisplayMode,
  type LibraryFileCategory,
  type LibraryFolder,
  type LibraryItem,
  type LibraryPreview,
  type LibraryQuery,
  type LibraryRecentRange,
  type LibrarySort,
  type LibraryViewFilter,
  type LibraryWorkflowFacet,
} from '../lib/libraryApi';
import { getSetting, setSetting } from '../lib/tauri';

const PAGE_SIZE = 50;
const DISPLAY_MODE_KEY = 'library_view_mode';

const EMPTY_COUNTS: LibraryCategoryCounts = {
  all: 0,
  uploads: 0,
  botOutputs: 0,
  archived: 0,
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
        previewSeq: seq,
      });
      return;
    }
    set({
      selectedItemId: id,
      preview: null,
      previewLoading: true,
      previewError: null,
      previewSeq: seq,
    });
    try {
      const preview = await getLibraryItemPreview(id);
      if (get().previewSeq !== seq) return;
      set({ preview, previewLoading: false, previewError: null });
    } catch (err) {
      if (get().previewSeq !== seq) return;
      set({
        preview: null,
        previewLoading: false,
        previewError: formatApiError(err),
      });
    }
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
      set({ selectedItemId: null, preview: null, previewLoading: false, previewError: null });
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
