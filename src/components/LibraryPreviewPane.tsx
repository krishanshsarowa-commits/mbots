import { lazy, Suspense, useEffect, useRef, useState, type ReactElement } from 'react';
import {
  AlertCircle,
  Archive,
  Check,
  Code2,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderOpen,
  History,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  RotateCcw,
  Shield,
  ShieldAlert,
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
  formatAccessSummary,
  formatFileSize,
  openLibraryItemExternal,
  openLibraryItemFolder,
  type LibraryFolder,
  type LibraryItem,
  type LibraryItemKnowledgeDetail,
  type LibraryKnowledgeScope,
  type LibraryPreview,
  type SetLibraryAccessInput,
} from '../lib/libraryApi';
import { formatRelativeTime } from '../lib/starterPrompts';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
import { useMinionsStore } from '../stores/minionsStore';
import { useRolesStore } from '../stores/rolesStore';
import { useToastStore } from '../stores/toastStore';
import { Avatar, Button, IconButton, Input, Modal, isTopOverlayLayer, registerOverlayLayer, cn } from '../ui';

const MarkdownContent = lazy(() =>
  import('./MarkdownContent').then((m) => ({ default: m.MarkdownContent })),
);

export interface OriginatingChatResult {
  ok: boolean;
  message?: string;
}

export interface LibraryPreviewPaneProps {
  item: LibraryItem;
  preview: LibraryPreview | null;
  loading: boolean;
  error: string | null;
  folders: LibraryFolder[];
  knowledgeDetail: LibraryItemKnowledgeDetail | null;
  knowledgeLoading: boolean;
  onClose: () => void;
  onUpdateItem: (id: string, patch: { title?: string; folderId?: string | null }) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onOpenOriginatingChat: (item: LibraryItem) => Promise<OriginatingChatResult>;
  onPreviewVersion: (itemId: string, versionNumber: number | null) => Promise<void>;
  onReplaceFile: (
    itemId: string,
    file: File,
    opts?: { changeNote?: string | null },
  ) => Promise<void>;
  onRestoreVersion: (itemId: string, versionNumber: number) => Promise<void>;
  onUpdateAccess: (input: SetLibraryAccessInput) => Promise<void>;
  onRevokeAccess: (itemId: string) => Promise<void>;
}

