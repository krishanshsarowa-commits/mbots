// Browser preview parity for Bucket B.09 & B.10 Library (strictly lazy-loaded).
// Desktop indexing, uploads, versions, knowledge ACLs, and previews live in Rust (`src-tauri/src/library.rs`).
import type { BrowserRuntime, KnowledgeCitation } from './api';
import {
  MAX_LIBRARY_UPLOAD_BYTES,
  type LibraryAccessEvent,
  type LibraryAccessGrant,
  type LibraryBotFacet,
  type LibraryCategoryCounts,
  type LibraryFileCategory,
  type LibraryFolder,
  type LibraryItem,
  type LibraryItemKnowledgeDetail,
  type LibraryItemVersion,
  type LibraryKnowledgeScope,
  type LibraryPage,
  type LibraryPreview,
  type LibraryQuery,
  type LibrarySyncSummary,
  type LibraryWorkflowFacet,
  type ReplaceLibraryFileInput,
  type SaveDeliverableInput,
  type SetLibraryAccessInput,
  type UploadLibraryFileInput,
} from './libraryApi';

export const BROWSER_LIBRARY_STORAGE_KEY = 'mbots-v2-library-preview-v1';
const MAX_CSV_ROWS = 200;
const MAX_CSV_COLS = 50;
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;
const MAX_IMAGE_PREVIEW_BYTES = 10 * 1024 * 1024;
const MAX_SNIPPET_CHARS = 400;

interface StoredLibraryFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredLibraryItem {
  id: string;
  title: string;
  filename: string;
  ext: string;
  fileCategory: LibraryFileCategory;
  mimeType: string;
  byteSize: number;
  sha256: string | null;
  sourceKind: 'upload' | 'bot_output';
  storageKind: 'managed_upload' | 'minion_workspace' | 'archived_workspace';
  relPath: string;
  folderId: string | null;
  minionId: string | null;
  minionNameSnapshot: string | null;
  minionRoleSnapshot: string | null;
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
  currentVersion?: number;
  knowledgeScope?: LibraryKnowledgeScope;
  requiresIsolation?: boolean;
  createdAt: number;
  updatedAt: number;
  modifiedAt: number;
}

interface StoredLibraryGrant {
  id: string;
  itemId: string;
  grantKind: 'role' | 'minion';
  targetId: string;
  createdAt: number;
}

interface BrowserLibraryState {
  folders: StoredLibraryFolder[];
  items: StoredLibraryItem[];
  versions: LibraryItemVersion[];
  grants: StoredLibraryGrant[];
  events: LibraryAccessEvent[];
  payloadBase64ById: Record<string, string>;
}

let memoryFallbackPayloads = new Map<string, string>();
let lastResetEpoch = 0;

function versionPayloadKey(itemId: string, versionNumber: number): string {
  return `${itemId}:v${versionNumber}`;
}

function syncResetEpoch(): void {
  const cur = (globalThis as { __mbotsBrowserResetEpoch?: number }).__mbotsBrowserResetEpoch ?? 0;
  if (cur !== lastResetEpoch) {
    lastResetEpoch = cur;
    memoryFallbackPayloads = new Map();
  }
}

function emptyState(): BrowserLibraryState {
  return {
    folders: [],
    items: [],
    versions: [],
    grants: [],
    events: [],
    payloadBase64ById: {},
  };
}

function readState(): BrowserLibraryState {
  syncResetEpoch();
  try {
    const raw = window.localStorage.getItem(BROWSER_LIBRARY_STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<BrowserLibraryState>;
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const versions = Array.isArray(parsed.versions) ? [...parsed.versions] : [];
    const existingVerItemIds = new Set(versions.map((v) => v.itemId));
    for (const item of items) {
      if (!existingVerItemIds.has(item.id)) {
        versions.push({
          id: `v1-${item.id}`,
          itemId: item.id,
          versionNumber: item.currentVersion ?? 1,
          filename: item.filename,
          ext: item.ext,
          fileCategory: item.fileCategory,
          mimeType: item.mimeType,
          byteSize: item.byteSize,
          sha256: item.sha256,
          storageKind: item.storageKind,
          relPath: item.relPath,
          snippet: item.snippet,
          changeNote: 'Initial version',
          restoredFromVersion: null,
          createdBy: item.sourceKind === 'bot_output' ? (item.minionNameSnapshot ?? 'bot') : 'owner',
          createdAt: item.createdAt,
        });
      }
    }
    return {
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      items,
      versions,
      grants: Array.isArray(parsed.grants) ? parsed.grants : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      payloadBase64ById:
        parsed.payloadBase64ById && typeof parsed.payloadBase64ById === 'object'
          ? parsed.payloadBase64ById
          : {},
    };
  } catch {
    return emptyState();
  }
}

function writeState(state: BrowserLibraryState): void {
  syncResetEpoch();
  try {
    window.localStorage.setItem(BROWSER_LIBRARY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Keep heavy payloads in memory fallback if localStorage quota is tight.
    const slimPayloads: Record<string, string> = {};
    for (const [id, b64] of Object.entries(state.payloadBase64ById)) {
      memoryFallbackPayloads.set(id, b64);
      if (b64.length <= 24_000) {
        slimPayloads[id] = b64;
      }
    }
    try {
      window.localStorage.setItem(
        BROWSER_LIBRARY_STORAGE_KEY,
        JSON.stringify({ ...state, payloadBase64ById: slimPayloads }),
      );
    } catch {
      // Best-effort browser preview storage.
    }
  }
}

function randomId(prefix: string): string {
  const rand = Math.random().toString(16).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

const EXCLUDED_EXACT = new Set([
  'agents.md',
  'memory.md',
  'run-log.md',
  'minion.json',
  'mbots.db',
  'mbots.db-wal',
  'mbots.db-shm',
  'thumbs.db',
  'desktop.ini',
  'cookies',
  'cookies-journal',
  'login data',
  'web data',
  'local state',
  'auth.json',
  'token.json',
  'tokens.json',
  'credentials',
  'credentials.json',
  'credentials.yml',
  'credentials.yaml',
  'credentials.toml',
  'credentials.txt',
  'secrets.json',
  'secrets.yml',
  'secrets.yaml',
  'secrets.env',
  'service-account.json',
  'service_account.json',
  'id_rsa',
  'id_rsa.pub',
  'id_ed25519',
  'id_ed25519.pub',
  'id_ecdsa',
  'id_ecdsa.pub',
  'id_dsa',
  'id_dsa.pub',
  'known_hosts',
  'authorized_keys',
]);

const EXCLUDED_SUFFIXES = [
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.kdbx',
  '.jks',
  '.keystore',
  '.sqlite',
  '.sqlite3',
  '.db-wal',
  '.db-shm',
];

export function isExcludedFilename(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.startsWith('.')) return true;
  const lower = trimmed.toLowerCase();
  if (EXCLUDED_EXACT.has(lower)) return true;
  if (lower.startsWith('client_secret') && lower.endsWith('.json')) return true;
  return EXCLUDED_SUFFIXES.some((s) => lower.endsWith(s));
}

function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function stripDisallowedFilenameChars(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    const ch = s[i]!;
    if (code <= 0x1f || code === 0x7f || '<>:"/\\|?*'.includes(ch)) {
      out += '-';
    } else {
      out += ch;
    }
  }
  return out;
}

function sanitizeFilename(raw: string): string {
  const base = raw.trim().split(/[/\\]/).pop()?.trim() ?? '';
  if (!base) throw new Error('Choose a file with a valid filename.');
  if (base.startsWith('.')) {
    throw new Error('Hidden system files cannot be uploaded to Library.');
  }
  if (isExcludedFilename(base)) {
    throw new Error('Internal system or credential files cannot be uploaded to Library.');
  }
  const cleaned = stripDisallowedFilenameChars(base)
    .trim()
    .replace(/^\.+|\.+$/g, '');
  if (!cleaned || isExcludedFilename(cleaned)) {
    throw new Error('Choose a file with a valid filename.');
  }
  const dot = cleaned.lastIndexOf('.');
  const hasExt = dot > 0 && cleaned.length - dot - 1 <= 16;
  const stem = hasExt ? cleaned.slice(0, dot) : cleaned;
  const ext = hasExt ? cleaned.slice(dot + 1) : null;
  const safeStem = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem)
    ? `file-${stem}`
    : stem;
  const finalName = ext
    ? `${safeStem.slice(0, Math.max(8, 120 - ext.length - 1)).replace(/[ .]+$/, '')}.${ext}`
    : safeStem.slice(0, 120).replace(/[ .]+$/, '');
  if (!finalName || isExcludedFilename(finalName)) {
    throw new Error('Choose a file with a valid filename.');
  }
  return finalName;
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'deliverable';
}

