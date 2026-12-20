import { invoke } from '@tauri-apps/api/core';
import { browserRuntime, type KnowledgeCitation } from './api';
import { isTauriEnvironment } from './tauri';

export type { KnowledgeCitation };

export const LIBRARY_CHANGED_EVENT = 'mbots-library-changed';
export const MAX_LIBRARY_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MiB

export type LibraryFileCategory =
  | 'document'
  | 'spreadsheet'
  | 'image'
  | 'code'
  | 'media'
  | 'other';

export type LibrarySourceKind = 'upload' | 'bot_output';
export type LibraryStorageKind = 'managed_upload' | 'minion_workspace' | 'archived_workspace';
export type LibraryKnowledgeScope = 'private' | 'selected' | 'team';
export type LibraryAccessFilter = 'all' | 'shared' | 'restricted' | 'team' | 'private';
export type LibraryViewFilter =
  | 'all'
  | 'uploads'
  | 'bot_outputs'
  | 'archived'
  | 'shared'
  | 'restricted'
  | 'private'
  | 'folder';
export type LibraryRecentRange = 'all' | '24h' | '7d' | '30d';
export type LibrarySort = 'updated_desc' | 'name_asc' | 'size_desc';
export type LibraryDisplayMode = 'grid' | 'list';

export type LibraryPreviewKind =
  | 'markdown'
  | 'text'
  | 'code'
  | 'table'
  | 'image'
  | 'svg'
  | 'audio'
  | 'video'
  | 'unsupported'
  | 'missing';

export interface LibraryFolder {
  id: string;
  name: string;
  parentId: string | null;
  itemCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface LibraryItem {
  id: string;
  title: string;
  filename: string;
  ext: string;
  fileCategory: LibraryFileCategory;
  mimeType: string;
  byteSize: number;
  sha256: string | null;
  sourceKind: LibrarySourceKind;
  storageKind: LibraryStorageKind;
  relPath: string;
  folderId: string | null;
  folderName: string | null;
  minionId: string | null;
  minionNameSnapshot: string | null;
  minionRoleSnapshot: string | null;
  minionCharacterId: string | null;
  minionPaletteId: string | null;
  minionArchived: boolean;
  threadId: string | null;
  messageId: string | null;
  channelId: string | null;
  automationId: string | null;
  automationNameSnapshot: string | null;
  automationRunId: string | null;
  workflowId: string | null;
  workflowNameSnapshot: string | null;
  snippet: string;
  missingOnDisk: boolean;
  currentVersion: number;
  knowledgeScope: LibraryKnowledgeScope;
  requiresIsolation: boolean;
  grants: LibraryAccessGrant[];
  createdAt: number;
  updatedAt: number;
  modifiedAt: number;
}

export interface LibraryItemVersion {
  id: string;
  itemId: string;
  versionNumber: number;
  filename: string;
  ext: string;
  fileCategory: LibraryFileCategory;
  mimeType: string;
  byteSize: number;
  sha256: string | null;
  storageKind: LibraryStorageKind;
  relPath: string;
  snippet: string;
  changeNote: string;
  restoredFromVersion: number | null;
  createdBy: string;
  createdAt: number;
}

export interface LibraryAccessGrant {
  id: string;
  itemId: string;
  grantKind: 'role' | 'minion';
  targetId: string;
  targetName: string;
  targetRoleName: string | null;
  createdAt: number;
}

export interface LibraryAccessEvent {
  id: string;
  itemId: string | null;
  itemTitleSnapshot: string | null;
  versionNumber: number | null;
  minionId: string | null;
  minionNameSnapshot: string | null;
  roleNameSnapshot: string | null;
  action:
    | 'search'
    | 'preview'
    | 'read'
    | 'answer'
    | 'transfer'
    | 'publish'
    | 'revoke'
    | 'replace'
    | 'restore'
    | 'blocked_provider';
  outcome: 'allowed' | 'denied' | 'blocked' | 'recorded';
  providerId: string | null;
  reason: string;
  threadId: string | null;
  messageId: string | null;
  createdAt: number;
}

export interface LibraryItemKnowledgeDetail {
  item: LibraryItem;
  versions: LibraryItemVersion[];
  grants: LibraryAccessGrant[];
  recentEvents: LibraryAccessEvent[];
  workspaceIsolationActive: boolean;
}

export interface ReplaceLibraryFileInput {
  itemId: string;
  filename: string;
  title?: string | null;
  changeNote?: string | null;
  sourcePath?: string | null;
  contentBase64?: string | null;
}

export interface SetLibraryAccessInput {
  itemId: string;
  knowledgeScope: LibraryKnowledgeScope;
  roleIds: string[];
  minionIds: string[];
  requiresIsolation?: boolean | null;
}

export interface LibraryBotFacet {
  key: string;
  minionId: string | null;
  name: string;
  roleName: string | null;
  characterId: string | null;
  paletteId: string | null;
  archived: boolean;
  itemCount: number;
}

export interface LibraryWorkflowFacet {
  key: string;
  kind: 'automation' | 'workflow';
  label: string;
  itemCount: number;
}

export interface LibraryCategoryCounts {
  all: number;
  uploads: number;
  botOutputs: number;
  archived: number;
  sharedKnowledge: number;
  restricted: number;
  privateOnly: number;
  document: number;
  spreadsheet: number;
  image: number;
  code: number;
  media: number;
  other: number;
}

export interface LibraryQuery {
  search?: string;
  view?: LibraryViewFilter;
  accessFilter?: LibraryAccessFilter;
  folderId?: string | null;
  fileCategory?: LibraryFileCategory | 'all';
  botKey?: string | null;
  recentRange?: LibraryRecentRange;
  workflowKey?: string | null;
  sort?: LibrarySort;
  limit?: number;
  offset?: number;
}

export interface LibraryPage {
  items: LibraryItem[];
  totalCount: number;
  hasMore: boolean;
  folders: LibraryFolder[];
  bots: LibraryBotFacet[];
  workflows: LibraryWorkflowFacet[];
  counts: LibraryCategoryCounts;
}

export interface LibraryPreview {
  itemId: string;
  kind: LibraryPreviewKind;
  mimeType: string;
  byteSize: number;
  truncated: boolean;
  text: string | null;
  language: string | null;
  dataUrl: string | null;
  headers: string[] | null;
  rows: string[][] | null;
  totalRows: number | null;
  totalCols: number | null;
  truncatedRows: boolean | null;
  truncatedCols: boolean | null;
  notice: string | null;
  versionNumber?: number | null;
  currentVersion?: number | null;
  isHistorical?: boolean;
  restoredFromVersion?: number | null;
}

export interface LibrarySyncSummary {
  indexedCount: number;
  newCount: number;
  missingCount: number;
}

export interface UploadLibraryFileInput {
  filename: string;
  title?: string | null;
  folderId?: string | null;
  sourcePath?: string | null;
  contentBase64?: string | null;
}

export interface SaveDeliverableInput {
  minionId: string;
  title: string;
  content: string;
  filename?: string | null;
  folderId?: string | null;
  threadId?: string | null;
  messageId?: string | null;
  channelId?: string | null;
  automationId?: string | null;
  automationName?: string | null;
  automationRunId?: string | null;
  workflowId?: string | null;
  workflowName?: string | null;
}

export function emitLibraryChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LIBRARY_CHANGED_EVENT));
  }
}