function CategoryIcon({ category }: { category: LibraryItem['fileCategory'] }) {
  switch (category) {
    case 'spreadsheet':
      return <FileSpreadsheet className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'image':
      return <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'code':
      return <FileCode2 className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'media':
      return <Film className="h-4 w-4 shrink-0" aria-hidden="true" />;
    default:
      return <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

export function LibraryPreviewPane({
  item,
  preview,
  loading,
  error,
  folders,
  knowledgeDetail,
  knowledgeLoading,
  onClose,
  onUpdateItem,
  onDeleteItem,
  onOpenOriginatingChat,
  onPreviewVersion,
  onReplaceFile,
  onRestoreVersion,
  onUpdateAccess,
  onRevokeAccess,
}: LibraryPreviewPaneProps): ReactElement {
  const showToast = useToastStore((s) => s.showToast);
  const roles = useRolesStore((s) => s.roles);
  const minions = useMinionsStore((s) => s.minions);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(item.title);
  const [savingTitle, setSavingTitle] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [chatNotice, setChatNotice] = useState<string | null>(null);
  const [openingChat, setOpeningChat] = useState(false);
  const [showSvgSource, setShowSvgSource] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // B.10 Version & Access controls
  const [replaceNote, setReplaceNote] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);
  const [scopeDraft, setScopeDraft] = useState<LibraryKnowledgeScope>(item.knowledgeScope);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>(() =>
    item.grants.filter((g) => g.grantKind === 'role').map((g) => g.targetId),
  );
  const [selectedMinionIds, setSelectedMinionIds] = useState<string[]>(() =>
    item.grants.filter((g) => g.grantKind === 'minion').map((g) => g.targetId),
  );
  const [isolationDraft, setIsolationDraft] = useState<boolean>(item.requiresIsolation);
  const [savingAccess, setSavingAccess] = useState(false);
  const [revokingAccess, setRevokingAccess] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [item.id, preview?.versionNumber]);

  useEffect(() => {
    setEditingTitle(false);
    setTitleDraft(item.title);
    setChatNotice(null);
    setShowSvgSource(false);
    setConfirmDeleteOpen(false);
    setReplaceNote('');
    setAccessError(null);
  }, [item.id, item.title]);

  useEffect(() => {
    const activeItem = knowledgeDetail?.item ?? item;
    const grants = knowledgeDetail?.grants ?? item.grants;
    setScopeDraft(activeItem.knowledgeScope);
    setSelectedRoleIds(grants.filter((g) => g.grantKind === 'role').map((g) => g.targetId));
    setSelectedMinionIds(grants.filter((g) => g.grantKind === 'minion').map((g) => g.targetId));
    setIsolationDraft(activeItem.requiresIsolation);
    setAccessError(null);
  }, [item, knowledgeDetail]);

  useEffect(() => {
    const layerId = 'library-preview-pane';
    const unregister = registerOverlayLayer(layerId);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopOverlayLayer(layerId) && !confirmDeleteOpen && !editingTitle) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      unregister();
    };
  }, [confirmDeleteOpen, editingTitle, onClose]);

  const handleSaveTitle = async () => {
    const clean = titleDraft.trim();
    if (!clean || clean === item.title) {
      setEditingTitle(false);
      setTitleDraft(item.title);
      return;
    }
    setSavingTitle(true);
    try {
      await onUpdateItem(item.id, { title: clean });
      setEditingTitle(false);
      showToast('File renamed.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingTitle(false);
    }
  };

  const handleFolderChange = async (nextFolderId: string) => {
    setSavingFolder(true);
    try {
      await onUpdateItem(item.id, { folderId: nextFolderId || null });
      showToast(nextFolderId ? 'Moved to folder.' : 'Moved to Unfiled.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setSavingFolder(false);
    }
  };

  const handleOpenExternal = async () => {
    try {
      await openLibraryItemExternal(item.id);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleOpenFolder = async () => {
    try {
      await openLibraryItemFolder(item.id);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleOpenChat = async () => {
    setOpeningChat(true);
    setChatNotice(null);
    try {
      const res = await onOpenOriginatingChat(item);
      if (!res.ok && res.message) {
        setChatNotice(res.message);
      }
    } finally {
      setOpeningChat(false);
    }
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteItem(item.id);
      setConfirmDeleteOpen(false);
      showToast('Removed from Library.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleReplaceSelected = async (file: File) => {
    setReplacing(true);
    try {
      await onReplaceFile(item.id, file, { changeNote: replaceNote.trim() || null });
      setReplaceNote('');
      showToast('Uploaded new file version.');
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setReplacing(false);
    }
  };

  const handleRestoreVersion = async (verNum: number) => {
    setRestoringVersion(verNum);
    try {
      await onRestoreVersion(item.id, verNum);
      showToast(`Restored v${verNum} as the latest version.`);
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setRestoringVersion(null);
    }
  };

  const toggleRoleGrant = (roleId: string) => {
    setSelectedRoleIds((prev) =>
      prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId],
    );
    setAccessError(null);
  };

  const toggleMinionGrant = (minionId: string) => {
    setSelectedMinionIds((prev) =>
      prev.includes(minionId) ? prev.filter((id) => id !== minionId) : [...prev, minionId],
    );
    setAccessError(null);
  };

  const handleSaveAccess = async () => {
    if (scopeDraft === 'selected' && selectedRoleIds.length === 0 && selectedMinionIds.length === 0) {
      setAccessError('Pick at least one role or teammate, or switch to Owner only.');
      return;
    }
    setSavingAccess(true);
    setAccessError(null);
    try {
      await onUpdateAccess({
        itemId: item.id,
        knowledgeScope: scopeDraft,
        roleIds: scopeDraft === 'selected' ? selectedRoleIds : [],
        minionIds: scopeDraft === 'selected' ? selectedMinionIds : [],
        requiresIsolation: scopeDraft === 'selected' ? true : isolationDraft,
      });
      showToast(
        scopeDraft === 'team'
          ? 'Published to all teammates.'
          : scopeDraft === 'selected'
            ? 'Updated restricted knowledge permissions.'
            : 'Updated file access to Owner only.',
      );
    } catch (err) {
      const msg = formatApiError(err);
      setAccessError(msg);
      showToast(msg);
    } finally {
      setSavingAccess(false);
    }
  };

  const handleRevokeAllAccess = async () => {
    setRevokingAccess(true);
    setAccessError(null);
    try {
      await onRevokeAccess(item.id);
      showToast('Revoked bot access. File remains protected from unrestricted CLIs.');
    } catch (err) {
      const msg = formatApiError(err);
      setAccessError(msg);
      showToast(msg);
    } finally {
      setRevokingAccess(false);
    }
  };

  const versions = knowledgeDetail?.versions ?? [];
  const recentEvents = knowledgeDetail?.recentEvents ?? [];
  const accessSummary = formatAccessSummary(knowledgeDetail?.item ?? item);
  const currentVersionNum = (knowledgeDetail?.item ?? item).currentVersion ?? 1;

  const hasOriginatingChat = Boolean(
    item.threadId || item.channelId || item.minionId || item.minionArchived,
  );
  const creatorName =
    item.sourceKind === 'upload'
      ? 'You'
      : (item.minionNameSnapshot ?? 'Bot');

  return (
    <aside
      aria-label={`Preview ${item.title}`}
      data-testid="library-preview-pane"
      className={cn(
        'flex flex-col bg-surface border-l border-border-subtle min-h-0 overflow-hidden',
        'fixed inset-y-0 right-0 z-30 w-full max-w-[520px] shadow-lg',
        'min-[1040px]:static min-[1040px]:z-auto min-[1040px]:w-[440px] min-[1280px]:w-[500px] min-[1040px]:shrink-0 min-[1040px]:shadow-none',
      )}
    >
      {/* Preview Header */}
      <div className="shrink-0 flex items-start justify-between gap-3 px-4 py-3.5 border-b border-border-subtle bg-surface">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
              <CategoryIcon category={item.fileCategory} />
              <span>{item.ext ? item.ext.toUpperCase() : fileCategoryLabel(item.fileCategory)}</span>
            </span>
            <span
              data-testid="library-preview-version-badge"
              className="inline-flex items-center rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold text-fg-primary"
            >
              v{currentVersionNum}
            </span>
            <span
              data-testid="library-preview-access-badge"
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold',
                item.knowledgeScope === 'selected'
                  ? 'border-fg-primary bg-fg-primary text-canvas'
                  : item.knowledgeScope === 'team'
                    ? 'border-border-strong bg-surface-2 text-fg-primary'
                    : item.requiresIsolation
                      ? 'border-border-strong bg-surface-2 text-fg-secondary'
                      : 'border-border-subtle bg-surface text-fg-muted',
              )}
            >
              {item.knowledgeScope === 'team' ? (
                <Users className="h-2.5 w-2.5" aria-hidden="true" />
              ) : item.knowledgeScope === 'selected' || item.requiresIsolation ? (
                <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
              ) : (
                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
              )}
              <span>{accessSummary}</span>
            </span>
            {item.minionArchived ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                <Archive className="h-3 w-3" aria-hidden="true" />
                <span>Archived bot</span>
              </span>
            ) : null}
            {item.missingOnDisk ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-subtle px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-danger-ink">
                <AlertCircle className="h-3 w-3" aria-hidden="true" />
                <span>Missing on disk</span>
              </span>
            ) : null}
          </div>

          {editingTitle ? (
            <form
              className="flex items-center gap-1.5 pt-0.5"
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveTitle();
              }}
            >
              <Input
                ref={titleInputRef}
                aria-label="File title"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setEditingTitle(false);
                    setTitleDraft(item.title);
                  }
                }}
                maxLength={140}
                className="h-8 text-xs"
              />
              <Button type="submit" variant="primary" size="sm" disabled={savingTitle}>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save</span>
              </Button>
            </form>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0">
              <h2 className="text-sm font-semibold text-fg-primary truncate">{item.title}</h2>
              <IconButton
                aria-label="Rename file"
                title="Rename title"
                size="sm"
                onClick={() => {
                  setEditingTitle(true);
                  requestAnimationFrame(() => titleInputRef.current?.focus());
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
            </div>
          )}
          <p className="font-mono text-[11px] text-fg-muted truncate">
            {item.filename} · {formatFileSize(item.byteSize)}
          </p>
        </div>

        <IconButton aria-label="Close preview" title="Close preview (Esc)" size="sm" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </div>

      {/* Scrollable Body */}
      <div ref={scrollBodyRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
        {/* Quick Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {hasOriginatingChat ? (
            <Button
              variant="primary"
              size="sm"
              disabled={openingChat}
              onClick={() => void handleOpenChat()}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{openingChat ? 'Opening…' : 'Open originating chat'}</span>
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            disabled={item.missingOnDisk}
            onClick={() => void handleOpenExternal()}
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open in default app</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={item.missingOnDisk}
            onClick={() => void handleOpenFolder()}
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Show in folder</span>
          </Button>
        </div>

        {chatNotice ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-border-strong bg-surface-2 px-3 py-2.5 text-xs text-fg-primary"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-fg-secondary mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">{chatNotice}</p>
          </div>
        ) : null}

        {preview?.isHistorical && preview.versionNumber ? (
          <div
            role="status"
            data-testid="library-historical-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-fg-primary bg-surface-2 px-3 py-2.5 text-xs text-fg-primary"
          >
            <div className="flex items-center gap-2 min-w-0">
              <History className="h-4 w-4 shrink-0 text-fg-primary" aria-hidden="true" />
              <span className="font-medium">
                Viewing historical version <strong>v{preview.versionNumber}</strong> (current is v
                {preview.currentVersion ?? currentVersionNum})
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void onPreviewVersion(item.id, null)}
              >
                Return to current
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={restoringVersion === preview.versionNumber}
                onClick={() => void handleRestoreVersion(preview.versionNumber!)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restore v{preview.versionNumber}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Built-in Preview Surface */}
        <section
          aria-label="File preview content"
          className="rounded-xl border border-border-subtle bg-canvas overflow-hidden"
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-fg-muted">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              <span>Loading preview…</span>
            </div>
          ) : error ? (
            <div role="alert" className="p-4 text-xs text-danger-ink space-y-1">
              <p className="font-semibold">Could not load preview</p>
              <p>{error}</p>
            </div>
          ) : !preview ? (
            <div className="p-6 text-center text-xs text-fg-muted">Select a file to inspect it.</div>
          ) : preview.kind === 'markdown' ? (
            <div className="p-4 max-h-[380px] overflow-y-auto bg-surface">
              <Suspense
                fallback={
                  <pre className="whitespace-pre-wrap font-mono text-xs text-fg-primary">
                    {preview.text ?? ''}
                  </pre>
                }
              >
                <MarkdownContent content={preview.text ?? ''} />
              </Suspense>
              {preview.notice ? (
                <p className="mt-3 pt-2.5 border-t border-border-subtle text-2xs text-fg-muted">
                  {preview.notice}
                </p>
              ) : null}
            </div>
          ) : preview.kind === 'text' || preview.kind === 'code' ? (
            <div className="bg-surface">
              {preview.language ? (
                <div className="flex items-center justify-between px-3 py-1.5 border-b border-border-subtle bg-surface-2">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-fg-secondary">
                    <Code2 className="h-3 w-3" aria-hidden="true" />
                    <span>{preview.language}</span>
                  </span>
                  {preview.truncated ? (
                    <span className="font-mono text-[10px] text-fg-muted">Truncated at 512 KB</span>
                  ) : null}
                </div>
              ) : null}
              <pre className="p-3.5 max-h-[360px] overflow-auto font-mono text-xs leading-relaxed text-fg-primary whitespace-pre">
                {preview.text ?? ''}
              </pre>
              {preview.notice ? (
                <p className="px-3.5 py-2 border-t border-border-subtle text-2xs text-fg-muted bg-surface-2">
                  {preview.notice}
                </p>
              ) : null}
            </div>
          ) : preview.kind === 'table' ? (
            <div className="bg-surface">
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-subtle bg-surface-2">
                <span className="font-mono text-[11px] font-semibold text-fg-secondary">
                  {preview.totalRows ?? 0} rows × {preview.totalCols ?? 0} columns
                </span>
                {preview.truncated ? (
                  <span className="font-mono text-[10px] text-fg-muted">Preview capped</span>
                ) : null}
              </div>
              {preview.headers && preview.headers.length > 0 ? (
                <div className="max-h-[340px] overflow-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-surface-2 border-b border-border-subtle">
                      <tr>
                        {preview.headers.map((header, idx) => (
                          <th
                            key={`${header}-${idx}`}
                            scope="col"
                            className="px-2.5 py-2 font-mono text-[11px] font-semibold text-fg-primary whitespace-nowrap border-r border-border-subtle last:border-r-0"
                          >
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(preview.rows ?? []).map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className="border-b border-border-subtle last:border-b-0 hover:bg-hover/60"
                        >
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-2.5 py-1.5 text-fg-primary align-top max-w-[200px] truncate border-r border-border-subtle last:border-r-0"
                              title={cell}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-4 text-xs text-fg-muted">This sheet has no rows yet.</div>
              )}
              {preview.notice ? (
                <p className="px-3 py-2 border-t border-border-subtle text-2xs text-fg-muted bg-surface-2">
                  {preview.notice}
                </p>
              ) : null}
            </div>
          ) : preview.kind === 'image' && preview.dataUrl ? (
            <div className="p-4 flex flex-col items-center justify-center bg-surface-2">
              <img
                src={preview.dataUrl}
                alt={item.title}
                data-testid="library-image-preview"
                className="max-h-[360px] w-auto max-w-full rounded-lg border border-border-subtle object-contain bg-surface"
              />
            </div>
          ) : preview.kind === 'svg' && preview.dataUrl ? (
            <div className="bg-surface">
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-subtle bg-surface-2">
                <span className="font-mono text-[10px] uppercase tracking-wider text-fg-secondary">
                  Safe static SVG preview
                </span>
                <button
                  type="button"
                  onClick={() => setShowSvgSource((v) => !v)}
                  className="font-mono text-[11px] font-semibold text-fg-primary underline-offset-2 hover:underline"
                >
                  {showSvgSource ? 'Show image' : 'View source'}
                </button>
              </div>
              {showSvgSource ? (
                <pre className="p-3.5 max-h-[320px] overflow-auto font-mono text-xs text-fg-primary whitespace-pre">
                  {preview.text ?? ''}
                </pre>
              ) : (
                <div className="p-4 flex items-center justify-center bg-surface-2">
                  <img
                    src={preview.dataUrl}
                    alt={item.title}
                    data-testid="library-svg-preview"
                    className="max-h-[320px] w-auto max-w-full rounded-lg border border-border-subtle object-contain bg-surface p-2"
                  />
                </div>
              )}
              {preview.notice ? (
                <p className="px-3 py-2 border-t border-border-subtle text-2xs text-fg-muted bg-surface-2">
                  {preview.notice}
                </p>
              ) : null}
            </div>
          ) : preview.kind === 'audio' && preview.dataUrl ? (
            <div className="p-5 bg-surface flex flex-col gap-2">
              <audio controls src={preview.dataUrl} className="w-full" />
            </div>
          ) : preview.kind === 'video' && preview.dataUrl ? (
            <div className="p-3 bg-surface-2 flex items-center justify-center">
              <video
                controls
                src={preview.dataUrl}
                className="max-h-[320px] max-w-full rounded-lg border border-border-subtle"
              />
            </div>
          ) : (
            <div className="p-6 text-center bg-surface space-y-2.5">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-surface-2 text-fg-secondary">
                <CategoryIcon category={item.fileCategory} />
              </div>
              <p className="text-xs font-semibold text-fg-primary">
                {preview.kind === 'missing' ? 'File not found on disk' : 'No built-in preview'}
              </p>
              <p className="text-xs text-fg-secondary leading-relaxed max-w-[340px] mx-auto">
                {preview.notice ??
                  'Open this file in your default app or reveal it in its folder.'}
              </p>
            </div>
          )}
        </section>

        {/* Shared Company Knowledge & Access Control (B.10) */}
        <section
          aria-label="Shared company knowledge and permissions"
          data-testid="library-access-panel"
          className="rounded-xl border border-border-subtle bg-surface-2 p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-fg-primary" aria-hidden="true" />
              <h3 className="text-xs font-semibold text-fg-primary">Shared company knowledge</h3>
            </div>
            {item.knowledgeScope !== 'private' ? (
              <Button
                variant="dangerGhost"
                size="sm"
                disabled={revokingAccess}
                onClick={() => void handleRevokeAllAccess()}
              >
                {revokingAccess ? 'Revoking…' : 'Revoke all access'}
              </Button>
            ) : null}
          </div>

          <div
            role="radiogroup"
            aria-label="Knowledge access scope"
            className="grid grid-cols-3 gap-1 rounded-lg border border-border-subtle bg-surface p-1"
          >
            {(
              [
                { id: 'private', label: 'Owner only' },
                { id: 'selected', label: 'Selected' },
                { id: 'team', label: 'All bots' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={scopeDraft === opt.id}
                onClick={() => {
                  setScopeDraft(opt.id);
                  if (opt.id === 'selected') setIsolationDraft(true);
                  setAccessError(null);
                }}
                className={cn(
                  'rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors duration-fast',
                  scopeDraft === opt.id
                    ? 'bg-fg-primary text-canvas'
                    : 'text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {scopeDraft === 'selected' ? (
            <div className="space-y-2.5 pt-1">
              <div className="space-y-1.5">
                <p className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                  Permitted roles
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {roles.map((role) => {
                    const active = selectedRoleIds.includes(role.id);
                    return (
                      <button
                        key={role.id}
                        type="button"
                        aria-pressed={active}
                        data-grant-role={role.id}
                        onClick={() => toggleRoleGrant(role.id)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors duration-fast',
                          active
                            ? 'border-fg-primary bg-fg-primary text-canvas'
                            : 'border-border-strong bg-surface text-fg-secondary hover:text-fg-primary',
                        )}
                      >
                        {active ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                        <span>{role.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {minions.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                    Or specific teammates
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {minions.slice(0, 12).map((m) => {
                      const active = selectedMinionIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          aria-pressed={active}
                          data-grant-minion={m.id}
                          onClick={() => toggleMinionGrant(m.id)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors duration-fast',
                            active
                              ? 'border-fg-primary bg-fg-primary text-canvas'
                              : 'border-border-subtle bg-surface text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {active ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                          <span>{m.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : scopeDraft === 'private' ? (
            <label className="flex items-start gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={isolationDraft}
                onChange={(e) => setIsolationDraft(e.target.checked)}
                className="mt-0.5 accent-fg-primary"
              />
              <span className="leading-snug text-fg-secondary">
                <strong className="text-fg-primary font-medium">
                  Protect from unrestricted providers
                </strong>{' '}
                — keeps Codex and Antigravity blocked while this private file exists on disk.
              </span>
            </label>
          ) : (
            <p className="text-xs text-fg-secondary leading-relaxed">
              Every active teammate can search and cite the current version of this document.
            </p>
          )}

          {scopeDraft === 'selected' || isolationDraft || knowledgeDetail?.workspaceIsolationActive ? (
            <div
              data-testid="library-isolation-status"
              className="flex items-start gap-2 rounded-lg border border-border-strong bg-surface px-2.5 py-2 text-[11px] text-fg-secondary leading-relaxed"
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-fg-primary mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold text-fg-primary">Execution isolation enforced:</span>{' '}
                Verified isolated providers (<strong>Claude Code</strong>, <strong>OpenCode</strong>)
                run with local file tools disabled. Unrestricted providers (<strong>Codex</strong>,{' '}
                <strong>Antigravity</strong>) are blocked on protected tasks.
              </div>
            </div>
          ) : null}

          {accessError ? (
            <p role="alert" className="text-xs text-danger-ink">
              {accessError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={savingAccess}
              onClick={() => void handleSaveAccess()}
            >
              {savingAccess ? 'Saving…' : 'Save access'}
            </Button>
          </div>
        </section>

        {/* Version History & Replace / Restore (B.10) */}
        <section
          aria-label="Version history"
          data-testid="library-versions-panel"
          className="rounded-xl border border-border-subtle bg-surface-2 p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <History className="h-3.5 w-3.5 text-fg-primary" aria-hidden="true" />
              <h3 className="text-xs font-semibold text-fg-primary">
                Versions ({versions.length || 1})
              </h3>
            </div>
            <input
              ref={replaceInputRef}
              type="file"
              aria-label="Upload replacement version"
              data-testid="library-replace-file-input"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleReplaceSelected(f);
                e.target.value = '';
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={replacing}
              onClick={() => replaceInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{replacing ? 'Replacing…' : 'Replace file'}</span>
            </Button>
          </div>

          <Input
            aria-label="Version change note"
            placeholder="Optional note before replacing (e.g. Q1 rate update)"
            value={replaceNote}
            onChange={(e) => setReplaceNote(e.target.value)}
            maxLength={240}
            className="h-8 text-xs bg-surface"
          />

          {knowledgeLoading && versions.length === 0 ? (
            <div className="flex items-center gap-2 py-2 text-xs text-fg-muted">
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
              <span>Loading version history…</span>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {versions.map((ver) => {
                const isCurrent = ver.versionNumber === currentVersionNum;
                const isViewing = (preview?.versionNumber ?? currentVersionNum) === ver.versionNumber;
                return (
                  <li
                    key={ver.id}
                    data-version-row={ver.versionNumber}
                    className={cn(
                      'rounded-lg border px-2.5 py-2 text-xs space-y-1',
                      isViewing
                        ? 'border-fg-primary bg-surface'
                        : 'border-border-subtle bg-surface/70',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="font-mono font-semibold text-fg-primary">
                          v{ver.versionNumber}
                        </span>
                        {isCurrent ? (
                          <span className="rounded-full bg-fg-primary px-1.5 py-px font-mono text-[9.5px] font-semibold uppercase text-canvas">
                            Current
                          </span>
                        ) : null}
                        {ver.restoredFromVersion ? (
                          <span className="rounded-full border border-border-strong bg-surface-2 px-1.5 py-px font-mono text-[9.5px] text-fg-secondary">
                            Restored from v{ver.restoredFromVersion}
                          </span>
                        ) : null}
                        <span className="font-mono text-[10.5px] text-fg-muted">
                          {formatFileSize(ver.byteSize)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {!isViewing ? (
                          <button
                            type="button"
                            onClick={() =>
                              void onPreviewVersion(item.id, isCurrent ? null : ver.versionNumber)
                            }
                            className="rounded-md border border-border-strong px-2 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover"
                          >
                            Preview
                          </button>
                        ) : null}
                        {!isCurrent ? (
                          <button
                            type="button"
                            disabled={restoringVersion === ver.versionNumber}
                            onClick={() => void handleRestoreVersion(ver.versionNumber)}
                            className="rounded-md border border-border-strong px-2 py-0.5 text-[11px] font-medium text-fg-primary hover:bg-hover disabled:opacity-50"
                          >
                            {restoringVersion === ver.versionNumber ? 'Restoring…' : 'Restore'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-fg-secondary">
                      <span className="truncate">{ver.changeNote || ver.filename}</span>
                      <span className="shrink-0 font-mono text-[10px] text-fg-muted">
                        {formatRelativeTime(ver.createdAt) || 'Just now'}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {recentEvents.length > 0 ? (
            <details className="pt-2 border-t border-border-subtle" data-testid="library-audit-log">
              <summary className="cursor-pointer select-none font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary hover:text-fg-primary">
                Recent access log ({recentEvents.length})
              </summary>
              <ul className="mt-2 space-y-1.5 max-h-[180px] overflow-y-auto">
                {recentEvents.slice(0, 12).map((ev) => (
                  <li
                    key={ev.id}
                    className="rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-[11px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-fg-primary">
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-px font-mono text-[9.5px] uppercase',
                            ev.outcome === 'denied' || ev.outcome === 'blocked'
                              ? 'bg-danger-subtle text-danger-ink border border-danger-border'
                              : ev.outcome === 'allowed'
                                ? 'bg-surface-2 text-fg-primary border border-border-strong'
                                : 'bg-surface-2 text-fg-secondary border border-border-subtle',
                          )}
                        >
                          {ev.outcome}
                        </span>
                        <span>
                          {ev.minionNameSnapshot
                            ? `${ev.minionNameSnapshot} · ${ev.action}`
                            : ev.action}
                        </span>
                        {ev.versionNumber ? (
                          <span className="font-mono text-[10px] text-fg-muted">
                            v{ev.versionNumber}
                          </span>
                        ) : null}
                      </span>
                      <span className="font-mono text-[10px] text-fg-muted shrink-0">
                        {formatRelativeTime(ev.createdAt) || 'Now'}
                      </span>
                    </div>
                    {ev.reason ? (
                      <p className="text-[10.5px] text-fg-secondary leading-snug">{ev.reason}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        {/* Details & Organization */}
        <section aria-label="File details" className="rounded-xl border border-border-subtle bg-surface-2 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="library-preview-folder-select"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-fg-secondary shrink-0"
            >
              <Folder className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Folder</span>
            </label>
            <select
              id="library-preview-folder-select"
              aria-label="Move to folder"
              value={item.folderId ?? ''}
              disabled={savingFolder}
              onChange={(e) => void handleFolderChange(e.target.value)}
              className="h-8 max-w-[240px] flex-1 rounded-lg border border-border-strong bg-surface px-2.5 text-xs text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus"
            >
              <option value="">Unfiled</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 pt-2 border-t border-border-subtle text-xs">
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                Creator
              </dt>
              <dd className="mt-1 flex items-center gap-1.5 text-fg-primary font-medium">
                {item.minionCharacterId && item.minionPaletteId ? (
                  <Avatar
                    characterId={item.minionCharacterId as MinionCharacterId}
                    paletteId={item.minionPaletteId as MinionPaletteId}
                    size="xs"
                    name={creatorName}
                    staticFace
                  />
                ) : null}
                <span className="truncate">{creatorName}</span>
              </dd>
              {item.minionRoleSnapshot ? (
                <dd className="text-2xs text-fg-muted truncate">
                  {item.minionRoleSnapshot}
                  {item.minionArchived ? ' · Archived' : ''}
                </dd>
              ) : null}
            </div>

            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                Updated
              </dt>
              <dd className="mt-1 text-fg-primary font-medium">
                {formatRelativeTime(item.modifiedAt) || 'Just now'}
              </dd>
              <dd className="text-2xs font-mono text-fg-muted">
                {new Date(item.modifiedAt).toLocaleDateString()}
              </dd>
            </div>

            {item.automationNameSnapshot || item.workflowNameSnapshot ? (
              <div className="col-span-2">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                  Workflow &amp; Schedule
                </dt>
                <dd className="mt-1 flex flex-wrap items-center gap-1.5">
                  {item.automationNameSnapshot ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2 py-0.5 text-[11px] text-fg-primary">
                      <Workflow className="h-3 w-3 text-fg-secondary" aria-hidden="true" />
                      <span>{item.automationNameSnapshot}</span>
                    </span>
                  ) : null}
                  {item.workflowNameSnapshot ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2 py-0.5 text-[11px] text-fg-primary">
                      <Workflow className="h-3 w-3 text-fg-secondary" aria-hidden="true" />
                      <span>{item.workflowNameSnapshot}</span>
                    </span>
                  ) : null}
                </dd>
              </div>
            ) : null}

            <div className="col-span-2">
              <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                Workspace Path
              </dt>
              <dd className="mt-0.5 font-mono text-[11px] text-fg-secondary break-all">
                {item.relPath}
              </dd>
            </div>

            {item.sha256 ? (
              <div className="col-span-2">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                  SHA-256
                </dt>
                <dd className="mt-0.5 font-mono text-[11px] text-fg-muted">
                  {item.sha256.slice(0, 16)}…
                </dd>
              </div>
            ) : null}
          </dl>

          <div className="pt-2 border-t border-border-subtle flex justify-end">
            <Button
              variant="dangerGhost"
              size="sm"
              onClick={() => setConfirmDeleteOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Remove from Library</span>
            </Button>
          </div>
        </section>
      </div>

      <Modal
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title="Remove file from Library?"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-fg-secondary leading-relaxed">
            {item.storageKind === 'managed_upload'
              ? `This removes “${item.title}” and deletes its uploaded copy from your Library folder.`
              : `This removes “${item.title}” from Library and moves the deliverable out of the active workspace index.`}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmDeleteOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? 'Removing…' : 'Remove'}
            </Button>
          </div>
        </div>
      </Modal>
    </aside>
  );
}