function classifyFile(filename: string): {
  ext: string;
  fileCategory: LibraryFileCategory;
  mimeType: string;
} {
  const dot = filename.lastIndexOf('.');
  const ext =
    dot > 0 && filename.length - dot - 1 <= 16 ? filename.slice(dot + 1).toLowerCase() : '';
  switch (ext) {
    case 'md':
    case 'markdown':
      return { ext, fileCategory: 'document', mimeType: 'text/markdown' };
    case 'txt':
    case 'log':
      return { ext, fileCategory: 'document', mimeType: 'text/plain' };
    case 'rtf':
      return { ext, fileCategory: 'document', mimeType: 'application/rtf' };
    case 'pdf':
      return { ext, fileCategory: 'document', mimeType: 'application/pdf' };
    case 'doc':
      return { ext, fileCategory: 'document', mimeType: 'application/msword' };
    case 'docx':
      return {
        ext,
        fileCategory: 'document',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
    case 'odt':
      return { ext, fileCategory: 'document', mimeType: 'application/vnd.oasis.opendocument.text' };
    case 'csv':
      return { ext, fileCategory: 'spreadsheet', mimeType: 'text/csv' };
    case 'tsv':
      return { ext, fileCategory: 'spreadsheet', mimeType: 'text/tab-separated-values' };
    case 'xlsx':
      return {
        ext,
        fileCategory: 'spreadsheet',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    case 'xls':
      return { ext, fileCategory: 'spreadsheet', mimeType: 'application/vnd.ms-excel' };
    case 'ods':
      return {
        ext,
        fileCategory: 'spreadsheet',
        mimeType: 'application/vnd.oasis.opendocument.spreadsheet',
      };
    case 'png':
      return { ext, fileCategory: 'image', mimeType: 'image/png' };
    case 'jpg':
    case 'jpeg':
      return { ext, fileCategory: 'image', mimeType: 'image/jpeg' };
    case 'webp':
      return { ext, fileCategory: 'image', mimeType: 'image/webp' };
    case 'gif':
      return { ext, fileCategory: 'image', mimeType: 'image/gif' };
    case 'bmp':
      return { ext, fileCategory: 'image', mimeType: 'image/bmp' };
    case 'svg':
      return { ext, fileCategory: 'image', mimeType: 'image/svg+xml' };
    case 'ico':
      return { ext, fileCategory: 'image', mimeType: 'image/x-icon' };
    case 'avif':
      return { ext, fileCategory: 'image', mimeType: 'image/avif' };
    case 'json':
    case 'jsonl':
      return { ext, fileCategory: 'code', mimeType: 'application/json' };
    case 'yaml':
    case 'yml':
      return { ext, fileCategory: 'code', mimeType: 'text/yaml' };
    case 'toml':
      return { ext, fileCategory: 'code', mimeType: 'application/toml' };
    case 'xml':
      return { ext, fileCategory: 'code', mimeType: 'application/xml' };
    case 'html':
    case 'htm':
      return { ext, fileCategory: 'code', mimeType: 'text/html' };
    case 'css':
    case 'scss':
      return { ext, fileCategory: 'code', mimeType: 'text/css' };
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'jsx':
      return { ext, fileCategory: 'code', mimeType: 'text/javascript' };
    case 'ts':
    case 'tsx':
      return { ext, fileCategory: 'code', mimeType: 'text/typescript' };
    case 'py':
    case 'rs':
    case 'go':
    case 'java':
    case 'c':
    case 'h':
    case 'cpp':
    case 'hpp':
    case 'cs':
    case 'rb':
    case 'php':
    case 'sh':
    case 'ps1':
    case 'sql':
    case 'graphql':
      return { ext, fileCategory: 'code', mimeType: 'text/plain' };
    case 'mp3':
      return { ext, fileCategory: 'media', mimeType: 'audio/mpeg' };
    case 'wav':
      return { ext, fileCategory: 'media', mimeType: 'audio/wav' };
    case 'ogg':
      return { ext, fileCategory: 'media', mimeType: 'audio/ogg' };
    case 'm4a':
      return { ext, fileCategory: 'media', mimeType: 'audio/mp4' };
    case 'mp4':
      return { ext, fileCategory: 'media', mimeType: 'video/mp4' };
    case 'webm':
      return { ext, fileCategory: 'media', mimeType: 'video/webm' };
    default:
      return { ext, fileCategory: 'other', mimeType: 'application/octet-stream' };
  }
}

function defaultTitle(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const stem = dot > 0 && filename.length - dot - 1 <= 16 ? filename.slice(0, dot) : filename;
  const clean = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (clean || filename).slice(0, 140);
}

function validateFolderName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Folder name is required.');
  if (hasControlChar(trimmed)) throw new Error('Keep the folder name on one line.');
  if (trimmed.length > 80) throw new Error('Folder name must be 80 characters or fewer.');
  if (trimmed === '.' || trimmed === '..' || /[/\\]/.test(trimmed)) {
    throw new Error('Folder name cannot contain path separators.');
  }
  return trimmed;
}

function validateTitle(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('Title is required.');
  if (hasControlChar(trimmed)) throw new Error('Keep the title on one line.');
  if (trimmed.length > 140) throw new Error('Title must be 140 characters or fewer.');
  return trimmed;
}

function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array();
  const binary = atob(cleaned);
  if (binary.length > MAX_LIBRARY_UPLOAD_BYTES) {
    throw new Error('Keep uploaded files under 50 MB.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function simpleHashHex(bytes: Uint8Array): string {
  // Deterministic 64-hex preview fingerprint for browser fallback (desktop uses Rust SHA-256).
  let h1 = 0xdeadbeef ^ bytes.length;
  let h2 = 0x41c6ce57 ^ bytes.length;
  for (let i = 0; i < bytes.length; i += 1) {
    const ch = bytes[i]!;
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`.repeat(4);
}

const TEXTUAL_EXTS = new Set([
  'md', 'markdown', 'txt', 'log', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'xml',
  'html', 'htm', 'css', 'scss', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rs', 'go', 'java',
  'c', 'h', 'cpp', 'hpp', 'cs', 'rb', 'php', 'sh', 'ps1', 'sql', 'graphql',
]);

function extractSnippet(ext: string, bytes: Uint8Array): string {
  if (!TEXTUAL_EXTS.has(ext) || bytes.length === 0) return '';
  const slice = bytes.subarray(0, Math.min(bytes.length, 64 * 1024));
  for (let i = 0; i < slice.length; i += 1) {
    if (slice[i] === 0) return '';
  }
  const raw = new TextDecoder('utf-8', { fatal: false }).decode(slice);
  const cleaned = raw
    .replace(/^\uFEFF/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .replace(/### /g, '')
    .replace(/## /g, '')
    .replace(/# /g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= MAX_SNIPPET_CHARS) return cleaned;
  const head = cleaned.slice(0, MAX_SNIPPET_CHARS - 1);
  const lastSpace = head.lastIndexOf(' ');
  return `${lastSpace > 40 ? head.slice(0, lastSpace) : head}…`;
}

export function parseDelimitedTable(text: string, delimiter: ',' | '\t') {
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const allRows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      allRows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      allRows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    allRows.push(row);
  }
  while (allRows.length > 0 && allRows[allRows.length - 1]!.every((c) => !c.trim())) {
    allRows.pop();
  }
  if (allRows.length === 0) {
    return {
      headers: [] as string[],
      rows: [] as string[][],
      totalRows: 0,
      totalCols: 0,
      truncatedRows: false,
      truncatedCols: false,
    };
  }
  const totalCols = allRows.reduce((m, r) => Math.max(m, r.length), 0);
  const truncatedCols = totalCols > MAX_CSV_COLS;
  const keepCols = Math.min(totalCols, MAX_CSV_COLS);
  const rawHeaders = allRows[0] ?? [];
  const headers: string[] = [];
  for (let c = 0; c < keepCols; c += 1) {
    const val = (rawHeaders[c] ?? '').trim();
    headers.push(val || `Column ${c + 1}`);
  }
  const dataRows = allRows.slice(1);
  const totalRows = dataRows.length;
  const truncatedRows = totalRows > MAX_CSV_ROWS;
  const rows = dataRows.slice(0, MAX_CSV_ROWS).map((r) => {
    const out: string[] = [];
    for (let c = 0; c < keepCols; c += 1) {
      out.push(r[c] ?? '');
    }
    return out;
  });
  return { headers, rows, totalRows, totalCols, truncatedRows, truncatedCols };
}

function hydrateGrantsForItem(
  itemId: string,
  grants: StoredLibraryGrant[],
  runtime: BrowserRuntime,
): LibraryAccessGrant[] {
  const db = runtime.readBrowserDb();
  return grants
    .filter((g) => g.itemId === itemId)
    .map((g) => {
      if (g.grantKind === 'role') {
        const role = db.roles.find((r) => r.id === g.targetId);
        return {
          ...g,
          targetName: role?.name ?? g.targetId,
          targetRoleName: null,
        };
      }
      const m = db.minions.find((x) => x.id === g.targetId);
      const mr = m ? db.roles.find((r) => r.id === m.roleId) : undefined;
      return {
        ...g,
        targetName: m?.name ?? g.targetId,
        targetRoleName: mr?.name ?? null,
      };
    })
    .sort((a, b) => {
      if (a.grantKind !== b.grantKind) return a.grantKind === 'role' ? -1 : 1;
      return a.targetName.toLowerCase().localeCompare(b.targetName.toLowerCase());
    });
}

function hydrateItem(
  raw: StoredLibraryItem,
  foldersById: Map<string, StoredLibraryFolder>,
  grants: StoredLibraryGrant[],
  runtime: BrowserRuntime,
): LibraryItem {
  const db = runtime.readBrowserDb();
  const minion = raw.minionId ? db.minions.find((m) => m.id === raw.minionId) : undefined;
  const role = minion ? db.roles.find((r) => r.id === minion.roleId) : undefined;
  const auto = raw.automationId ? db.automations.find((a) => a.id === raw.automationId) : undefined;
  const wf = raw.workflowId ? db.browserWorkflows.find((w) => w.id === raw.workflowId) : undefined;
  const folder = raw.folderId ? foldersById.get(raw.folderId) : undefined;

  return {
    ...raw,
    currentVersion: raw.currentVersion ?? 1,
    knowledgeScope: raw.knowledgeScope ?? 'private',
    requiresIsolation: Boolean(raw.requiresIsolation),
    grants: hydrateGrantsForItem(raw.id, grants, runtime),
    folderName: folder?.name ?? null,
    minionNameSnapshot: minion?.name ?? raw.minionNameSnapshot,
    minionRoleSnapshot: role?.name ?? raw.minionRoleSnapshot,
    minionCharacterId: minion?.characterId ?? null,
    minionPaletteId: minion?.paletteId ?? null,
    automationNameSnapshot: auto?.name ?? raw.automationNameSnapshot,
    workflowNameSnapshot: wf?.name ?? raw.workflowNameSnapshot,
  };
}

export function browserListLibraryItems(
  runtime: BrowserRuntime,
  query?: LibraryQuery,
): LibraryPage {
  const state = readState();
  const foldersById = new Map(state.folders.map((f) => [f.id, f]));
  const hydrated = state.items.map((item) => hydrateItem(item, foldersById, state.grants, runtime));

  // Facets & counts computed across full library
  const counts: LibraryCategoryCounts = {
    all: hydrated.length,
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
  const folderItemCounts = new Map<string, number>();
  const botsMap = new Map<string, LibraryBotFacet>();
  const wfMap = new Map<string, LibraryWorkflowFacet>();

  for (const item of hydrated) {
    if (item.sourceKind === 'upload') counts.uploads += 1;
    else counts.botOutputs += 1;
    if (item.minionArchived) counts.archived += 1;
    if (item.knowledgeScope === 'selected' || item.knowledgeScope === 'team') {
      counts.sharedKnowledge += 1;
    }
    if (item.knowledgeScope === 'selected' || item.requiresIsolation) {
      counts.restricted += 1;
    }
    if (item.knowledgeScope === 'private') {
      counts.privateOnly += 1;
    }
    counts[item.fileCategory] += 1;
    if (item.folderId) {
      folderItemCounts.set(item.folderId, (folderItemCounts.get(item.folderId) ?? 0) + 1);
    }
    if (item.minionId || item.minionArchived || item.minionNameSnapshot) {
      const name = item.minionNameSnapshot?.trim();
      if (name) {
        const isArchived = item.minionArchived || !item.minionId;
        const key = isArchived ? `archived:${name.toLowerCase()}` : `active:${item.minionId}`;
        const prev = botsMap.get(key);
        if (prev) {
          prev.itemCount += 1;
        } else {
          botsMap.set(key, {
            key,
            minionId: isArchived ? null : item.minionId,
            name,
            roleName: item.minionRoleSnapshot,
            characterId: item.minionCharacterId,
            paletteId: item.minionPaletteId,
            archived: isArchived,
            itemCount: 1,
          });
        }
      }
    }
    if (item.automationNameSnapshot?.trim()) {
      const label = item.automationNameSnapshot.trim();
      const key = item.automationId
        ? `automation:${item.automationId}`
        : `automation_name:${label.toLowerCase()}`;
      const prev = wfMap.get(key);
      if (prev) prev.itemCount += 1;
      else wfMap.set(key, { key, kind: 'automation', label, itemCount: 1 });
    }
    if (item.workflowNameSnapshot?.trim()) {
      const label = item.workflowNameSnapshot.trim();
      const key = item.workflowId
        ? `workflow:${item.workflowId}`
        : `workflow_name:${label.toLowerCase()}`;
      const prev = wfMap.get(key);
      if (prev) prev.itemCount += 1;
      else wfMap.set(key, { key, kind: 'workflow', label, itemCount: 1 });
    }
  }

  const folders: LibraryFolder[] = [...state.folders]
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    .map((f) => ({
      ...f,
      itemCount: folderItemCounts.get(f.id) ?? 0,
    }));

  const bots = Array.from(botsMap.values()).sort((a, b) => {
    if (a.archived !== b.archived) return a.archived ? 1 : -1;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });

  const workflows = Array.from(wfMap.values()).sort((a, b) =>
    a.label.toLowerCase().localeCompare(b.label.toLowerCase()),
  );

  // Filter items
  const q = query ?? {};
  const searchTerm = q.search?.trim().toLowerCase() ?? '';
  const now = Date.now();
  const recentDelta =
    q.recentRange === '24h'
      ? 86_400_000
      : q.recentRange === '7d'
        ? 7 * 86_400_000
        : q.recentRange === '30d'
          ? 30 * 86_400_000
          : null;

  let filtered = hydrated.filter((item) => {
    if (searchTerm) {
      const hay = [
        item.title,
        item.filename,
        item.snippet,
        item.minionNameSnapshot ?? '',
        item.minionRoleSnapshot ?? '',
        item.folderName ?? '',
        item.automationNameSnapshot ?? '',
        item.workflowNameSnapshot ?? '',
      ]
        .join('\n')
        .toLowerCase();
      if (!hay.includes(searchTerm)) return false;
    }
    if (q.view === 'uploads' && item.sourceKind !== 'upload') return false;
    if (q.view === 'bot_outputs' && item.sourceKind !== 'bot_output') return false;
    if (q.view === 'archived' && !item.minionArchived) return false;
    if (q.view === 'shared' && item.knowledgeScope !== 'selected' && item.knowledgeScope !== 'team') {
      return false;
    }
    if (q.view === 'restricted' && item.knowledgeScope !== 'selected' && !item.requiresIsolation) {
      return false;
    }
    if (q.view === 'private' && item.knowledgeScope !== 'private') return false;
    if (q.accessFilter && q.accessFilter !== 'all') {
      if (q.accessFilter === 'shared' && item.knowledgeScope === 'private') return false;
      if (q.accessFilter === 'restricted' && item.knowledgeScope !== 'selected' && !item.requiresIsolation) {
        return false;
      }
      if (q.accessFilter === 'team' && item.knowledgeScope !== 'team') return false;
      if (q.accessFilter === 'private' && item.knowledgeScope !== 'private') return false;
    }
    if (q.folderId) {
      if (q.folderId === '__unfiled__' ? item.folderId !== null : item.folderId !== q.folderId) {
        return false;
      }
    }
    if (q.fileCategory && q.fileCategory !== 'all' && item.fileCategory !== q.fileCategory) {
      return false;
    }
    if (q.botKey && q.botKey !== 'all') {
      if (q.botKey === '__owner__') {
        if (item.sourceKind !== 'upload' || item.minionId || item.minionArchived) return false;
      } else if (q.botKey.startsWith('active:')) {
        const mid = q.botKey.slice('active:'.length);
        if (item.minionId !== mid || item.minionArchived) return false;
      } else if (q.botKey.startsWith('archived:')) {
        const name = q.botKey.slice('archived:'.length).toLowerCase();
        if (!item.minionArchived || (item.minionNameSnapshot ?? '').toLowerCase() !== name) {
          return false;
        }
      } else if (item.minionId !== q.botKey) {
        return false;
      }
    }
    if (recentDelta !== null && item.modifiedAt < now - recentDelta) {
      return false;
    }
    if (q.workflowKey && q.workflowKey !== 'all') {
      if (q.workflowKey.startsWith('automation:')) {
        if (item.automationId !== q.workflowKey.slice('automation:'.length)) return false;
      } else if (q.workflowKey.startsWith('workflow:')) {
        if (item.workflowId !== q.workflowKey.slice('workflow:'.length)) return false;
      } else if (q.workflowKey.startsWith('automation_name:')) {
        const target = q.workflowKey.slice('automation_name:'.length).toLowerCase();
        if ((item.automationNameSnapshot ?? '').toLowerCase() !== target) return false;
      } else if (q.workflowKey.startsWith('workflow_name:')) {
        const target = q.workflowKey.slice('workflow_name:'.length).toLowerCase();
        if ((item.workflowNameSnapshot ?? '').toLowerCase() !== target) return false;
      } else if (item.automationId !== q.workflowKey && item.workflowId !== q.workflowKey) {
        return false;
      }
    }
    return true;
  });

  if (q.sort === 'name_asc') {
    filtered = filtered.sort(
      (a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || b.modifiedAt - a.modifiedAt,
    );
  } else if (q.sort === 'size_desc') {
    filtered = filtered.sort((a, b) => b.byteSize - a.byteSize || b.modifiedAt - a.modifiedAt);
  } else {
    filtered = filtered.sort((a, b) => b.modifiedAt - a.modifiedAt || b.updatedAt - a.updatedAt);
  }

  const limit = Math.max(1, Math.min(200, q.limit ?? 50));
  const offset = Math.max(0, q.offset ?? 0);
  const totalCount = filtered.length;
  const pageItems = filtered.slice(offset, offset + limit);

  return {
    items: pageItems,
    totalCount,
    hasMore: offset + pageItems.length < totalCount,
    folders,
    bots,
    workflows,
    counts,
  };
}

export function browserSyncLibrary(): LibrarySyncSummary {
  const state = readState();
  return {
    indexedCount: state.items.length,
    newCount: 0,
    missingCount: state.items.filter((i) => i.missingOnDisk).length,
  };
}

export function browserUploadLibraryFile(
  runtime: BrowserRuntime,
  input: UploadLibraryFileInput,
): LibraryItem {
  const state = readState();
  const folderId = input.folderId?.trim() || null;
  if (folderId && !state.folders.some((f) => f.id === folderId)) {
    throw new Error('Selected Library folder does not exist.');
  }
  const filename = sanitizeFilename(input.filename);
  const b64 = input.contentBase64 ?? '';
  const bytes = base64ToBytes(b64);
  if (bytes.byteLength > MAX_LIBRARY_UPLOAD_BYTES) {
    throw new Error('Keep uploaded files under 50 MB.');
  }
  const { ext, fileCategory, mimeType } = classifyFile(filename);
  const title = input.title?.trim() ? validateTitle(input.title) : defaultTitle(filename);
  const id = randomId('lib');
  const now = Date.now();
  const stored: StoredLibraryItem = {
    id,
    title,
    filename,
    ext,
    fileCategory,
    mimeType,
    byteSize: bytes.byteLength,
    sha256: simpleHashHex(bytes),
    sourceKind: 'upload',
    storageKind: 'managed_upload',
    relPath: `.library/uploads/${id}/${filename}`,
    folderId,
    minionId: null,
    minionNameSnapshot: null,
    minionRoleSnapshot: null,
    minionArchived: false,
    threadId: null,
    messageId: null,
    channelId: null,
    automationId: null,
    automationNameSnapshot: null,
    automationRunId: null,
    workflowId: null,
    workflowNameSnapshot: null,
    snippet: extractSnippet(ext, bytes),
    missingOnDisk: false,
    currentVersion: 1,
    knowledgeScope: 'private',
    requiresIsolation: false,
    createdAt: now,
    updatedAt: now,
    modifiedAt: now,
  };
  stored.relPath = `.library/versions/${id}/v1/${filename}`;
  state.items.push(stored);
  state.versions.push({
    id: `v1-${id}`,
    itemId: id,
    versionNumber: 1,
    filename,
    ext,
    fileCategory,
    mimeType,
    byteSize: bytes.byteLength,
    sha256: stored.sha256,
    storageKind: 'managed_upload',
    relPath: stored.relPath,
    snippet: stored.snippet,
    changeNote: 'Initial version',
    restoredFromVersion: null,
    createdBy: 'owner',
    createdAt: now,
  });
  state.payloadBase64ById[id] = b64;
  state.payloadBase64ById[versionPayloadKey(id, 1)] = b64;
  memoryFallbackPayloads.set(id, b64);
  memoryFallbackPayloads.set(versionPayloadKey(id, 1), b64);
  writeState(state);
  return hydrateItem(stored, new Map(state.folders.map((f) => [f.id, f])), state.grants, runtime);
}

export function browserSaveDeliverableToLibrary(
  runtime: BrowserRuntime,
  input: SaveDeliverableInput,
): LibraryItem {
  const title = validateTitle(input.title);
  const content = input.content.trim();
  if (!content) throw new Error('Cannot save an empty deliverable to Library.');
  const db = runtime.readBrowserDb();
  const minion = db.minions.find((m) => m.id === input.minionId);
  if (!minion) throw new Error('Minion was not found.');
  const role = db.roles.find((r) => r.id === minion.roleId);
  const state = readState();
  const folderId = input.folderId?.trim() || null;
  if (folderId && !state.folders.some((f) => f.id === folderId)) {
    throw new Error('Selected Library folder does not exist.');
  }

  const requested = input.filename?.trim()
    ? sanitizeFilename(input.filename)
    : `${slugifyTitle(title)}.md`;
  let filename = requested;
  let suffix = 2;
  const existingRels = new Set(state.items.map((i) => i.relPath));
  while (existingRels.has(`${minion.folder}/deliverables/${filename}`)) {
    const dot = requested.lastIndexOf('.');
    filename =
      dot > 0
        ? `${requested.slice(0, dot)}-${suffix}${requested.slice(dot)}`
        : `${requested}-${suffix}`;
    suffix += 1;
  }

  const payloadText = content.endsWith('\n') ? content : `${content}\n`;
  const bytes = new TextEncoder().encode(payloadText);
  const b64 = utf8ToBase64(payloadText);
  const { ext, fileCategory, mimeType } = classifyFile(filename);

  const automationId = input.automationId?.trim() || null;
  const auto = automationId ? db.automations.find((a) => a.id === automationId) : undefined;
  const workflowId = input.workflowId?.trim() || auto?.workflowId || null;
  const wf = workflowId ? db.browserWorkflows.find((w) => w.id === workflowId) : undefined;

  const id = randomId('lib');
  const now = Date.now();
  const stored: StoredLibraryItem = {
    id,
    title,
    filename,
    ext,
    fileCategory,
    mimeType,
    byteSize: bytes.byteLength,
    sha256: simpleHashHex(bytes),
    sourceKind: 'bot_output',
    storageKind: 'minion_workspace',
    relPath: `${minion.folder}/deliverables/${filename}`,
    folderId,
    minionId: minion.id,
    minionNameSnapshot: minion.name,
    minionRoleSnapshot: role?.name ?? minion.roleId,
    minionArchived: false,
    threadId: input.threadId?.trim() || null,
    messageId: input.messageId?.trim() || null,
    channelId: input.channelId?.trim() || null,
    automationId,
    automationNameSnapshot: input.automationName?.trim() || auto?.name || null,
    automationRunId: input.automationRunId?.trim() || null,
    workflowId,
    workflowNameSnapshot: input.workflowName?.trim() || wf?.name || null,
    snippet: extractSnippet(ext, bytes),
    missingOnDisk: false,
    currentVersion: 1,
    knowledgeScope: 'private',
    requiresIsolation: false,
    createdAt: now,
    updatedAt: now,
    modifiedAt: now,
  };
  state.items.push(stored);
  state.versions.push({
    id: `v1-${id}`,
    itemId: id,
    versionNumber: 1,
    filename,
    ext,
    fileCategory,
    mimeType,
    byteSize: bytes.byteLength,
    sha256: stored.sha256,
    storageKind: 'minion_workspace',
    relPath: stored.relPath,
    snippet: stored.snippet,
    changeNote: 'Initial version',
    restoredFromVersion: null,
    createdBy: minion.name,
    createdAt: now,
  });
  state.payloadBase64ById[id] = b64;
  state.payloadBase64ById[versionPayloadKey(id, 1)] = b64;
  memoryFallbackPayloads.set(id, b64);
  memoryFallbackPayloads.set(versionPayloadKey(id, 1), b64);
  writeState(state);
  return hydrateItem(stored, new Map(state.folders.map((f) => [f.id, f])), state.grants, runtime);
}

export function browserGetLibraryItemPreview(id: string): LibraryPreview {
  return browserGetLibraryVersionPreview(id, null);
}

export function browserGetLibraryVersionPreview(
  id: string,
  versionNumber: number | null,
): LibraryPreview {
  const state = readState();
  const item = state.items.find((i) => i.id === id);
  if (!item) throw new Error('Library item was not found.');
  const currentVersion = item.currentVersion ?? 1;
  const targetVerNum = versionNumber ?? currentVersion;
  const ver = state.versions.find(
    (v) => v.itemId === id && v.versionNumber === targetVerNum,
  );
  if (versionNumber !== null && !ver) {
    throw new Error(`Version v${targetVerNum} was not found.`);
  }
  const isHistorical = targetVerNum !== currentVersion;
  const restoredFromVersion = ver?.restoredFromVersion ?? null;
  const metaSuffix = {
    versionNumber: targetVerNum,
    currentVersion,
    isHistorical,
    restoredFromVersion,
  };

  if (item.missingOnDisk && !isHistorical) {
    return {
      itemId: item.id,
      kind: 'missing',
      mimeType: ver?.mimeType ?? item.mimeType,
      byteSize: ver?.byteSize ?? item.byteSize,
      truncated: false,
      text: null,
      language: null,
      dataUrl: null,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice:
        'This file was moved or removed on disk. You can remove the entry from Library or restore the file in its folder.',
      ...metaSuffix,
    };
  }
  const vKey = versionPayloadKey(id, targetVerNum);
  const b64 =
    state.payloadBase64ById[vKey] ??
    memoryFallbackPayloads.get(vKey) ??
    (!isHistorical ? state.payloadBase64ById[id] ?? memoryFallbackPayloads.get(id) : undefined) ??
    '';
  const bytes = base64ToBytes(b64);
  const actualSize = bytes.byteLength || (ver?.byteSize ?? item.byteSize);
  const ext = ver?.ext ?? item.ext;
  const mimeType = ver?.mimeType ?? item.mimeType;
  const fileCategory = ver?.fileCategory ?? item.fileCategory;

  if (ext === 'md' || ext === 'markdown') {
    const truncated = bytes.byteLength > MAX_TEXT_PREVIEW_BYTES;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(
      bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES),
    );
    return {
      itemId: item.id,
      kind: 'markdown',
      mimeType,
      byteSize: actualSize,
      truncated,
      text,
      language: 'markdown',
      dataUrl: null,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice: truncated
        ? 'Showing the first 512 KB of this document. Open in your default app to view the full file.'
        : null,
      ...metaSuffix,
    };
  }

  if (ext === 'txt' || ext === 'log') {
    const truncated = bytes.byteLength > MAX_TEXT_PREVIEW_BYTES;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(
      bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES),
    );
    return {
      itemId: item.id,
      kind: 'text',
      mimeType,
      byteSize: actualSize,
      truncated,
      text,
      language: null,
      dataUrl: null,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice: truncated
        ? 'Showing the first 512 KB of this text file. Open in your default app to view the full file.'
        : null,
      ...metaSuffix,
    };
  }

  if (ext === 'csv' || ext === 'tsv') {
    const truncated = bytes.byteLength > MAX_TEXT_PREVIEW_BYTES;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(
      bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES),
    );
    const parsed = parseDelimitedTable(text, ext === 'tsv' ? '\t' : ',');
    const anyTrunc = truncated || parsed.truncatedRows || parsed.truncatedCols;
    return {
      itemId: item.id,
      kind: 'table',
      mimeType,
      byteSize: actualSize,
      truncated: anyTrunc,
      text: null,
      language: null,
      dataUrl: null,
      headers: parsed.headers,
      rows: parsed.rows,
      totalRows: parsed.totalRows,
      totalCols: parsed.totalCols,
      truncatedRows: parsed.truncatedRows,
      truncatedCols: parsed.truncatedCols,
      notice: anyTrunc
        ? `Showing up to ${MAX_CSV_ROWS} rows and ${MAX_CSV_COLS} columns (${parsed.totalRows} data rows × ${parsed.totalCols} columns parsed). Open in your default app for the complete sheet.`
        : null,
      ...metaSuffix,
    };
  }

  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico', 'avif'].includes(ext)) {
    if (actualSize > MAX_IMAGE_PREVIEW_BYTES) {
      return {
        ...unsupportedPreview(
          item,
          actualSize,
          'This image is larger than 10 MB. Open it in your default app to inspect at full resolution.',
        ),
        ...metaSuffix,
      };
    }
    return {
      itemId: item.id,
      kind: 'image',
      mimeType,
      byteSize: actualSize,
      truncated: false,
      text: null,
      language: null,
      dataUrl: `data:${mimeType};base64,${b64}`,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice: null,
      ...metaSuffix,
    };
  }

  if (ext === 'svg') {
    if (actualSize > MAX_TEXT_PREVIEW_BYTES) {
      return {
        ...unsupportedPreview(
          item,
          actualSize,
          'This SVG graphic is larger than 512 KB. Open it in your default app to inspect it.',
        ),
        ...metaSuffix,
      };
    }
    const source = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return {
      itemId: item.id,
      kind: 'svg',
      mimeType: 'image/svg+xml',
      byteSize: actualSize,
      truncated: false,
      text: source,
      language: 'xml',
      dataUrl: `data:image/svg+xml;base64,${b64}`,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice: 'Rendered safely as a static image with scripts disabled.',
      ...metaSuffix,
    };
  }

  if (fileCategory === 'code') {
    const truncated = bytes.byteLength > MAX_TEXT_PREVIEW_BYTES;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(
      bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES),
    );
    return {
      itemId: item.id,
      kind: 'code',
      mimeType,
      byteSize: actualSize,
      truncated,
      text,
      language: ext,
      dataUrl: null,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice: truncated
        ? 'Showing the first 512 KB of this source file. Open in your default app to view all lines.'
        : null,
      ...metaSuffix,
    };
  }

  if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext) && actualSize <= MAX_IMAGE_PREVIEW_BYTES) {
    return {
      itemId: item.id,
      kind: 'audio',
      mimeType,
      byteSize: actualSize,
      truncated: false,
      text: null,
      language: null,
      dataUrl: `data:${mimeType};base64,${b64}`,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice: null,
      ...metaSuffix,
    };
  }

  if (['mp4', 'webm'].includes(ext) && actualSize <= MAX_IMAGE_PREVIEW_BYTES) {
    return {
      itemId: item.id,
      kind: 'video',
      mimeType,
      byteSize: actualSize,
      truncated: false,
      text: null,
      language: null,
      dataUrl: `data:${mimeType};base64,${b64}`,
      headers: null,
      rows: null,
      totalRows: null,
      totalCols: null,
      truncatedRows: null,
      truncatedCols: null,
      notice: null,
      ...metaSuffix,
    };
  }

  const notice =
    ext === 'pdf'
      ? 'Built-in preview isn’t available for PDF documents. Open in your default app or reveal it in its folder.'
      : ['xlsx', 'xls', 'ods', 'numbers'].includes(ext)
        ? 'Built-in table preview supports CSV and TSV sheets. Open this binary spreadsheet in your default app.'
        : 'Built-in preview isn’t available for this file format. Open in your default app or show it in its folder.';
  return {
    ...unsupportedPreview(item, actualSize, notice),
    ...metaSuffix,
  };
}

function unsupportedPreview(
  item: StoredLibraryItem,
  byteSize: number,
  notice: string,
): LibraryPreview {
  return {
    itemId: item.id,
    kind: 'unsupported',
    mimeType: item.mimeType,
    byteSize,
    truncated: false,
    text: null,
    language: null,
    dataUrl: null,
    headers: null,
    rows: null,
    totalRows: null,
    totalCols: null,
    truncatedRows: null,
    truncatedCols: null,
    notice,
  };
}

export function browserCreateLibraryFolder(name: string, parentId: string | null): LibraryFolder {
  const cleanName = validateFolderName(name);
  const state = readState();
  const cleanParent = parentId?.trim() || null;
  if (cleanParent && !state.folders.some((f) => f.id === cleanParent)) {
    throw new Error('Parent folder does not exist.');
  }
  if (
    state.folders.some(
      (f) => f.parentId === cleanParent && f.name.toLowerCase() === cleanName.toLowerCase(),
    )
  ) {
    throw new Error(`A folder named '${cleanName}' already exists.`);
  }
  const now = Date.now();
  const folder: StoredLibraryFolder = {
    id: randomId('folder'),
    name: cleanName,
    parentId: cleanParent,
    createdAt: now,
    updatedAt: now,
  };
  state.folders.push(folder);
  writeState(state);
  return { ...folder, itemCount: 0 };
}

export function browserRenameLibraryFolder(id: string, name: string): LibraryFolder {
  const cleanName = validateFolderName(name);
  const state = readState();
  const existing = state.folders.find((f) => f.id === id);
  if (!existing) throw new Error('Folder was not found.');
  if (
    state.folders.some(
      (f) =>
        f.id !== id &&
        f.parentId === existing.parentId &&
        f.name.toLowerCase() === cleanName.toLowerCase(),
    )
  ) {
    throw new Error(`A folder named '${cleanName}' already exists.`);
  }
  const now = Date.now();
  const updated: StoredLibraryFolder = { ...existing, name: cleanName, updatedAt: now };
  state.folders = state.folders.map((f) => (f.id === id ? updated : f));
  writeState(state);
  return {
    ...updated,
    itemCount: state.items.filter((i) => i.folderId === id).length,
  };
}

export function browserDeleteLibraryFolder(id: string): void {
  const state = readState();
  if (!state.folders.some((f) => f.id === id)) throw new Error('Folder was not found.');
  state.folders = state.folders
    .filter((f) => f.id !== id)
    .map((f) => (f.parentId === id ? { ...f, parentId: null } : f));
  state.items = state.items.map((i) => (i.folderId === id ? { ...i, folderId: null } : i));
  writeState(state);
}

export function browserUpdateLibraryItem(
  runtime: BrowserRuntime,
  input: { id: string; title?: string; folderId?: string | null },
): LibraryItem {
  const state = readState();
  const existing = state.items.find((i) => i.id === input.id);
  if (!existing) throw new Error('Library item was not found.');
  const nextTitle = input.title !== undefined ? validateTitle(input.title) : existing.title;
  let nextFolderId = existing.folderId;
  if ('folderId' in input) {
    const trimmed = input.folderId?.trim() || null;
    if (trimmed && !state.folders.some((f) => f.id === trimmed)) {
      throw new Error('Selected Library folder does not exist.');
    }
    nextFolderId = trimmed;
  }
  const updated: StoredLibraryItem = {
    ...existing,
    title: nextTitle,
    folderId: nextFolderId,
    updatedAt: Date.now(),
  };
  state.items = state.items.map((i) => (i.id === input.id ? updated : i));
  writeState(state);
  return hydrateItem(updated, new Map(state.folders.map((f) => [f.id, f])), state.grants, runtime);
}

export function browserDeleteLibraryItem(id: string): void {
  const state = readState();
  if (!state.items.some((i) => i.id === id)) throw new Error('Library item was not found.');
  state.items = state.items.filter((i) => i.id !== id);
  state.versions = state.versions.filter((v) => v.itemId !== id);
  state.grants = state.grants.filter((g) => g.itemId !== id);
  delete state.payloadBase64ById[id];
  memoryFallbackPayloads.delete(id);
  for (const key of Object.keys(state.payloadBase64ById)) {
    if (key.startsWith(`${id}:v`)) {
      delete state.payloadBase64ById[key];
      memoryFallbackPayloads.delete(key);
    }
  }
  writeState(state);
}

// ---- Bucket B.10 · Browser Versions, Shared Knowledge & Live Access Parity ----

function appendBrowserAccessEvent(
  state: BrowserLibraryState,
  ev: Omit<LibraryAccessEvent, 'id' | 'createdAt'>,
): LibraryAccessEvent {
  const full: LibraryAccessEvent = {
    ...ev,
    id: randomId('lae'),
    createdAt: Date.now(),
  };
  state.events.unshift(full);
  if (state.events.length > 300) {
    state.events = state.events.slice(0, 300);
  }
  return full;
}

export function browserWorkspaceRequiresKnowledgeIsolation(): boolean {
  const state = readState();
  return state.items.some(
    (item) => item.knowledgeScope === 'selected' || Boolean(item.requiresIsolation),
  );
}

export function browserGetLibraryItemKnowledgeDetail(
  runtime: BrowserRuntime,
  itemId: string,
): LibraryItemKnowledgeDetail {
  const state = readState();
  const raw = state.items.find((i) => i.id === itemId);
  if (!raw) throw new Error('Library item was not found.');
  const item = hydrateItem(raw, new Map(state.folders.map((f) => [f.id, f])), state.grants, runtime);
  const versions = state.versions
    .filter((v) => v.itemId === itemId)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const isProtected = item.knowledgeScope === 'selected' || item.requiresIsolation;
  const recentEvents = state.events
    .filter((e) => e.itemId === itemId || (isProtected && e.itemId === null && e.outcome === 'blocked'))
    .slice(0, 30);
  return {
    item,
    versions,
    grants: item.grants,
    recentEvents,
    workspaceIsolationActive: browserWorkspaceRequiresKnowledgeIsolation(),
  };
}

export function browserReplaceLibraryFile(
  runtime: BrowserRuntime,
  input: ReplaceLibraryFileInput,
): LibraryItemKnowledgeDetail {
  const state = readState();
  const existing = state.items.find((i) => i.id === input.itemId);
  if (!existing) throw new Error('Library item was not found.');
  const filename = sanitizeFilename(input.filename);
  const b64 = input.contentBase64 ?? '';
  const bytes = base64ToBytes(b64);
  if (bytes.byteLength > MAX_LIBRARY_UPLOAD_BYTES) {
    throw new Error('Keep uploaded files under 50 MB.');
  }

  const prevVerNum = existing.currentVersion ?? 1;
  const prevKey = versionPayloadKey(existing.id, prevVerNum);
  if (!state.payloadBase64ById[prevKey] && !memoryFallbackPayloads.has(prevKey)) {
    const legacy = state.payloadBase64ById[existing.id] ?? memoryFallbackPayloads.get(existing.id);
    if (legacy !== undefined) {
      state.payloadBase64ById[prevKey] = legacy;
      memoryFallbackPayloads.set(prevKey, legacy);
    }
  }

  const maxVer = state.versions
    .filter((v) => v.itemId === existing.id)
    .reduce((m, v) => Math.max(m, v.versionNumber), prevVerNum);
  const nextVersion = maxVer + 1;
  const { ext, fileCategory, mimeType } = classifyFile(filename);
  const nextTitle = input.title?.trim() ? validateTitle(input.title) : existing.title;
  const cleanNote = (input.changeNote ?? '').trim().slice(0, 240);
  const hash = simpleHashHex(bytes);
  const snippet = extractSnippet(ext, bytes);
  const now = Date.now();
  const relPath = `.library/versions/${existing.id}/v${nextVersion}/${filename}`;

  state.versions.push({
    id: randomId('ver'),
    itemId: existing.id,
    versionNumber: nextVersion,
    filename,
    ext,
    fileCategory,
    mimeType,
    byteSize: bytes.byteLength,
    sha256: hash,
    storageKind: 'managed_upload',
    relPath,
    snippet,
    changeNote: cleanNote,
    restoredFromVersion: null,
    createdBy: 'owner',
    createdAt: now,
  });

  const updated: StoredLibraryItem = {
    ...existing,
    title: nextTitle,
    filename,
    ext,
    fileCategory,
    mimeType,
    byteSize: bytes.byteLength,
    sha256: hash,
    storageKind: 'managed_upload',
    relPath,
    snippet,
    missingOnDisk: false,
    currentVersion: nextVersion,
    updatedAt: now,
    modifiedAt: now,
  };
  state.items = state.items.map((i) => (i.id === existing.id ? updated : i));
  state.payloadBase64ById[existing.id] = b64;
  state.payloadBase64ById[versionPayloadKey(existing.id, nextVersion)] = b64;
  memoryFallbackPayloads.set(existing.id, b64);
  memoryFallbackPayloads.set(versionPayloadKey(existing.id, nextVersion), b64);

  appendBrowserAccessEvent(state, {
    itemId: existing.id,
    itemTitleSnapshot: nextTitle,
    versionNumber: nextVersion,
    minionId: null,
    minionNameSnapshot: null,
    roleNameSnapshot: null,
    action: 'replace',
    outcome: 'recorded',
    providerId: null,
    reason: cleanNote
      ? `Uploaded v${nextVersion}: ${cleanNote}`
      : `Uploaded replacement version v${nextVersion}`,
    threadId: null,
    messageId: null,
  });

  writeState(state);
  return browserGetLibraryItemKnowledgeDetail(runtime, existing.id);
}

export function browserRestoreLibraryVersion(
  runtime: BrowserRuntime,
  itemId: string,
  targetVersion: number,
  changeNote: string | null,
): LibraryItemKnowledgeDetail {
  const state = readState();
  const existing = state.items.find((i) => i.id === itemId);
  if (!existing) throw new Error('Library item was not found.');
  const sourceVer = state.versions.find(
    (v) => v.itemId === itemId && v.versionNumber === targetVersion,
  );
  if (!sourceVer) throw new Error(`Version v${targetVersion} was not found.`);

  const prevVerNum = existing.currentVersion ?? 1;
  const prevKey = versionPayloadKey(existing.id, prevVerNum);
  if (!state.payloadBase64ById[prevKey] && !memoryFallbackPayloads.has(prevKey)) {
    const legacy = state.payloadBase64ById[existing.id] ?? memoryFallbackPayloads.get(existing.id);
    if (legacy !== undefined) {
      state.payloadBase64ById[prevKey] = legacy;
      memoryFallbackPayloads.set(prevKey, legacy);
    }
  }

  const sourceKey = versionPayloadKey(itemId, targetVersion);
  const sourceB64 =
    state.payloadBase64ById[sourceKey] ??
    memoryFallbackPayloads.get(sourceKey) ??
    (targetVersion === 1 ? state.payloadBase64ById[itemId] ?? memoryFallbackPayloads.get(itemId) : undefined);
  if (sourceB64 === undefined) {
    throw new Error("That version's file could not be found on disk.");
  }

  const maxVer = state.versions
    .filter((v) => v.itemId === existing.id)
    .reduce((m, v) => Math.max(m, v.versionNumber), prevVerNum);
  const nextVersion = maxVer + 1;
  const now = Date.now();
  const relPath = `.library/versions/${existing.id}/v${nextVersion}/${sourceVer.filename}`;
  const note = changeNote?.trim() || `Restored from v${targetVersion}`;

  state.versions.push({
    id: randomId('ver'),
    itemId: existing.id,
    versionNumber: nextVersion,
    filename: sourceVer.filename,
    ext: sourceVer.ext,
    fileCategory: sourceVer.fileCategory,
    mimeType: sourceVer.mimeType,
    byteSize: sourceVer.byteSize,
    sha256: sourceVer.sha256,
    storageKind: 'managed_upload',
    relPath,
    snippet: sourceVer.snippet,
    changeNote: note,
    restoredFromVersion: targetVersion,
    createdBy: 'owner',
    createdAt: now,
  });

  const updated: StoredLibraryItem = {
    ...existing,
    filename: sourceVer.filename,
    ext: sourceVer.ext,
    fileCategory: sourceVer.fileCategory,
    mimeType: sourceVer.mimeType,
    byteSize: sourceVer.byteSize,
    sha256: sourceVer.sha256,
    storageKind: 'managed_upload',
    relPath,
    snippet: sourceVer.snippet,
    missingOnDisk: false,
    currentVersion: nextVersion,
    updatedAt: now,
    modifiedAt: now,
  };
  state.items = state.items.map((i) => (i.id === existing.id ? updated : i));
  state.payloadBase64ById[existing.id] = sourceB64;
  state.payloadBase64ById[versionPayloadKey(existing.id, nextVersion)] = sourceB64;
  memoryFallbackPayloads.set(existing.id, sourceB64);
  memoryFallbackPayloads.set(versionPayloadKey(existing.id, nextVersion), sourceB64);

  appendBrowserAccessEvent(state, {
    itemId: existing.id,
    itemTitleSnapshot: existing.title,
    versionNumber: nextVersion,
    minionId: null,
    minionNameSnapshot: null,
    roleNameSnapshot: null,
    action: 'restore',
    outcome: 'recorded',
    providerId: null,
    reason: `Restored version v${targetVersion} as v${nextVersion}`,
    threadId: null,
    messageId: null,
  });

  writeState(state);
  return browserGetLibraryItemKnowledgeDetail(runtime, existing.id);
}

export function browserSetLibraryItemAccess(
  runtime: BrowserRuntime,
  input: SetLibraryAccessInput,
): LibraryItemKnowledgeDetail {
  const state = readState();
  const existing = state.items.find((i) => i.id === input.itemId);
  if (!existing) throw new Error('Library item was not found.');

  const scope = input.knowledgeScope;
  if (!['private', 'selected', 'team'].includes(scope)) {
    throw new Error('Choose Owner only, Selected roles & bots, or All bots.');
  }
  const cleanRoles = Array.from(new Set(input.roleIds.map((s) => s.trim()).filter(Boolean)));
  const cleanMinions = Array.from(new Set(input.minionIds.map((s) => s.trim()).filter(Boolean)));
  if (scope === 'selected' && cleanRoles.length === 0 && cleanMinions.length === 0) {
    throw new Error(
      'Choose at least one role or teammate to share with, or switch access to Owner only.',
    );
  }

  const db = runtime.readBrowserDb();
  const labels: string[] = [];
  if (scope === 'selected') {
    for (const rid of cleanRoles) {
      const role = db.roles.find((r) => r.id === rid);
      if (!role) throw new Error(`Role '${rid}' was not found.`);
      labels.push(role.name);
    }
    for (const mid of cleanMinions) {
      const minion = db.minions.find((m) => m.id === mid);
      if (!minion) throw new Error(`Teammate '${mid}' was not found.`);
      labels.push(minion.name);
    }
  }

  const prevScope = existing.knowledgeScope ?? 'private';
  const prevIso = Boolean(existing.requiresIsolation);
  const nextIso =
    scope === 'selected'
      ? true
      : scope === 'team'
        ? Boolean(input.requiresIsolation ?? false)
        : input.requiresIsolation !== undefined && input.requiresIsolation !== null
          ? Boolean(input.requiresIsolation)
          : prevScope === 'selected' || prevIso;

  const now = Date.now();
  state.grants = state.grants.filter((g) => g.itemId !== existing.id);
  if (scope === 'selected') {
    for (const rid of cleanRoles) {
      state.grants.push({
        id: randomId('gr'),
        itemId: existing.id,
        grantKind: 'role',
        targetId: rid,
        createdAt: now,
      });
    }
    for (const mid of cleanMinions) {
      state.grants.push({
        id: randomId('gr'),
        itemId: existing.id,
        grantKind: 'minion',
        targetId: mid,
        createdAt: now,
      });
    }
  }

  const updated: StoredLibraryItem = {
    ...existing,
    knowledgeScope: scope,
    requiresIsolation: nextIso,
    updatedAt: now,
  };
  state.items = state.items.map((i) => (i.id === existing.id ? updated : i));

  const wasShared = prevScope !== 'private';
  const action: LibraryAccessEvent['action'] =
    scope === 'private' && wasShared ? 'revoke' : 'publish';
  const reason =
    scope === 'team'
      ? 'Published to all active teammates (company-wide knowledge)'
      : scope === 'selected'
        ? `Published to ${labels.join(', ')}`
        : wasShared
          ? nextIso
            ? 'Revoked bot access (owner-only, protected from unrestricted providers)'
            : 'Revoked bot access (owner-only)'
          : nextIso
            ? 'Marked private file protected from unrestricted providers'
            : 'Set access to Owner only';

  appendBrowserAccessEvent(state, {
    itemId: existing.id,
    itemTitleSnapshot: existing.title,
    versionNumber: existing.currentVersion ?? 1,
    minionId: null,
    minionNameSnapshot: null,
    roleNameSnapshot: null,
    action,
    outcome: 'recorded',
    providerId: null,
    reason,
    threadId: null,
    messageId: null,
  });

  writeState(state);
  return browserGetLibraryItemKnowledgeDetail(runtime, existing.id);
}

export function browserRevokeLibraryItemAccess(
  runtime: BrowserRuntime,
  itemId: string,
): LibraryItemKnowledgeDetail {
  return browserSetLibraryItemAccess(runtime, {
    itemId,
    knowledgeScope: 'private',
    roleIds: [],
    minionIds: [],
    requiresIsolation: true,
  });
}

export function browserListLibraryAccessEvents(
  itemId: string | null,
  limit = 50,
): LibraryAccessEvent[] {
  const state = readState();
  const filtered = itemId ? state.events.filter((e) => e.itemId === itemId) : state.events;
  return filtered.slice(0, Math.max(1, Math.min(200, limit)));
}

export function browserRecordBlockedProviderEvent(
  runtime: BrowserRuntime,
  minionId: string,
  providerId: string | null,
  reason: string,
): void {
  const state = readState();
  const db = runtime.readBrowserDb();
  const minion = db.minions.find((m) => m.id === minionId);
  const role = minion ? db.roles.find((r) => r.id === minion.roleId) : undefined;
  appendBrowserAccessEvent(state, {
    itemId: null,
    itemTitleSnapshot: null,
    versionNumber: null,
    minionId,
    minionNameSnapshot: minion?.name ?? null,
    roleNameSnapshot: role?.name ?? null,
    action: 'blocked_provider',
    outcome: 'blocked',
    providerId,
    reason,
    threadId: null,
    messageId: null,
  });
  writeState(state);
}

export function browserEvaluateKnowledgeForPrompt(
  runtime: BrowserRuntime,
  minionId: string,
  prompt: string,
  providerId: string | null,
  threadId: string | null,
  messageId: string | null,
): {
  citations: KnowledgeCitation[];
  permittedSnippets: Array<{ title: string; versionLabel: string; content: string }>;
  deniedTitles: string[];
} {
  const state = readState();
  if (state.items.length === 0) {
    return { citations: [], permittedSnippets: [], deniedTitles: [] };
  }
  const db = runtime.readBrowserDb();
  const minion = db.minions.find((m) => m.id === minionId);
  if (!minion) {
    return { citations: [], permittedSnippets: [], deniedTitles: [] };
  }
  const role = db.roles.find((r) => r.id === minion.roleId);
  const lower = prompt.toLowerCase();
  const activeItems = state.items.filter((item) => !item.missingOnDisk);
  const exactTitleMatches = activeItems.filter(
    (item) =>
      lower.includes(item.title.toLowerCase()) || lower.includes(item.filename.toLowerCase()),
  );
  const wordTitleMatches =
    exactTitleMatches.length > 0
      ? exactTitleMatches
      : activeItems.filter((item) => {
          const words = item.title
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 4 && !['northstar', 'company', 'sheet'].includes(w));
          return words.length > 0 && words.some((w) => lower.includes(w));
        });

  const asksKnowledge =
    /\b(price|pricing|sheet|rate|rates|quote|proposal|policy|handbook|playbook|guide|knowledge|library|document|doc|file|csv|version|catalog|catalogue|tariff|plan)\b/i.test(
      lower,
    );
  if (wordTitleMatches.length === 0 && !asksKnowledge) {
    return { citations: [], permittedSnippets: [], deniedTitles: [] };
  }

  const candidates =
    wordTitleMatches.length > 0
      ? wordTitleMatches
      : activeItems.filter(
          (item) =>
            (item.knowledgeScope ?? 'private') !== 'private' || Boolean(item.requiresIsolation),
        );

  const citations: KnowledgeCitation[] = [];
  const permittedSnippets: Array<{ title: string; versionLabel: string; content: string }> = [];
  const deniedTitles: string[] = [];
  let stateChanged = false;

  for (const item of candidates) {
    const scope = item.knowledgeScope ?? 'private';
    const currentVersion = item.currentVersion ?? 1;
    const isPermitted =
      scope === 'team' ||
      (scope === 'selected' &&
        state.grants.some(
          (g) =>
            g.itemId === item.id &&
            ((g.grantKind === 'role' && g.targetId === minion.roleId) ||
              (g.grantKind === 'minion' && g.targetId === minion.id)),
        ));

    if (isPermitted) {
      const ver = state.versions.find(
        (v) => v.itemId === item.id && v.versionNumber === currentVersion,
      );
      const restoredFrom = ver?.restoredFromVersion ?? null;
      const versionLabel = restoredFrom
        ? `v${currentVersion} (restored from v${restoredFrom})`
        : `v${currentVersion}`;
      const vKey = versionPayloadKey(item.id, currentVersion);
      const b64 =
        state.payloadBase64ById[vKey] ??
        memoryFallbackPayloads.get(vKey) ??
        state.payloadBase64ById[item.id] ??
        memoryFallbackPayloads.get(item.id) ??
        '';
      const decoded = b64
        ? new TextDecoder('utf-8', { fatal: false }).decode(base64ToBytes(b64)).slice(0, 600)
        : item.snippet;

      citations.push({
        itemId: item.id,
        title: item.title,
        filename: item.filename,
        versionNumber: currentVersion,
        restoredFromVersion: restoredFrom,
        sha256Prefix: item.sha256 ? item.sha256.slice(0, 12) : null,
        knowledgeScope: scope,
      });
      permittedSnippets.push({
        title: item.title,
        versionLabel,
        content: decoded.trim(),
      });
      appendBrowserAccessEvent(state, {
        itemId: item.id,
        itemTitleSnapshot: item.title,
        versionNumber: currentVersion,
        minionId: minion.id,
        minionNameSnapshot: minion.name,
        roleNameSnapshot: role?.name ?? minion.roleId,
        action: 'read',
        outcome: 'allowed',
        providerId,
        reason: `Permitted for ${minion.name} (${role?.name ?? minion.roleId})`,
        threadId,
        messageId,
      });
      stateChanged = true;
    } else if (scope === 'selected' || Boolean(item.requiresIsolation)) {
      deniedTitles.push(item.title);
      appendBrowserAccessEvent(state, {
        itemId: item.id,
        itemTitleSnapshot: item.title,
        versionNumber: currentVersion,
        minionId: minion.id,
        minionNameSnapshot: minion.name,
        roleNameSnapshot: role?.name ?? minion.roleId,
        action: 'read',
        outcome: 'denied',
        providerId,
        reason: `${minion.name} (${role?.name ?? minion.roleId}) does not have access to this restricted document`,
        threadId,
        messageId,
      });
      stateChanged = true;
    }
  }

  if (stateChanged) {
    writeState(state);
  }
  return { citations, permittedSnippets, deniedTitles };
}

export function browserArchiveMinionLibraryItems(
  minionId: string,
  oldFolder: string,
  minionName: string,
  roleName: string,
): void {
  const state = readState();
  const now = Date.now();
  const stamp = new Date(now)
    .toISOString()
    .replace(/[:-]|T/g, '')
    .replace(/\.\d+Z$/, '')
    .replace(/^(\d{8})(\d{6})/, '$1-$2');
  const folderPrefix = `${oldFolder}/`;
  const archPrefix = `.let-go/${oldFolder}-${stamp}`;
  let changed = false;

  state.items = state.items.map((item) => {
    const matches =
      item.minionId === minionId ||
      (item.storageKind === 'minion_workspace' && item.relPath.startsWith(folderPrefix));
    if (!matches) return item;
    changed = true;
    const remapped =
      item.storageKind === 'minion_workspace' && item.relPath.startsWith(folderPrefix)
        ? {
            storageKind: 'archived_workspace' as const,
            relPath: `${archPrefix}/${item.relPath.slice(folderPrefix.length)}`,
          }
        : { storageKind: item.storageKind, relPath: item.relPath };
    return {
      ...item,
      minionId: null,
      minionArchived: true,
      minionNameSnapshot: item.minionNameSnapshot?.trim() || minionName,
      minionRoleSnapshot: item.minionRoleSnapshot?.trim() || roleName,
      storageKind: remapped.storageKind,
      relPath: remapped.relPath,
      updatedAt: now,
    };
  });
  if (changed) {
    writeState(state);
  }
}
