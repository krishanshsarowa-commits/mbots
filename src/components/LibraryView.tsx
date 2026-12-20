import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactElement,
} from 'react';
import {
  Archive,
  Bot,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  fileCategoryLabel,
  formatFileSize,
  subscribeLibraryChanged,
  type LibraryFileCategory,
  type LibraryFolder,
  type LibraryItem,
  type LibraryRecentRange,
  type LibrarySort,
  type LibraryViewFilter,
} from '../lib/libraryApi';
import { formatRelativeTime } from '../lib/starterPrompts';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useLibraryStore } from '../stores/libraryStore';
import { useToastStore } from '../stores/toastStore';
import {
  Avatar,
  Button,
  DotText,
  IconButton,
  IndustrialBackdrop,
  Input,
  Modal,
  cn,
} from '../ui';
import type { OriginatingChatResult } from './LibraryPreviewPane';

const LibraryPreviewPane = lazy(() =>
  import('./LibraryPreviewPane').then((m) => ({ default: m.LibraryPreviewPane })),
);

export interface LibraryViewProps {
  onClose?: () => void;
  onOpenOriginatingChat: (item: LibraryItem) => Promise<OriginatingChatResult>;
  initialItemId?: string | null;
  onConsumedInitialItem?: () => void;
}

const FILE_CATEGORIES: Array<LibraryFileCategory | 'all'> = [
  'all',
  'document',
  'spreadsheet',
  'image',
  'code',
  'media',
  'other',
];

function CategoryGlyph({
  category,
  className = 'h-4 w-4',
}: {
  category: LibraryFileCategory;
  className?: string;
}) {
  switch (category) {
    case 'spreadsheet':
      return <FileSpreadsheet className={className} aria-hidden="true" />;
    case 'image':
      return <ImageIcon className={className} aria-hidden="true" />;
    case 'code':
      return <FileCode2 className={className} aria-hidden="true" />;
    case 'media':
      return <Film className={className} aria-hidden="true" />;
    default:
      return <FileText className={className} aria-hidden="true" />;
  }
}

