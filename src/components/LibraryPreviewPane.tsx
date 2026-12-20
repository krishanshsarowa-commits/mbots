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
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Pencil,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  fileCategoryLabel,
  formatFileSize,
  openLibraryItemExternal,
  openLibraryItemFolder,
  type LibraryFolder,
  type LibraryItem,
  type LibraryPreview,
} from '../lib/libraryApi';
import { formatRelativeTime } from '../lib/starterPrompts';
import type { MinionCharacterId, MinionPaletteId } from '../minions';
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
  onClose: () => void;
  onUpdateItem: (id: string, patch: { title?: string; folderId?: string | null }) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onOpenOriginatingChat: (item: LibraryItem) => Promise<OriginatingChatResult>;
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
  onClose,
  onUpdateItem,
  onDeleteItem,
  onOpenOriginatingChat,
}: LibraryPreviewPaneProps): ReactElement {
  const showToast = useToastStore((s) => s.showToast);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(item.title);
  const [savingTitle, setSavingTitle] = useState(false);
  const [savingFolder, setSavingFolder] = useState(false);
  const [chatNotice, setChatNotice] = useState<string | null>(null);
  const [openingChat, setOpeningChat] = useState(false);
  const [showSvgSource, setShowSvgSource] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEditingTitle(false);
    setTitleDraft(item.title);
    setChatNotice(null);
    setShowSvgSource(false);
    setConfirmDeleteOpen(false);
  }, [item.id, item.title]);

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
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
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