export function subscribeLibraryChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener();
  window.addEventListener(LIBRARY_CHANGED_EVENT, handler);
  return () => window.removeEventListener(LIBRARY_CHANGED_EVENT, handler);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

export function fileCategoryLabel(category: LibraryFileCategory | 'all'): string {
  switch (category) {
    case 'document':
      return 'Documents';
    case 'spreadsheet':
      return 'Spreadsheets';
    case 'image':
      return 'Images';
    case 'code':
      return 'Code';
    case 'media':
      return 'Media';
    case 'other':
      return 'Other';
    default:
      return 'All types';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = '';
    for (let j = 0; j < slice.length; j += 1) {
      binary += String.fromCharCode(slice[j]!);
    }
    parts.push(binary);
  }
  return btoa(parts.join(''));
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    const buf = await file.arrayBuffer();
    return new Uint8Array(buf);
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Could not read the selected file.'));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

export async function listLibraryItems(query?: LibraryQuery): Promise<LibraryPage> {
  if (isTauriEnvironment()) {
    return invoke<LibraryPage>('list_library_items', { query: query ?? {} });
  }
  const { browserListLibraryItems } = await import('./browserLibrary');
  return browserListLibraryItems(browserRuntime, query);
}

export async function syncLibrary(): Promise<LibrarySyncSummary> {
  if (isTauriEnvironment()) {
    return invoke<LibrarySyncSummary>('sync_library');
  }
  const { browserSyncLibrary } = await import('./browserLibrary');
  return browserSyncLibrary();
}

export async function uploadLibraryFile(input: UploadLibraryFileInput): Promise<LibraryItem> {
  let created: LibraryItem;
  if (isTauriEnvironment()) {
    created = await invoke<LibraryItem>('upload_library_file', { input });
  } else {
    const { browserUploadLibraryFile } = await import('./browserLibrary');
    created = browserUploadLibraryFile(browserRuntime, input);
  }
  emitLibraryChanged();
  return created;
}

export async function uploadBrowserFile(
  file: File,
  options?: { title?: string | null; folderId?: string | null },
): Promise<LibraryItem> {
  if (file.size > MAX_LIBRARY_UPLOAD_BYTES) {
    throw new Error('Keep uploaded files under 50 MB.');
  }
  const bytes = await readFileBytes(file);
  if (bytes.byteLength > MAX_LIBRARY_UPLOAD_BYTES) {
    throw new Error('Keep uploaded files under 50 MB.');
  }
  const contentBase64 = bytesToBase64(bytes);
  return uploadLibraryFile({
    filename: file.name,
    title: options?.title ?? null,
    folderId: options?.folderId ?? null,
    contentBase64,
  });
}

export async function saveDeliverableToLibrary(input: SaveDeliverableInput): Promise<LibraryItem> {
  let saved: LibraryItem;
  if (isTauriEnvironment()) {
    saved = await invoke<LibraryItem>('save_deliverable_to_library', { input });
  } else {
    const { browserSaveDeliverableToLibrary } = await import('./browserLibrary');
    saved = browserSaveDeliverableToLibrary(browserRuntime, input);
  }
  emitLibraryChanged();
  return saved;
}

export async function getLibraryItemPreview(id: string): Promise<LibraryPreview> {
  if (isTauriEnvironment()) {
    return invoke<LibraryPreview>('get_library_item_preview', { id });
  }
  const { browserGetLibraryItemPreview } = await import('./browserLibrary');
  return browserGetLibraryItemPreview(id);
}

export async function createLibraryFolder(
  name: string,
  parentId?: string | null,
): Promise<LibraryFolder> {
  let folder: LibraryFolder;
  if (isTauriEnvironment()) {
    folder = await invoke<LibraryFolder>('create_library_folder', {
      name,
      parentId: parentId ?? null,
    });
  } else {
    const { browserCreateLibraryFolder } = await import('./browserLibrary');
    folder = browserCreateLibraryFolder(name, parentId ?? null);
  }
  emitLibraryChanged();
  return folder;
}

export async function renameLibraryFolder(id: string, name: string): Promise<LibraryFolder> {
  let folder: LibraryFolder;
  if (isTauriEnvironment()) {
    folder = await invoke<LibraryFolder>('rename_library_folder', { id, name });
  } else {
    const { browserRenameLibraryFolder } = await import('./browserLibrary');
    folder = browserRenameLibraryFolder(id, name);
  }
  emitLibraryChanged();
  return folder;
}

export async function deleteLibraryFolder(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_library_folder', { id });
  } else {
    const { browserDeleteLibraryFolder } = await import('./browserLibrary');
    browserDeleteLibraryFolder(id);
  }
  emitLibraryChanged();
}