export function LibraryView({
  onClose,
  onOpenOriginatingChat,
  initialItemId,
  onConsumedInitialItem,
}: LibraryViewProps): ReactElement {
  const items = useLibraryStore((s) => s.items);
  const totalCount = useLibraryStore((s) => s.totalCount);
  const hasMore = useLibraryStore((s) => s.hasMore);
  const folders = useLibraryStore((s) => s.folders);
  const bots = useLibraryStore((s) => s.bots);
  const workflows = useLibraryStore((s) => s.workflows);
  const counts = useLibraryStore((s) => s.counts);

  const search = useLibraryStore((s) => s.search);
  const view = useLibraryStore((s) => s.view);
  const folderId = useLibraryStore((s) => s.folderId);
  const fileCategory = useLibraryStore((s) => s.fileCategory);
  const botKey = useLibraryStore((s) => s.botKey);
  const recentRange = useLibraryStore((s) => s.recentRange);
  const workflowKey = useLibraryStore((s) => s.workflowKey);
  const sort = useLibraryStore((s) => s.sort);

  const displayMode = useLibraryStore((s) => s.displayMode);
  const selectedItemId = useLibraryStore((s) => s.selectedItemId);
  const preview = useLibraryStore((s) => s.preview);
  const previewLoading = useLibraryStore((s) => s.previewLoading);
  const previewError = useLibraryStore((s) => s.previewError);
  const knowledgeDetail = useLibraryStore((s) => s.knowledgeDetail);
  const knowledgeLoading = useLibraryStore((s) => s.knowledgeLoading);
  const loading = useLibraryStore((s) => s.loading);
  const loadingMore = useLibraryStore((s) => s.loadingMore);
  const syncing = useLibraryStore((s) => s.syncing);
  const uploading = useLibraryStore((s) => s.uploading);
  const error = useLibraryStore((s) => s.error);

  const hydrateDisplayMode = useLibraryStore((s) => s.hydrateDisplayMode);
  const setDisplayMode = useLibraryStore((s) => s.setDisplayMode);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const loadMore = useLibraryStore((s) => s.loadMore);
  const refreshAndSync = useLibraryStore((s) => s.refreshAndSync);
  const setFilter = useLibraryStore((s) => s.setFilter);
  const clearFilters = useLibraryStore((s) => s.clearFilters);
  const selectItem = useLibraryStore((s) => s.selectItem);
  const previewVersion = useLibraryStore((s) => s.previewVersion);
  const replaceItemFile = useLibraryStore((s) => s.replaceItemFile);
  const restoreVersion = useLibraryStore((s) => s.restoreVersion);
  const updateItemAccess = useLibraryStore((s) => s.updateItemAccess);
  const revokeItemAccess = useLibraryStore((s) => s.revokeItemAccess);
  const uploadFiles = useLibraryStore((s) => s.uploadFiles);
  const createFolder = useLibraryStore((s) => s.createFolder);
  const renameFolder = useLibraryStore((s) => s.renameFolder);
  const deleteFolder = useLibraryStore((s) => s.deleteFolder);
  const updateItem = useLibraryStore((s) => s.updateItem);
  const deleteItem = useLibraryStore((s) => s.deleteItem);

  const showToast = useToastStore((s) => s.showToast);

  const [railOpen, setRailOpen] = useState(true);
  const [searchInput, setSearchInput] = useState(search);
  const [draggingOver, setDraggingOver] = useState(false);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [renamingFolder, setRenamingFolder] = useState<LibraryFolder | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');
  const [savingFolderRename, setSavingFolderRename] = useState(false);

  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<LibraryFolder | null>(null);
  const [deletingFolder, setDeletingFolder] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    void hydrateDisplayMode();
    void loadLibrary();
    const unsub = subscribeLibraryChanged(() => {
      void loadLibrary({ syncFirst: false });
    });
    return unsub;
  }, [hydrateDisplayMode, loadLibrary]);

  useEffect(() => {
    if (!initialItemId) return;
    const state = useLibraryStore.getState();
    const hasFilters = Boolean(
      state.search.trim() ||
        state.view !== 'all' ||
        state.folderId !== null ||
        state.fileCategory !== 'all' ||
        state.botKey !== null ||
        state.recentRange !== 'all' ||
        state.workflowKey !== null,
    );
    const ensureSelected = async () => {
      if (hasFilters) {
        await clearFilters();
      }
      await selectItem(initialItemId);
    };
    void ensureSelected();
    onConsumedInitialItem?.();
  }, [clearFilters, initialItemId, onConsumedInitialItem, selectItem]);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchInput !== useLibraryStore.getState().search) {
        void setFilter({ search: searchInput });
      }
    }, 140);
    return () => window.clearTimeout(timer);
  }, [searchInput, setFilter]);

  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedItemId || newFolderOpen || renamingFolder || confirmDeleteFolder) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmDeleteFolder, newFolderOpen, onClose, renamingFolder, selectedItemId]);

  const selectedItem = useMemo(() => {
    if (!selectedItemId) return null;
    const found = items.find((i) => i.id === selectedItemId);
    if (found) return found;
    if (knowledgeDetail?.item.id === selectedItemId) return knowledgeDetail.item;
    return null;
  }, [items, knowledgeDetail, selectedItemId]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      view !== 'all' ||
      folderId !== null ||
      fileCategory !== 'all' ||
      botKey !== null ||
      recentRange !== 'all' ||
      workflowKey !== null,
  );

  const handleUploadSelectedFiles = useCallback(
    async (files: FileList | File[]) => {
      try {
        const created = await uploadFiles(files);
        if (created.length === 1) {
          showToast(`Uploaded “${created[0]!.title}” to Library.`);
          void selectItem(created[0]!.id);
        } else if (created.length > 1) {
          showToast(`Uploaded ${created.length} files to Library.`);
        }
      } catch (err) {
        showToast(formatApiError(err));
      }
    },
    [selectItem, showToast, uploadFiles],
  );

  const handleDragEnter = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (e.dataTransfer?.types?.includes('Files')) {
      setDraggingOver(true);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDraggingOver(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDraggingOver(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void handleUploadSelectedFiles(e.dataTransfer.files);
    }
  };

  const handleRefresh = async () => {
    try {
      const summary = await refreshAndSync();
      showToast(
        summary.newCount > 0
          ? `Library refreshed · ${summary.newCount} new deliverable${summary.newCount === 1 ? '' : 's'} indexed.`
          : 'Library is up to date.',
      );
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    setCreatingFolder(true);
    try {
      const folder = await createFolder(clean);
      setNewFolderName('');
      setNewFolderOpen(false);
      await setFilter({ view: 'folder', folderId: folder.id });
      showToast(`Created folder “${folder.name}”.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleRenameFolder = async () => {
    if (!renamingFolder) return;
    const clean = renameFolderDraft.trim();
    if (!clean) return;
    setSavingFolderRename(true);
    try {
      const updated = await renameFolder(renamingFolder.id, clean);
      setRenamingFolder(null);
      showToast(`Renamed folder to “${updated.name}”.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingFolderRename(false);
    }
  };

  const handleDeleteFolder = async () => {
    if (!confirmDeleteFolder) return;
    setDeletingFolder(true);
    try {
      const name = confirmDeleteFolder.name;
      await deleteFolder(confirmDeleteFolder.id);
      setConfirmDeleteFolder(null);
      showToast(`Deleted folder “${name}”. Files remain safe in Library.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setDeletingFolder(false);
    }
  };

  const selectView = (nextView: LibraryViewFilter, nextFolderId: string | null = null) => {
    void setFilter({ view: nextView, folderId: nextFolderId });
  };

  const navItems: Array<{
    id: LibraryViewFilter;
    label: string;
    count: number;
    icon: ReactElement;
  }> = [
    {
      id: 'all',
      label: 'All files',
      count: counts.all,
      icon: <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'uploads',
      label: 'Uploads',
      count: counts.uploads,
      icon: <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'bot_outputs',
      label: 'Bot outputs',
      count: counts.botOutputs,
      icon: <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'archived',
      label: 'Archived bots',
      count: counts.archived,
      icon: <Archive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'shared',
      label: 'Shared knowledge',
      count: counts.sharedKnowledge,
      icon: <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
    {
      id: 'restricted',
      label: 'Restricted',
      count: counts.restricted,
      icon: <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    },
  ];

  return (
    <main
      aria-label="Library workspace"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 h-full flex flex-col bg-canvas text-fg-primary overflow-hidden"
    >
      <IndustrialBackdrop />

      {/* Drag & drop overlay */}
      {draggingOver ? (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-fg-primary bg-surface/95 backdrop-blur-sm"
        >
          <Upload className="h-7 w-7 text-fg-primary" aria-hidden="true" />
          <p className="text-sm font-semibold text-fg-primary">Drop files to upload to Library</p>
          <p className="text-xs text-fg-secondary">
            Stored locally in your workspace · up to 50 MB per file
          </p>
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-label="Upload files to Library"
        data-testid="library-file-input"
        className="sr-only"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadSelectedFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Top Header */}
      <header className="relative z-10 shrink-0 flex flex-wrap items-center justify-between gap-2.5 px-4 min-[900px]:px-6 py-3.5 border-b border-border-subtle bg-surface/90 backdrop-blur-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <IconButton
            aria-label={railOpen ? 'Hide folders sidebar' : 'Show folders sidebar'}
            aria-expanded={railOpen}
            title={railOpen ? 'Hide folders sidebar' : 'Show folders sidebar'}
            size="sm"
            onClick={() => setRailOpen((v) => !v)}
          >
            {railOpen ? (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            )}
          </IconButton>

          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="flex items-center">
                <DotText text="LIBRARY" label="Library" height={17} className="text-fg-primary" />
              </h1>
              <span className="rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[11px] font-medium text-fg-secondary">
                {counts.all} {counts.all === 1 ? 'file' : 'files'}
              </span>
            </div>
            <p className="hidden min-[720px]:block text-xs text-fg-muted truncate">
              Uploads and team deliverables stored locally on your machine.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Grid / List segmented switch */}
          <div
            role="group"
            aria-label="Library view mode"
            className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
          >
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={displayMode === 'grid'}
              onClick={() => void setDisplayMode('grid')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                displayMode === 'grid'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden min-[640px]:inline">Grid</span>
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={displayMode === 'list'}
              onClick={() => void setDisplayMode('list')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                displayMode === 'list'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden min-[640px]:inline">List</span>
            </button>
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={syncing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', syncing && 'motion-safe:animate-spin')}
              aria-hidden="true"
            />
            <span className="hidden min-[640px]:inline">Refresh</span>
          </Button>

          <Button
            variant="action"
            size="sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{uploading ? 'Uploading…' : 'Upload'}</span>
          </Button>
        </div>
      </header>

      {/* Main Split Area */}
      <div className="relative z-10 flex-1 min-h-0 flex overflow-hidden">
        {/* Left Views & Folders Rail */}
        {railOpen ? (
          <aside
            aria-label="Library folders and views"
            className="w-[172px] min-[900px]:w-[220px] shrink-0 h-full border-r border-border-subtle bg-sidebar/95 flex flex-col min-h-0 overflow-y-auto px-2.5 py-3 space-y-4"
          >
            <div className="space-y-0.5">
              <p className="px-2 pb-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-fg-muted">
                Views
              </p>
              {navItems.map((nav) => {
                const active = view === nav.id && folderId === null;
                return (
                  <button
                    key={nav.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectView(nav.id, null)}
                    className={cn(
                      'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast',
                      active
                        ? 'bg-accent text-accent-fg font-semibold'
                        : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                    )}
                  >
                    <span className="flex items-center gap-2 min-w-0 truncate">
                      {nav.icon}
                      <span className="truncate">{nav.label}</span>
                    </span>
                    <span
                      className={cn(
                        'font-mono text-[10px] shrink-0',
                        active ? 'text-accent-fg/80' : 'text-fg-muted',
                      )}
                    >
                      {nav.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between px-2">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-fg-muted">
                  Folders
                </p>
                <IconButton
                  aria-label="New folder"
                  title="New folder"
                  size="sm"
                  onClick={() => setNewFolderOpen(true)}
                >
                  <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </div>

              {folders.length === 0 ? (
                <p className="px-2 py-1 text-2xs text-fg-muted leading-relaxed">
                  Group proposals, sheets, and assets into local folders.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {folders.map((folder) => {
                    const active = folderId === folder.id;
                    return (
                      <li key={folder.id} className="group relative flex items-center">
                        <button
                          type="button"
                          aria-current={active ? 'page' : undefined}
                          onClick={() => selectView('folder', folder.id)}
                          className={cn(
                            'flex-1 min-w-0 flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-fast',
                            active
                              ? 'bg-accent text-accent-fg font-semibold'
                              : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                          )}
                        >
                          <span className="flex items-center gap-1.5 min-w-0 truncate">
                            <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{folder.name}</span>
                          </span>
                          <span
                            className={cn(
                              'font-mono text-[10px] shrink-0 transition-opacity duration-fast group-hover:opacity-0 group-focus-within:opacity-0',
                              active ? 'text-accent-fg/80' : 'text-fg-muted',
                            )}
                          >
                            {folder.itemCount}
                          </span>
                        </button>
                        <div className="absolute right-1 flex items-center gap-0.5 rounded-md bg-sidebar/95 px-0.5 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity duration-fast">
                          <IconButton
                            aria-label={`Rename folder ${folder.name}`}
                            title="Rename folder"
                            size="sm"
                            className="h-6 w-6"
                            onClick={() => {
                              setRenamingFolder(folder);
                              setRenameFolderDraft(folder.name);
                            }}
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                          </IconButton>
                          <IconButton
                            aria-label={`Delete folder ${folder.name}`}
                            title="Delete folder"
                            size="sm"
                            className="h-6 w-6"
                            onClick={() => setConfirmDeleteFolder(folder)}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </IconButton>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        ) : null}

        {/* Center Search, Filters & Results */}
        <section
          aria-label="Library files"
          className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
        >
          {/* Search & Multi-Facet Filter Bar */}
          <div className="shrink-0 px-4 min-[900px]:px-5 py-3 border-b border-border-subtle bg-surface/80 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[160px]">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-fg-muted"
                  aria-hidden="true"
                />
                <Input
                  aria-label="Search library"
                  placeholder="Search files, snippets, bots, folders, or workflows…"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="h-8 pl-8 pr-8 text-xs"
                />
                {searchInput ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchInput('');
                      void setFilter({ search: '' });
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-fg-muted hover:text-fg-primary"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <select
                aria-label="Filter by file type"
                value={fileCategory}
                onChange={(e) =>
                  void setFilter({ fileCategory: e.target.value as LibraryFileCategory | 'all' })
                }
                className="h-8 rounded-lg border border-border-strong bg-surface px-2.5 text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus"
              >
                {FILE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {fileCategoryLabel(cat)}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by bot"
                value={botKey ?? 'all'}
                onChange={(e) =>
                  void setFilter({ botKey: e.target.value === 'all' ? null : e.target.value })
                }
                className="h-8 max-w-[190px] rounded-lg border border-border-strong bg-surface px-2.5 text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus"
              >
                <option value="all">All creators</option>
                <option value="__owner__">Uploaded by you</option>
                {bots.map((bot) => (
                  <option key={bot.key} value={bot.key}>
                    {bot.archived ? `${bot.name} (Archived)` : bot.name} ({bot.itemCount})
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by recent activity"
                value={recentRange}
                onChange={(e) =>
                  void setFilter({ recentRange: e.target.value as LibraryRecentRange })
                }
                className="h-8 rounded-lg border border-border-strong bg-surface px-2.5 text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus"
              >
                <option value="all">Any time</option>
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
              </select>

              <select
                aria-label="Filter by workflow or schedule"
                value={workflowKey ?? 'all'}
                onChange={(e) =>
                  void setFilter({
                    workflowKey: e.target.value === 'all' ? null : e.target.value,
                  })
                }
                className="h-8 max-w-[200px] rounded-lg border border-border-strong bg-surface px-2.5 text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus"
              >
                <option value="all">All workflows</option>
                {workflows.map((wf) => (
                  <option key={wf.key} value={wf.key}>
                    {wf.label} ({wf.itemCount})
                  </option>
                ))}
              </select>

              <select
                aria-label="Sort files"
                value={sort}
                onChange={(e) => void setFilter({ sort: e.target.value as LibrarySort })}
                className="h-8 rounded-lg border border-border-strong bg-surface px-2.5 text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus"
              >
                <option value="updated_desc">Recently updated</option>
                <option value="name_asc">Name (A–Z)</option>
                <option value="size_desc">Largest first</option>
              </select>

              {hasActiveFilters ? (
                <Button variant="ghost" size="sm" onClick={() => void clearFilters()}>
                  Clear filters
                </Button>
              ) : null}
            </div>
          </div>

          {/* Results Area */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 min-[900px]:px-5 py-4">
            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-danger-border bg-danger-subtle px-4 py-3 text-xs text-danger-ink"
              >
                {error}
              </div>
            ) : loading && items.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-fg-muted">
                <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                <span>Loading Library…</span>
              </div>
            ) : items.length === 0 ? (
              <div className="mx-auto max-w-[440px] py-14 text-center space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-border-subtle bg-surface text-fg-secondary">
                  {hasActiveFilters ? (
                    <Search className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Folder className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <h2 className="text-sm font-semibold text-fg-primary">
                  {hasActiveFilters
                    ? 'No matching files in Library'
                    : 'Your team Library is ready'}
                </h2>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {hasActiveFilters
                    ? 'Try clearing one of your filters or searching by filename, content, bot, or workflow.'
                    : 'Upload spreadsheets, briefs, or brand images here — and save bot deliverables from Chat or Morning Briefing to find and preview them anytime.'}
                </p>
                <div className="flex justify-center gap-2 pt-1">
                  {hasActiveFilters ? (
                    <Button variant="secondary" size="sm" onClick={() => void clearFilters()}>
                      Clear filters
                    </Button>
                  ) : (
                    <Button
                      variant="action"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Upload your first file</span>
                    </Button>
                  )}
                </div>
              </div>
            ) : displayMode === 'grid' ? (
              <div
                data-testid="library-grid"
                className={cn(
                  'grid gap-3',
                  selectedItem
                    ? 'grid-cols-1 min-[1340px]:grid-cols-2'
                    : 'grid-cols-1 min-[640px]:grid-cols-2 min-[1180px]:grid-cols-3',
                )}
              >
                {items.map((item) => {
                  const isSelected = item.id === selectedItemId;
                  const creator =
                    item.sourceKind === 'upload'
                      ? 'You'
                      : (item.minionNameSnapshot ?? 'Bot');
                  const wfLabel = item.workflowNameSnapshot ?? item.automationNameSnapshot;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-library-item={item.id}
                      aria-pressed={isSelected}
                      onClick={() => void selectItem(item.id)}
                      className={cn(
                        'group text-left rounded-xl border p-3.5 flex flex-col gap-2.5 transition-colors duration-fast min-w-0',
                        isSelected
                          ? 'bg-surface border-fg-primary shadow-sm ring-1 ring-fg-primary/20'
                          : 'bg-surface border-border-subtle hover:border-border-strong hover:bg-surface-2/60 shadow-xs',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                            <CategoryGlyph category={item.fileCategory} className="h-3 w-3" />
                            <span>{item.ext || item.fileCategory}</span>
                          </span>
                          {(item.currentVersion ?? 1) > 1 ? (
                            <span className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-fg-primary">
                              v{item.currentVersion}
                            </span>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {item.knowledgeScope === 'selected' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-fg-primary px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-canvas max-w-[120px] truncate">
                              <ShieldCheck className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">
                                {item.grants.length === 1
                                  ? `${item.grants[0]!.targetName} only`
                                  : item.grants.length > 1
                                    ? `${item.grants[0]!.targetName} +${item.grants.length - 1}`
                                    : 'Restricted'}
                              </span>
                            </span>
                          ) : item.knowledgeScope === 'team' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-fg-primary">
                              <Users className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                              <span>All bots</span>
                            </span>
                          ) : item.requiresIsolation ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-fg-secondary">
                              <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                              <span>Protected</span>
                            </span>
                          ) : null}
                          {item.minionArchived ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-fg-secondary">
                              <Archive className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Archived</span>
                            </span>
                          ) : null}
                          {item.folderName ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-secondary max-w-[110px] truncate">
                              <Folder className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{item.folderName}</span>
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="min-w-0 space-y-1 flex-1">
                        <h3 className="text-sm font-semibold text-fg-primary truncate">
                          {item.title}
                        </h3>
                        <p className="font-mono text-[11px] text-fg-muted truncate">
                          {item.filename} · {formatFileSize(item.byteSize)}
                        </p>
                        {item.snippet ? (
                          <p className="text-xs text-fg-secondary line-clamp-2 leading-relaxed pt-0.5">
                            {item.snippet}
                          </p>
                        ) : null}
                      </div>

                      <div className="pt-2 border-t border-border-subtle flex items-center justify-between gap-2 text-[11px] text-fg-muted">
                        <span className="flex items-center gap-1.5 min-w-0 truncate">
                          {item.minionCharacterId && item.minionPaletteId ? (
                            <Avatar
                              characterId={item.minionCharacterId as MinionCharacterId}
                              paletteId={item.minionPaletteId as MinionPaletteId}
                              size="xs"
                              name={creator}
                              staticFace
                            />
                          ) : null}
                          <span className="truncate font-medium text-fg-secondary">
                            {creator}
                          </span>
                          {wfLabel ? (
                            <span
                              className="inline-flex items-center gap-0.5 truncate text-fg-muted"
                              title={wfLabel}
                            >
                              · <Workflow className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                              <span className="truncate max-w-[90px]">{wfLabel}</span>
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 font-mono text-[10px]">
                          {formatRelativeTime(item.modifiedAt) || 'Now'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                data-testid="library-list"
                className="rounded-xl border border-border-subtle bg-surface overflow-hidden"
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-2 font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        File
                      </th>
                      <th
                        scope="col"
                        className="hidden min-[680px]:table-cell px-3 py-2.5 font-semibold"
                      >
                        Creator
                      </th>
                      <th
                        scope="col"
                        className="hidden min-[900px]:table-cell px-3 py-2.5 font-semibold"
                      >
                        Folder
                      </th>
                      <th
                        scope="col"
                        className="hidden min-[1060px]:table-cell px-3 py-2.5 font-semibold"
                      >
                        Workflow
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-right">
                        Size
                      </th>
                      <th
                        scope="col"
                        className="hidden min-[580px]:table-cell px-3 py-2.5 font-semibold text-right"
                      >
                        Updated
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => {
                      const isSelected = item.id === selectedItemId;
                      const creator =
                        item.sourceKind === 'upload'
                          ? 'You'
                          : (item.minionNameSnapshot ?? 'Bot');
                      const wfLabel = item.workflowNameSnapshot ?? item.automationNameSnapshot;
                      return (
                        <tr
                          key={item.id}
                          data-library-item={item.id}
                          onClick={() => void selectItem(item.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void selectItem(item.id);
                            }
                          }}
                          tabIndex={0}
                          aria-selected={isSelected}
                          className={cn(
                            'cursor-pointer border-b border-border-subtle last:border-b-0 transition-colors duration-fast focus:outline-none focus:bg-hover',
                            isSelected ? 'bg-surface-2 font-medium' : 'hover:bg-hover/60',
                          )}
                        >
                          <td className="px-3 py-2.5 min-w-0">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface-2 text-fg-secondary">
                                <CategoryGlyph category={item.fileCategory} className="h-3.5 w-3.5" />
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-semibold text-fg-primary truncate max-w-[220px] min-[900px]:max-w-[280px]">
                                    {item.title}
                                  </span>
                                  {(item.currentVersion ?? 1) > 1 ? (
                                    <span className="shrink-0 rounded-full border border-border-strong bg-surface-2 px-1.5 py-px font-mono text-[9.5px] font-semibold text-fg-primary">
                                      v{item.currentVersion}
                                    </span>
                                  ) : null}
                                  {item.knowledgeScope === 'selected' ? (
                                    <span className="shrink-0 rounded-full bg-fg-primary px-1.5 py-px font-mono text-[9.5px] font-semibold text-canvas">
                                      {item.grants[0]?.targetName
                                        ? `${item.grants[0].targetName} only`
                                        : 'Restricted'}
                                    </span>
                                  ) : item.knowledgeScope === 'team' ? (
                                    <span className="shrink-0 rounded-full border border-border-strong bg-surface-2 px-1.5 py-px font-mono text-[9.5px] text-fg-primary">
                                      All bots
                                    </span>
                                  ) : null}
                                </div>
                                <div className="font-mono text-[10.5px] text-fg-muted truncate max-w-[240px]">
                                  {item.filename}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="hidden min-[680px]:table-cell px-3 py-2.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 text-fg-secondary">
                              <span>{creator}</span>
                              {item.minionArchived ? (
                                <span className="rounded-full border border-border-strong bg-surface-2 px-1.5 py-px font-mono text-[9.5px] uppercase">
                                  Archived
                                </span>
                              ) : null}
                            </span>
                          </td>
                          <td className="hidden min-[900px]:table-cell px-3 py-2.5 text-fg-secondary whitespace-nowrap">
                            {item.folderName ?? <span className="text-fg-muted">Unfiled</span>}
                          </td>
                          <td className="hidden min-[1060px]:table-cell px-3 py-2.5 text-fg-secondary max-w-[160px] truncate">
                            {wfLabel ?? <span className="text-fg-muted">—</span>}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[11px] text-fg-secondary whitespace-nowrap">
                            {formatFileSize(item.byteSize)}
                          </td>
                          <td className="hidden min-[580px]:table-cell px-3 py-2.5 text-right font-mono text-[11px] text-fg-muted whitespace-nowrap">
                            {formatRelativeTime(item.modifiedAt) || 'Now'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {hasMore ? (
              <div className="pt-4 flex items-center justify-center gap-3">
                <span className="font-mono text-[11px] text-fg-muted">
                  Showing {items.length} of {totalCount}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </Button>
              </div>
            ) : null}
          </div>
        </section>

        {/* Lazy-loaded Preview Pane */}
        {selectedItem ? (
          <>
            <button
              type="button"
              aria-label="Dismiss preview overlay"
              onClick={() => void selectItem(null)}
              className="min-[1040px]:hidden fixed inset-0 z-20 bg-black/25"
            />
            <Suspense
              fallback={
                <div className="w-[440px] shrink-0 border-l border-border-subtle bg-surface flex items-center justify-center text-xs text-fg-muted">
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                </div>
              }
            >
              <LibraryPreviewPane
                item={selectedItem}
                preview={preview}
                loading={previewLoading}
                error={previewError}
                folders={folders}
                knowledgeDetail={knowledgeDetail}
                knowledgeLoading={knowledgeLoading}
                onClose={() => void selectItem(null)}
                onUpdateItem={async (id, patch) => {
                  await updateItem(id, patch);
                }}
                onDeleteItem={deleteItem}
                onOpenOriginatingChat={onOpenOriginatingChat}
                onPreviewVersion={previewVersion}
                onReplaceFile={async (itemId, file, opts) => {
                  await replaceItemFile(itemId, file, opts);
                }}
                onRestoreVersion={async (itemId, verNum) => {
                  await restoreVersion(itemId, verNum);
                }}
                onUpdateAccess={async (input) => {
                  await updateItemAccess(input);
                }}
                onRevokeAccess={async (itemId) => {
                  await revokeItemAccess(itemId);
                }}
              />
            </Suspense>
          </>
        ) : null}
      </div>

      {/* Create Folder Modal */}
      <Modal
        open={newFolderOpen}
        onClose={() => {
          setNewFolderOpen(false);
          setNewFolderName('');
        }}
        title="New Library folder"
        size="sm"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreateFolder();
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="new-library-folder-input" className="text-xs font-semibold text-fg-secondary">
              Folder name
            </label>
            <Input
              id="new-library-folder-input"
              placeholder="e.g. Client Proposals, Finance Sheets"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              maxLength={80}
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setNewFolderOpen(false);
                setNewFolderName('');
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!newFolderName.trim() || creatingFolder}
            >
              {creatingFolder ? 'Creating…' : 'Create folder'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rename Folder Modal */}
      <Modal
        open={Boolean(renamingFolder)}
        onClose={() => setRenamingFolder(null)}
        title="Rename folder"
        size="sm"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleRenameFolder();
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="rename-library-folder-input" className="text-xs font-semibold text-fg-secondary">
              Folder name
            </label>
            <Input
              id="rename-library-folder-input"
              value={renameFolderDraft}
              onChange={(e) => setRenameFolderDraft(e.target.value)}
              maxLength={80}
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRenamingFolder(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!renameFolderDraft.trim() || savingFolderRename}
            >
              {savingFolderRename ? 'Saving…' : 'Save name'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Folder Modal */}
      <Modal
        open={Boolean(confirmDeleteFolder)}
        onClose={() => setConfirmDeleteFolder(null)}
        title="Delete folder?"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-fg-secondary leading-relaxed">
            Deleting “{confirmDeleteFolder?.name}” removes the folder grouping only. All files inside stay safe in Library as Unfiled.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setConfirmDeleteFolder(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deletingFolder}
              onClick={() => void handleDeleteFolder()}
            >
              {deletingFolder ? 'Deleting…' : 'Delete folder'}
            </Button>
          </div>
        </div>
      </Modal>
    </main>
  );
}