export async function updateLibraryItem(input: {
  id: string;
  title?: string;
  folderId?: string | null;
}): Promise<LibraryItem> {
  let updated: LibraryItem;
  if (isTauriEnvironment()) {
    updated = await invoke<LibraryItem>('update_library_item', { input });
  } else {
    const { browserUpdateLibraryItem } = await import('./browserLibrary');
    updated = browserUpdateLibraryItem(browserRuntime, input);
  }
  emitLibraryChanged();
  return updated;
}

export async function deleteLibraryItem(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('delete_library_item', { id });
  } else {
    const { browserDeleteLibraryItem } = await import('./browserLibrary');
    browserDeleteLibraryItem(id);
  }
  emitLibraryChanged();
}

export async function openLibraryItemExternal(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('open_library_item_external', { id });
    return;
  }
  const { browserGetLibraryItemPreview } = await import('./browserLibrary');
  const preview = browserGetLibraryItemPreview(id);
  if (preview.kind === 'missing') {
    throw new Error('This file could not be found on disk.');
  }
}

export async function openLibraryItemFolder(id: string): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke<void>('open_library_item_folder', { id });
    return;
  }
  const { browserGetLibraryItemPreview } = await import('./browserLibrary');
  const preview = browserGetLibraryItemPreview(id);
  if (preview.kind === 'missing') {
    throw new Error('This file could not be found on disk.');
  }
}

export async function getLibraryItemKnowledgeDetail(
  id: string,
): Promise<LibraryItemKnowledgeDetail> {
  if (isTauriEnvironment()) {
    return invoke<LibraryItemKnowledgeDetail>('get_library_item_knowledge_detail', { id });
  }
  const { browserGetLibraryItemKnowledgeDetail } = await import('./browserLibrary');
  return browserGetLibraryItemKnowledgeDetail(browserRuntime, id);
}

export async function getLibraryVersionPreview(
  id: string,
  versionNumber: number,
): Promise<LibraryPreview> {
  if (isTauriEnvironment()) {
    return invoke<LibraryPreview>('get_library_version_preview', { id, versionNumber });
  }
  const { browserGetLibraryVersionPreview } = await import('./browserLibrary');
  return browserGetLibraryVersionPreview(id, versionNumber);
}

export async function replaceLibraryFile(
  input: ReplaceLibraryFileInput,
): Promise<LibraryItemKnowledgeDetail> {
  let detail: LibraryItemKnowledgeDetail;
  if (isTauriEnvironment()) {
    detail = await invoke<LibraryItemKnowledgeDetail>('replace_library_file', { input });
  } else {
    const { browserReplaceLibraryFile } = await import('./browserLibrary');
    detail = browserReplaceLibraryFile(browserRuntime, input);
  }
  emitLibraryChanged();
  return detail;
}

export async function replaceBrowserFile(
  itemId: string,
  file: File,
  options?: { title?: string | null; changeNote?: string | null },
): Promise<LibraryItemKnowledgeDetail> {
  if (file.size > MAX_LIBRARY_UPLOAD_BYTES) {
    throw new Error('Keep uploaded files under 50 MB.');
  }
  const bytes = await readFileBytes(file);
  if (bytes.byteLength > MAX_LIBRARY_UPLOAD_BYTES) {
    throw new Error('Keep uploaded files under 50 MB.');
  }
  return replaceLibraryFile({
    itemId,
    filename: file.name,
    title: options?.title ?? null,
    changeNote: options?.changeNote ?? null,
    contentBase64: bytesToBase64(bytes),
  });
}

export async function restoreLibraryVersion(
  itemId: string,
  versionNumber: number,
  changeNote?: string | null,
): Promise<LibraryItemKnowledgeDetail> {
  let detail: LibraryItemKnowledgeDetail;
  if (isTauriEnvironment()) {
    detail = await invoke<LibraryItemKnowledgeDetail>('restore_library_version', {
      itemId,
      versionNumber,
      changeNote: changeNote ?? null,
    });
  } else {
    const { browserRestoreLibraryVersion } = await import('./browserLibrary');
    detail = browserRestoreLibraryVersion(browserRuntime, itemId, versionNumber, changeNote ?? null);
  }
  emitLibraryChanged();
  return detail;
}

export async function setLibraryItemAccess(
  input: SetLibraryAccessInput,
): Promise<LibraryItemKnowledgeDetail> {
  let detail: LibraryItemKnowledgeDetail;
  if (isTauriEnvironment()) {
    detail = await invoke<LibraryItemKnowledgeDetail>('set_library_item_access', { input });
  } else {
    const { browserSetLibraryItemAccess } = await import('./browserLibrary');
    detail = browserSetLibraryItemAccess(browserRuntime, input);
  }
  emitLibraryChanged();
  return detail;
}

export async function revokeLibraryItemAccess(
  itemId: string,
): Promise<LibraryItemKnowledgeDetail> {
  let detail: LibraryItemKnowledgeDetail;
  if (isTauriEnvironment()) {
    detail = await invoke<LibraryItemKnowledgeDetail>('revoke_library_item_access', { itemId });
  } else {
    const { browserRevokeLibraryItemAccess } = await import('./browserLibrary');
    detail = browserRevokeLibraryItemAccess(browserRuntime, itemId);
  }
  emitLibraryChanged();
  return detail;
}

export async function listLibraryAccessEvents(
  itemId?: string | null,
  limit = 50,
): Promise<LibraryAccessEvent[]> {
  if (isTauriEnvironment()) {
    return invoke<LibraryAccessEvent[]>('list_library_access_events', {
      itemId: itemId ?? null,
      limit,
    });
  }
  const { browserListLibraryAccessEvents } = await import('./browserLibrary');
  return browserListLibraryAccessEvents(itemId ?? null, limit);
}

export function formatAccessSummary(item: LibraryItem): string {
  if (item.knowledgeScope === 'team') return 'All bots';
  if (item.knowledgeScope === 'selected') {
    const names = item.grants.map((g) => g.targetName);
    if (names.length === 0) return 'Restricted';
    if (names.length === 1) return `${names[0]} only`;
    if (names.length === 2) return `${names[0]} + ${names[1]}`;
    return `${names[0]} +${names.length - 1}`;
  }
  return item.requiresIsolation ? 'Protected · Owner only' : 'Owner only';
}

export async function getWorkspaceKnowledgeIsolationStatus(): Promise<boolean> {
  if (isTauriEnvironment()) {
    return invoke<boolean>('get_workspace_knowledge_isolation_status');
  }
  const { browserWorkspaceRequiresKnowledgeIsolation } = await import('./browserLibrary');
  return browserWorkspaceRequiresKnowledgeIsolation();
}
