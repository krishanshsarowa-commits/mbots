/**
 * Offline-First SQLite Cache (`expo-sqlite`, WAL mode) for M Bots Mobile (D-M4).
 *
 * Stores ONLY non-secret metadata and cached conversations:
 * - Paired computers (device ID, verified host fingerprint, routes, Home flag, status)
 * - Cached minion roster, 1-on-1 threads & messages
 * - Cached Group Channels & channel messages
 * - Cached M Muse pulse, threads, messages & live tasks/proposals
 * - Strictly FIFO `outbound_queue` with `clientMessageId` idempotency (chat/channel/muse ONLY;
 *   approvals and proposals are NEVER queued offline per D-M4)
 * - UI preferences (theme, Colour/Mono pixel avatar mode, active computer ID, phone label)
 *
 * Long-lived `deviceToken` secrets NEVER touch SQLite — they stay strictly in `tokenVault.ts`.
 */

import type {
  MobileAttachmentInput,
  MobileBriefingSnapshot,
  MobileChannelMemberSummary,
  MobileChannelMessage,
  MobileChannelSummary,
  MobileChatMessage,
  MobileCrmOverviewResult,
  MobileMinionSummary,
  MobileMuseSpace,
  MobilePairingScope,
  MobileRouteKind,
  MobileThreadSummary,
  MobileUsageDashboardResult,
} from '../../../shared/mobile-protocol';
import type {
  MobileApprovalsInboxResult,
  MobileConnectedAppsResult,
  MobileHeartbeatsListResult,
  MobileMuseCitation,
  MobileMuseMessage,
  MobileMuseTask,
  MobileMuseTaskStep,
  MobileMuseThread,
  MobileRolesAndOptionsResult,
} from '../net/gatewayClient';
import type { AvatarStyleMode, ThemePreference } from '../theme/tokens';

export type WorkspaceAreaMode = 'mbots' | 'muse';

export interface AvailableRouteRecord {
  routeKind: MobileRouteKind;
  enabled: boolean;
  endpoint: string;
}

export interface PairedComputerRecord {
  hostDeviceId: string;
  displayName: string;
  hostFingerprint: string;
  hostPlatform: string;
  scope: MobilePairingScope;
  activeRouteKind: MobileRouteKind;
  wsUrl: string;
  availableRoutes: AvailableRouteRecord[];
  isHome: boolean;
  status: 'paired' | 'revoked';
  pairedAt: number;
  lastSeenAt: number | null;
  lastSyncedAt: number | null;
  revokedReason: string;
}

export interface CachedMusePulse {
  hostDeviceId: string;
  museNamespaceVersion: string;
  teamCount: number;
  pendingApprovalsCount: number;
  pendingProposalsCount: number;
  openDealsCount: number;
  openDealsValueMinor: number;
  spacesCount: number;
  unreadHeartbeatsCount: number;
  channelsCount: number;
  pairedComputersCount: number;
  updatedAt: number;
}

export type OutboxTargetKind = 'chat' | 'channel' | 'muse';

export interface OutboundQueueItem {
  clientMessageId: string;
  hostDeviceId: string;
  targetKind: OutboxTargetKind;
  /** `threadId` for chat, `channelId` for channel, `museThreadId` (or `''` for new thread) for muse. */
  targetId: string;
  content: string;
  attachments: MobileAttachmentInput[];
  status: 'queued' | 'sending' | 'failed';
  errorText: string | null;
  createdAt: number;
}

export interface AppPreferences {
  themePreference: ThemePreference;
  avatarStyle: AvatarStyleMode;
  activeHostDeviceId: string | null;
  phoneDisplayName: string;
  workspaceMode: WorkspaceAreaMode;
  backgroundAlertsEnabled: boolean;
}

export interface SqliteDatabaseLike {
  execSync(sql: string): void;
  runSync(sql: string, params?: unknown[]): unknown;
  getAllSync<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[];
  getFirstSync<T = Record<string, unknown>>(sql: string, params?: unknown[]): T | null;
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS paired_computers (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  display_name TEXT NOT NULL,
  host_fingerprint TEXT NOT NULL,
  host_platform TEXT NOT NULL DEFAULT 'windows',
  scope TEXT NOT NULL DEFAULT 'full_control',
  active_route_kind TEXT NOT NULL DEFAULT 'lan',
  ws_url TEXT NOT NULL,
  available_routes_json TEXT NOT NULL DEFAULT '[]',
  is_home INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'paired',
  paired_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  last_synced_at INTEGER,
  revoked_reason TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cached_minions (
  host_device_id TEXT NOT NULL,
  minion_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role_id TEXT NOT NULL,
  character_id TEXT NOT NULL,
  palette_id TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  permission_level TEXT NOT NULL DEFAULT 'ask',
  assigned_computer_id TEXT,
  computer_assignment_mode TEXT NOT NULL DEFAULT 'pinned',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (host_device_id, minion_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cached_minions_host ON cached_minions(host_device_id, pinned DESC, name ASC);

CREATE TABLE IF NOT EXISTS cached_muse_pulse (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  muse_namespace_version TEXT NOT NULL DEFAULT 'muse-v1',
  team_count INTEGER NOT NULL DEFAULT 0,
  pending_approvals_count INTEGER NOT NULL DEFAULT 0,
  pending_proposals_count INTEGER NOT NULL DEFAULT 0,
  open_deals_count INTEGER NOT NULL DEFAULT 0,
  open_deals_value_minor INTEGER NOT NULL DEFAULT 0,
  spaces_count INTEGER NOT NULL DEFAULT 0,
  unread_heartbeats_count INTEGER NOT NULL DEFAULT 0,
  channels_count INTEGER NOT NULL DEFAULT 0,
  paired_computers_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_threads (
  host_device_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  minion_id TEXT NOT NULL,
  title TEXT NOT NULL,
  is_main INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (host_device_id, thread_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cached_threads_minion ON cached_threads(host_device_id, minion_id, is_main DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS cached_messages (
  host_device_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  thinking TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  provider_id TEXT,
  model_id TEXT,
  error_text TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  PRIMARY KEY (host_device_id, message_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cached_messages_thread ON cached_messages(host_device_id, thread_id, created_at ASC);

CREATE TABLE IF NOT EXISTS cached_channels (
  host_device_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  member_ids_json TEXT NOT NULL DEFAULT '[]',
  members_json TEXT NOT NULL DEFAULT '[]',
  last_message_preview TEXT,
  last_message_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (host_device_id, channel_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cached_channels_host ON cached_channels(host_device_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS cached_channel_messages (
  host_device_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  sender_type TEXT NOT NULL,
  sender_minion_id TEXT,
  sender_name TEXT NOT NULL,
  sender_role_name TEXT,
  sender_character_id TEXT,
  sender_palette_id TEXT,
  handoff_from_minion_id TEXT,
  handoff_from_name TEXT,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  provider_id TEXT,
  model_id TEXT,
  error_text TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  PRIMARY KEY (host_device_id, message_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cached_channel_msgs ON cached_channel_messages(host_device_id, channel_id, created_at ASC);

CREATE TABLE IF NOT EXISTS cached_muse_threads (
  host_device_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  title TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_message_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (host_device_id, thread_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_muse_messages (
  host_device_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  task_id TEXT,
  mode TEXT NOT NULL DEFAULT 'direct',
  status TEXT NOT NULL DEFAULT 'completed',
  citations_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  PRIMARY KEY (host_device_id, message_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cached_muse_msgs ON cached_muse_messages(host_device_id, thread_id, created_at ASC);

CREATE TABLE IF NOT EXISTS cached_muse_tasks (
  host_device_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  message_id TEXT,
  title TEXT NOT NULL,
  goal_text TEXT NOT NULL DEFAULT '',
  execution_mode TEXT NOT NULL DEFAULT 'direct',
  status TEXT NOT NULL DEFAULT 'completed',
  has_side_effect_risk INTEGER NOT NULL DEFAULT 0,
  summary_text TEXT NOT NULL DEFAULT '',
  proposal_kind TEXT,
  proposal_payload_json TEXT NOT NULL DEFAULT '{}',
  proposal_status TEXT,
  steps_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  PRIMARY KEY (host_device_id, task_id),
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS outbound_queue (
  client_message_id TEXT PRIMARY KEY NOT NULL,
  host_device_id TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  content TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'queued',
  error_text TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_outbound_queue_fifo ON outbound_queue(host_device_id, created_at ASC);

CREATE TABLE IF NOT EXISTS cached_approvals (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_briefing (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_heartbeats (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_roles (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_apps (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_muse_spaces (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_usage_dashboard (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_crm_overview (
  host_device_id TEXT PRIMARY KEY NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (host_device_id) REFERENCES paired_computers(host_device_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app_preferences (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

export interface OfflineCacheRepository {
  listComputers(): PairedComputerRecord[];
  upsertComputer(record: PairedComputerRecord): void;
  setHomeComputer(hostDeviceId: string): void;
  markComputerRevoked(hostDeviceId: string, reason: string): void;
  deleteComputer(hostDeviceId: string): void;

  listMinions(hostDeviceId: string): MobileMinionSummary[];
  replaceMinions(hostDeviceId: string, minions: MobileMinionSummary[], syncedAt: number): void;

  getMusePulse(hostDeviceId: string): CachedMusePulse | null;
  saveMusePulse(pulse: CachedMusePulse): void;

  // Bucket M.03: Threads, Messages, Channels, M Muse & FIFO Outbox
  listThreads(hostDeviceId: string, minionId: string): MobileThreadSummary[];
  replaceThreads(hostDeviceId: string, minionId: string, threads: MobileThreadSummary[]): void;
  listMessages(hostDeviceId: string, threadId: string): MobileChatMessage[];
  upsertMessages(hostDeviceId: string, messages: MobileChatMessage[]): void;

  listChannels(hostDeviceId: string): MobileChannelSummary[];
  replaceChannels(hostDeviceId: string, channels: MobileChannelSummary[]): void;
  listChannelMessages(hostDeviceId: string, channelId: string): MobileChannelMessage[];
  upsertChannelMessages(hostDeviceId: string, messages: MobileChannelMessage[]): void;

  listMuseThreads(hostDeviceId: string): MobileMuseThread[];
  replaceMuseThreads(hostDeviceId: string, threads: MobileMuseThread[]): void;
  listMuseMessages(hostDeviceId: string, threadId: string): MobileMuseMessage[];
  upsertMuseMessages(hostDeviceId: string, messages: MobileMuseMessage[]): void;
  listMuseTasks(hostDeviceId: string): MobileMuseTask[];
  upsertMuseTasks(hostDeviceId: string, tasks: MobileMuseTask[]): void;

  listOutbox(hostDeviceId: string): OutboundQueueItem[];
  enqueueOutbox(item: OutboundQueueItem): void;
  updateOutboxStatus(
    clientMessageId: string,
    status: OutboundQueueItem['status'],
    errorText?: string | null,
  ): void;
  removeOutboxItem(clientMessageId: string): void;

  // Bucket M.04: Cached Inbox (Approvals, Briefing, Heartbeats)
  getApprovalsInbox(hostDeviceId: string): MobileApprovalsInboxResult | null;
  saveApprovalsInbox(hostDeviceId: string, inbox: MobileApprovalsInboxResult): void;
  getBriefing(hostDeviceId: string): MobileBriefingSnapshot | null;
  saveBriefing(hostDeviceId: string, briefing: MobileBriefingSnapshot): void;
  getHeartbeats(hostDeviceId: string): MobileHeartbeatsListResult | null;
  saveHeartbeats(hostDeviceId: string, heartbeats: MobileHeartbeatsListResult): void;

  // Bucket M.05: Cached Roles, Connected Apps (#4) & M Muse Pinned Spaces
  getRolesAndOptions(hostDeviceId: string): MobileRolesAndOptionsResult | null;
  saveRolesAndOptions(hostDeviceId: string, data: MobileRolesAndOptionsResult): void;
  getConnectedApps(hostDeviceId: string): MobileConnectedAppsResult | null;
  saveConnectedApps(hostDeviceId: string, data: MobileConnectedAppsResult): void;
  getMuseSpaces(hostDeviceId: string): MobileMuseSpace[];
  saveMuseSpaces(hostDeviceId: string, spaces: MobileMuseSpace[]): void;

  // Bucket M.06: Cached Usage Dashboard & Mobile CRM (#1)
  getUsageDashboard(hostDeviceId: string): MobileUsageDashboardResult | null;
  saveUsageDashboard(hostDeviceId: string, data: MobileUsageDashboardResult): void;
  getCrmOverview(hostDeviceId: string): MobileCrmOverviewResult | null;
  saveCrmOverview(hostDeviceId: string, data: MobileCrmOverviewResult): void;

  clearWorkspaceCache(): void;
  getPreferences(): AppPreferences;
  setPreference(key: string, value: string): void;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

export class SqliteOfflineCache implements OfflineCacheRepository {
  private readonly db: SqliteDatabaseLike;

  constructor(db: SqliteDatabaseLike) {
    this.db = db;
    this.db.execSync(SCHEMA_SQL);
  }

  listComputers(): PairedComputerRecord[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT host_device_id, display_name, host_fingerprint, host_platform, scope,
              active_route_kind, ws_url, available_routes_json, is_home, status,
              paired_at, last_seen_at, last_synced_at, revoked_reason
       FROM paired_computers
       ORDER BY is_home DESC, paired_at DESC`,
    );
    return rows.map((r) => ({
      hostDeviceId: String(r.host_device_id),
      displayName: String(r.display_name),
      hostFingerprint: String(r.host_fingerprint),
      hostPlatform: String(r.host_platform ?? 'windows'),
      scope: r.scope === 'read_only' ? 'read_only' : 'full_control',
      activeRouteKind: (r.active_route_kind as MobileRouteKind) ?? 'lan',
      wsUrl: String(r.ws_url),
      availableRoutes: safeJsonParse<AvailableRouteRecord[]>(r.available_routes_json, []),
      isHome: Number(r.is_home ?? 0) !== 0,
      status: r.status === 'revoked' ? 'revoked' : 'paired',
      pairedAt: Number(r.paired_at ?? 0),
      lastSeenAt: r.last_seen_at != null ? Number(r.last_seen_at) : null,
      lastSyncedAt: r.last_synced_at != null ? Number(r.last_synced_at) : null,
      revokedReason: String(r.revoked_reason ?? ''),
    }));
  }

  upsertComputer(record: PairedComputerRecord): void {
    const existingCount = this.listComputers().length;
    const shouldBeHome = record.isHome || existingCount === 0;
    if (shouldBeHome) {
      this.db.runSync('UPDATE paired_computers SET is_home = 0 WHERE host_device_id <> ?', [
        record.hostDeviceId,
      ]);
    }
    this.db.runSync(
      `INSERT INTO paired_computers (
         host_device_id, display_name, host_fingerprint, host_platform, scope,
         active_route_kind, ws_url, available_routes_json, is_home, status,
         paired_at, last_seen_at, last_synced_at, revoked_reason
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         display_name = excluded.display_name,
         host_fingerprint = excluded.host_fingerprint,
         host_platform = excluded.host_platform,
         scope = excluded.scope,
         active_route_kind = excluded.active_route_kind,
         ws_url = excluded.ws_url,
         available_routes_json = excluded.available_routes_json,
         is_home = excluded.is_home,
         status = excluded.status,
         paired_at = excluded.paired_at,
         last_seen_at = excluded.last_seen_at,
         last_synced_at = excluded.last_synced_at,
         revoked_reason = excluded.revoked_reason`,
      [
        record.hostDeviceId,
        record.displayName,
        record.hostFingerprint,
        record.hostPlatform,
        record.scope,
        record.activeRouteKind,
        record.wsUrl,
        JSON.stringify(record.availableRoutes),
        shouldBeHome ? 1 : 0,
        record.status,
        record.pairedAt,
        record.lastSeenAt,
        record.lastSyncedAt,
        record.revokedReason,
      ],
    );
  }

  setHomeComputer(hostDeviceId: string): void {
    this.db.runSync('UPDATE paired_computers SET is_home = 0', []);
    this.db.runSync('UPDATE paired_computers SET is_home = 1 WHERE host_device_id = ?', [
      hostDeviceId,
    ]);
  }

  markComputerRevoked(hostDeviceId: string, reason: string): void {
    this.db.runSync(
      `UPDATE paired_computers SET status = 'revoked', revoked_reason = ? WHERE host_device_id = ?`,
      [reason, hostDeviceId],
    );
  }

  deleteComputer(hostDeviceId: string): void {
    this.db.runSync('DELETE FROM cached_muse_spaces WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_apps WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_roles WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_heartbeats WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_briefing WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_approvals WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM outbound_queue WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_muse_tasks WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_muse_messages WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_muse_threads WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_channel_messages WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_channels WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_messages WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_threads WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_minions WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM cached_muse_pulse WHERE host_device_id = ?', [hostDeviceId]);
    this.db.runSync('DELETE FROM paired_computers WHERE host_device_id = ?', [hostDeviceId]);
    const remaining = this.listComputers();
    if (remaining.length > 0 && !remaining.some((c) => c.isHome)) {
      this.setHomeComputer(remaining[0]!.hostDeviceId);
    }
  }

  listMinions(hostDeviceId: string): MobileMinionSummary[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT minion_id, name, role_id, character_id, palette_id, pinned,
              permission_level, assigned_computer_id, computer_assignment_mode
       FROM cached_minions
       WHERE host_device_id = ?
       ORDER BY pinned DESC, name ASC`,
      [hostDeviceId],
    );
    return rows.map((r) => ({
      id: String(r.minion_id),
      name: String(r.name),
      roleId: String(r.role_id),
      characterId: String(r.character_id),
      paletteId: String(r.palette_id),
      pinned: Number(r.pinned ?? 0) !== 0,
      permissionLevel: String(r.permission_level ?? 'ask'),
      assignedComputerId: r.assigned_computer_id != null ? String(r.assigned_computer_id) : null,
      computerAssignmentMode: String(r.computer_assignment_mode ?? 'pinned'),
    }));
  }

  replaceMinions(
    hostDeviceId: string,
    minions: MobileMinionSummary[],
    syncedAt: number,
  ): void {
    this.db.runSync('DELETE FROM cached_minions WHERE host_device_id = ?', [hostDeviceId]);
    for (const m of minions) {
      this.db.runSync(
        `INSERT INTO cached_minions (
           host_device_id, minion_id, name, role_id, character_id, palette_id,
           pinned, permission_level, assigned_computer_id, computer_assignment_mode, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          hostDeviceId,
          m.id,
          m.name,
          m.roleId,
          m.characterId,
          m.paletteId,
          m.pinned ? 1 : 0,
          m.permissionLevel,
          m.assignedComputerId,
          m.computerAssignmentMode,
          syncedAt,
        ],
      );
    }
    this.db.runSync(
      'UPDATE paired_computers SET last_synced_at = ?, last_seen_at = ? WHERE host_device_id = ?',
      [syncedAt, syncedAt, hostDeviceId],
    );
  }

  getMusePulse(hostDeviceId: string): CachedMusePulse | null {
    const r = this.db.getFirstSync<Record<string, unknown>>(
      `SELECT host_device_id, muse_namespace_version, team_count, pending_approvals_count,
              pending_proposals_count, open_deals_count, open_deals_value_minor,
              spaces_count, unread_heartbeats_count, channels_count, paired_computers_count,
              updated_at
       FROM cached_muse_pulse
       WHERE host_device_id = ?`,
      [hostDeviceId],
    );
    if (!r) return null;
    return {
      hostDeviceId: String(r.host_device_id),
      museNamespaceVersion: String(r.muse_namespace_version ?? 'muse-v1'),
      teamCount: Number(r.team_count ?? 0),
      pendingApprovalsCount: Number(r.pending_approvals_count ?? 0),
      pendingProposalsCount: Number(r.pending_proposals_count ?? 0),
      openDealsCount: Number(r.open_deals_count ?? 0),
      openDealsValueMinor: Number(r.open_deals_value_minor ?? 0),
      spacesCount: Number(r.spaces_count ?? 0),
      unreadHeartbeatsCount: Number(r.unread_heartbeats_count ?? 0),
      channelsCount: Number(r.channels_count ?? 0),
      pairedComputersCount: Number(r.paired_computers_count ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    };
  }

  saveMusePulse(pulse: CachedMusePulse): void {
    this.db.runSync(
      `INSERT INTO cached_muse_pulse (
         host_device_id, muse_namespace_version, team_count, pending_approvals_count,
         pending_proposals_count, open_deals_count, open_deals_value_minor,
         spaces_count, unread_heartbeats_count, channels_count, paired_computers_count,
         updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         muse_namespace_version = excluded.muse_namespace_version,
         team_count = excluded.team_count,
         pending_approvals_count = excluded.pending_approvals_count,
         pending_proposals_count = excluded.pending_proposals_count,
         open_deals_count = excluded.open_deals_count,
         open_deals_value_minor = excluded.open_deals_value_minor,
         spaces_count = excluded.spaces_count,
         unread_heartbeats_count = excluded.unread_heartbeats_count,
         channels_count = excluded.channels_count,
         paired_computers_count = excluded.paired_computers_count,
         updated_at = excluded.updated_at`,
      [
        pulse.hostDeviceId,
        pulse.museNamespaceVersion,
        pulse.teamCount,
        pulse.pendingApprovalsCount,
        pulse.pendingProposalsCount,
        pulse.openDealsCount,
        pulse.openDealsValueMinor,
        pulse.spacesCount,
        pulse.unreadHeartbeatsCount,
        pulse.channelsCount,
        pulse.pairedComputersCount,
        pulse.updatedAt,
      ],
    );
  }

  listThreads(hostDeviceId: string, minionId: string): MobileThreadSummary[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT thread_id, minion_id, title, is_main, message_count, created_at, updated_at
       FROM cached_threads
       WHERE host_device_id = ? AND minion_id = ?
       ORDER BY is_main DESC, updated_at DESC`,
      [hostDeviceId, minionId],
    );
    return rows.map((r) => ({
      id: String(r.thread_id),
      minionId: String(r.minion_id),
      title: String(r.title),
      isMain: Number(r.is_main ?? 0) !== 0,
      messageCount: Number(r.message_count ?? 0),
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }));
  }

  replaceThreads(hostDeviceId: string, minionId: string, threads: MobileThreadSummary[]): void {
    this.db.runSync('DELETE FROM cached_threads WHERE host_device_id = ? AND minion_id = ?', [
      hostDeviceId,
      minionId,
    ]);
    for (const t of threads) {
      this.db.runSync(
        `INSERT INTO cached_threads (
           host_device_id, thread_id, minion_id, title, is_main, message_count, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          hostDeviceId,
          t.id,
          t.minionId,
          t.title,
          t.isMain ? 1 : 0,
          t.messageCount ?? 0,
          t.createdAt,
          t.updatedAt,
        ],
      );
    }
  }

  listMessages(hostDeviceId: string, threadId: string): MobileChatMessage[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT message_id, thread_id, role, content, thinking, status,
              provider_id, model_id, error_text, created_at, completed_at
       FROM cached_messages
       WHERE host_device_id = ? AND thread_id = ?
       ORDER BY created_at ASC`,
      [hostDeviceId, threadId],
    );
    return rows.map((r) => ({
      id: String(r.message_id),
      threadId: String(r.thread_id),
      role: String(r.role),
      content: String(r.content ?? ''),
      thinking: r.thinking != null ? String(r.thinking) : null,
      status: String(r.status ?? 'completed'),
      providerId: r.provider_id != null ? String(r.provider_id) : null,
      modelId: r.model_id != null ? String(r.model_id) : null,
      errorText: r.error_text != null ? String(r.error_text) : null,
      createdAt: Number(r.created_at ?? 0),
      completedAt: r.completed_at != null ? Number(r.completed_at) : null,
    }));
  }

  upsertMessages(hostDeviceId: string, messages: MobileChatMessage[]): void {
    for (const m of messages) {
      this.db.runSync(
        `INSERT INTO cached_messages (
           host_device_id, message_id, thread_id, role, content, thinking, status,
           provider_id, model_id, error_text, created_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(host_device_id, message_id) DO UPDATE SET
           content = excluded.content,
           thinking = excluded.thinking,
           status = excluded.status,
           provider_id = excluded.provider_id,
           model_id = excluded.model_id,
           error_text = excluded.error_text,
           completed_at = excluded.completed_at`,
        [
          hostDeviceId,
          m.id,
          m.threadId,
          m.role,
          m.content,
          m.thinking ?? null,
          m.status,
          m.providerId ?? null,
          m.modelId ?? null,
          m.errorText ?? null,
          m.createdAt,
          m.completedAt ?? null,
        ],
      );
    }
  }

  listChannels(hostDeviceId: string): MobileChannelSummary[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT channel_id, name, description, member_ids_json, members_json,
              last_message_preview, last_message_at, created_at, updated_at
       FROM cached_channels
       WHERE host_device_id = ?
       ORDER BY COALESCE(last_message_at, updated_at) DESC, name ASC`,
      [hostDeviceId],
    );
    return rows.map((r) => ({
      id: String(r.channel_id),
      name: String(r.name),
      description: String(r.description ?? ''),
      memberIds: safeJsonParse<string[]>(r.member_ids_json, []),
      members: safeJsonParse<MobileChannelMemberSummary[]>(r.members_json, []),
      lastMessagePreview: r.last_message_preview != null ? String(r.last_message_preview) : null,
      lastMessageAt: r.last_message_at != null ? Number(r.last_message_at) : null,
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }));
  }

  replaceChannels(hostDeviceId: string, channels: MobileChannelSummary[]): void {
    this.db.runSync('DELETE FROM cached_channels WHERE host_device_id = ?', [hostDeviceId]);
    for (const ch of channels) {
      this.db.runSync(
        `INSERT INTO cached_channels (
           host_device_id, channel_id, name, description, member_ids_json, members_json,
           last_message_preview, last_message_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          hostDeviceId,
          ch.id,
          ch.name,
          ch.description ?? '',
          JSON.stringify(ch.memberIds ?? []),
          JSON.stringify(ch.members ?? []),
          ch.lastMessagePreview ?? null,
          ch.lastMessageAt ?? null,
          ch.createdAt,
          ch.updatedAt,
        ],
      );
    }
  }

  listChannelMessages(hostDeviceId: string, channelId: string): MobileChannelMessage[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT message_id, channel_id, sender_type, sender_minion_id, sender_name,
              sender_role_name, sender_character_id, sender_palette_id,
              handoff_from_minion_id, handoff_from_name, content, status,
              provider_id, model_id, error_text, created_at, completed_at
       FROM cached_channel_messages
       WHERE host_device_id = ? AND channel_id = ?
       ORDER BY created_at ASC`,
      [hostDeviceId, channelId],
    );
    return rows.map((r) => ({
      id: String(r.message_id),
      channelId: String(r.channel_id),
      senderType: String(r.sender_type),
      senderMinionId: r.sender_minion_id != null ? String(r.sender_minion_id) : null,
      senderName: String(r.sender_name),
      senderRoleName: r.sender_role_name != null ? String(r.sender_role_name) : null,
      senderCharacterId: r.sender_character_id != null ? String(r.sender_character_id) : null,
      senderPaletteId: r.sender_palette_id != null ? String(r.sender_palette_id) : null,
      handoffFromMinionId:
        r.handoff_from_minion_id != null ? String(r.handoff_from_minion_id) : null,
      handoffFromName: r.handoff_from_name != null ? String(r.handoff_from_name) : null,
      content: String(r.content ?? ''),
      status: String(r.status ?? 'completed'),
      providerId: r.provider_id != null ? String(r.provider_id) : null,
      modelId: r.model_id != null ? String(r.model_id) : null,
      errorText: r.error_text != null ? String(r.error_text) : null,
      createdAt: Number(r.created_at ?? 0),
      completedAt: r.completed_at != null ? Number(r.completed_at) : null,
    }));
  }

  upsertChannelMessages(hostDeviceId: string, messages: MobileChannelMessage[]): void {
    for (const m of messages) {
      this.db.runSync(
        `INSERT INTO cached_channel_messages (
           host_device_id, message_id, channel_id, sender_type, sender_minion_id, sender_name,
           sender_role_name, sender_character_id, sender_palette_id,
           handoff_from_minion_id, handoff_from_name, content, status,
           provider_id, model_id, error_text, created_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(host_device_id, message_id) DO UPDATE SET
           content = excluded.content,
           status = excluded.status,
           handoff_from_minion_id = excluded.handoff_from_minion_id,
           handoff_from_name = excluded.handoff_from_name,
           provider_id = excluded.provider_id,
           model_id = excluded.model_id,
           error_text = excluded.error_text,
           completed_at = excluded.completed_at`,
        [
          hostDeviceId,
          m.id,
          m.channelId,
          m.senderType,
          m.senderMinionId ?? null,
          m.senderName,
          m.senderRoleName ?? null,
          m.senderCharacterId ?? null,
          m.senderPaletteId ?? null,
          m.handoffFromMinionId ?? null,
          m.handoffFromName ?? null,
          m.content,
          m.status,
          m.providerId ?? null,
          m.modelId ?? null,
          m.errorText ?? null,
          m.createdAt,
          m.completedAt ?? null,
        ],
      );
    }
  }

  listMuseThreads(hostDeviceId: string): MobileMuseThread[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT thread_id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at
       FROM cached_muse_threads
       WHERE host_device_id = ?
       ORDER BY pinned DESC, updated_at DESC`,
      [hostDeviceId],
    );
    return rows.map((r) => ({
      id: String(r.thread_id),
      title: String(r.title),
      pinned: Number(r.pinned ?? 0) !== 0,
      archived: Number(r.archived ?? 0) !== 0,
      lastMessagePreview: String(r.last_message_preview ?? ''),
      lastMessageAt: r.last_message_at != null ? Number(r.last_message_at) : null,
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }));
  }

  replaceMuseThreads(hostDeviceId: string, threads: MobileMuseThread[]): void {
    this.db.runSync('DELETE FROM cached_muse_threads WHERE host_device_id = ?', [hostDeviceId]);
    for (const t of threads) {
      this.db.runSync(
        `INSERT INTO cached_muse_threads (
           host_device_id, thread_id, title, pinned, archived, last_message_preview, last_message_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          hostDeviceId,
          t.id,
          t.title,
          t.pinned ? 1 : 0,
          t.archived ? 1 : 0,
          t.lastMessagePreview ?? '',
          t.lastMessageAt ?? null,
          t.createdAt,
          t.updatedAt,
        ],
      );
    }
  }

  listMuseMessages(hostDeviceId: string, threadId: string): MobileMuseMessage[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT message_id, thread_id, role, content, task_id, mode, status, citations_json, created_at, completed_at
       FROM cached_muse_messages
       WHERE host_device_id = ? AND thread_id = ?
       ORDER BY created_at ASC`,
      [hostDeviceId, threadId],
    );
    return rows.map((r) => ({
      id: String(r.message_id),
      threadId: String(r.thread_id),
      role: String(r.role),
      content: String(r.content ?? ''),
      taskId: r.task_id != null ? String(r.task_id) : null,
      mode: String(r.mode ?? 'direct'),
      status: String(r.status ?? 'completed'),
      citations: safeJsonParse<MobileMuseCitation[]>(r.citations_json, []),
      createdAt: Number(r.created_at ?? 0),
      completedAt: r.completed_at != null ? Number(r.completed_at) : null,
    }));
  }

  upsertMuseMessages(hostDeviceId: string, messages: MobileMuseMessage[]): void {
    for (const m of messages) {
      this.db.runSync(
        `INSERT INTO cached_muse_messages (
           host_device_id, message_id, thread_id, role, content, task_id, mode, status, citations_json, created_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(host_device_id, message_id) DO UPDATE SET
           content = excluded.content,
           task_id = excluded.task_id,
           mode = excluded.mode,
           status = excluded.status,
           citations_json = excluded.citations_json,
           completed_at = excluded.completed_at`,
        [
          hostDeviceId,
          m.id,
          m.threadId,
          m.role,
          m.content,
          m.taskId ?? null,
          m.mode,
          m.status,
          JSON.stringify(m.citations ?? []),
          m.createdAt,
          m.completedAt ?? null,
        ],
      );
    }
  }

  listMuseTasks(hostDeviceId: string): MobileMuseTask[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT task_id, thread_id, message_id, title, goal_text, execution_mode, status,
              has_side_effect_risk, summary_text, proposal_kind, proposal_payload_json,
              proposal_status, steps_json, created_at, updated_at, completed_at
       FROM cached_muse_tasks
       WHERE host_device_id = ?
       ORDER BY updated_at DESC`,
      [hostDeviceId],
    );
    return rows.map((r) => ({
      id: String(r.task_id),
      threadId: String(r.thread_id),
      messageId: r.message_id != null ? String(r.message_id) : null,
      title: String(r.title),
      goalText: String(r.goal_text ?? ''),
      executionMode: String(r.execution_mode ?? 'direct'),
      status: String(r.status ?? 'completed'),
      hasSideEffectRisk: Number(r.has_side_effect_risk ?? 0) !== 0,
      summaryText: String(r.summary_text ?? ''),
      proposalKind: r.proposal_kind != null ? String(r.proposal_kind) : null,
      proposalPayload: safeJsonParse<Record<string, unknown>>(r.proposal_payload_json, {}),
      proposalStatus: r.proposal_status != null ? String(r.proposal_status) : null,
      steps: safeJsonParse<MobileMuseTaskStep[]>(r.steps_json, []),
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
      completedAt: r.completed_at != null ? Number(r.completed_at) : null,
    }));
  }

  upsertMuseTasks(hostDeviceId: string, tasks: MobileMuseTask[]): void {
    for (const t of tasks) {
      this.db.runSync(
        `INSERT INTO cached_muse_tasks (
           host_device_id, task_id, thread_id, message_id, title, goal_text, execution_mode, status,
           has_side_effect_risk, summary_text, proposal_kind, proposal_payload_json,
           proposal_status, steps_json, created_at, updated_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(host_device_id, task_id) DO UPDATE SET
           status = excluded.status,
           summary_text = excluded.summary_text,
           proposal_status = excluded.proposal_status,
           steps_json = excluded.steps_json,
           updated_at = excluded.updated_at,
           completed_at = excluded.completed_at`,
        [
          hostDeviceId,
          t.id,
          t.threadId,
          t.messageId ?? null,
          t.title,
          t.goalText ?? '',
          t.executionMode ?? 'direct',
          t.status,
          t.hasSideEffectRisk ? 1 : 0,
          t.summaryText ?? '',
          t.proposalKind ?? null,
          JSON.stringify(t.proposalPayload ?? {}),
          t.proposalStatus ?? null,
          JSON.stringify(t.steps ?? []),
          t.createdAt,
          t.updatedAt,
          t.completedAt ?? null,
        ],
      );
    }
  }

  listOutbox(hostDeviceId: string): OutboundQueueItem[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      `SELECT client_message_id, host_device_id, target_kind, target_id, content,
              attachments_json, status, error_text, created_at
       FROM outbound_queue
       WHERE host_device_id = ?
       ORDER BY created_at ASC, rowid ASC`,
      [hostDeviceId],
    );
    return rows.map((r) => ({
      clientMessageId: String(r.client_message_id),
      hostDeviceId: String(r.host_device_id),
      targetKind: (r.target_kind as OutboxTargetKind) ?? 'chat',
      targetId: String(r.target_id ?? ''),
      content: String(r.content ?? ''),
      attachments: safeJsonParse<MobileAttachmentInput[]>(r.attachments_json, []),
      status:
        r.status === 'sending' || r.status === 'failed'
          ? (r.status as OutboundQueueItem['status'])
          : 'queued',
      errorText: r.error_text != null ? String(r.error_text) : null,
      createdAt: Number(r.created_at ?? 0),
    }));
  }

  enqueueOutbox(item: OutboundQueueItem): void {
    this.db.runSync(
      `INSERT OR IGNORE INTO outbound_queue (
         client_message_id, host_device_id, target_kind, target_id, content,
         attachments_json, status, error_text, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.clientMessageId,
        item.hostDeviceId,
        item.targetKind,
        item.targetId,
        item.content,
        JSON.stringify(item.attachments ?? []),
        item.status,
        item.errorText ?? null,
        item.createdAt,
      ],
    );
  }

  updateOutboxStatus(
    clientMessageId: string,
    status: OutboundQueueItem['status'],
    errorText: string | null = null,
  ): void {
    this.db.runSync(
      'UPDATE outbound_queue SET status = ?, error_text = ? WHERE client_message_id = ?',
      [status, errorText, clientMessageId],
    );
  }

  removeOutboxItem(clientMessageId: string): void {
    this.db.runSync('DELETE FROM outbound_queue WHERE client_message_id = ?', [clientMessageId]);
  }

  getApprovalsInbox(hostDeviceId: string): MobileApprovalsInboxResult | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_approvals WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileApprovalsInboxResult | null>(row.payload_json, null) : null;
  }

  saveApprovalsInbox(hostDeviceId: string, inbox: MobileApprovalsInboxResult): void {
    this.db.runSync(
      `INSERT INTO cached_approvals (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(inbox), Date.now()],
    );
  }

  getBriefing(hostDeviceId: string): MobileBriefingSnapshot | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_briefing WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileBriefingSnapshot | null>(row.payload_json, null) : null;
  }

  saveBriefing(hostDeviceId: string, briefing: MobileBriefingSnapshot): void {
    this.db.runSync(
      `INSERT INTO cached_briefing (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(briefing), Date.now()],
    );
  }

  getHeartbeats(hostDeviceId: string): MobileHeartbeatsListResult | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_heartbeats WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileHeartbeatsListResult | null>(row.payload_json, null) : null;
  }

  saveHeartbeats(hostDeviceId: string, heartbeats: MobileHeartbeatsListResult): void {
    this.db.runSync(
      `INSERT INTO cached_heartbeats (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(heartbeats), Date.now()],
    );
  }

  getRolesAndOptions(hostDeviceId: string): MobileRolesAndOptionsResult | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_roles WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileRolesAndOptionsResult | null>(row.payload_json, null) : null;
  }

  saveRolesAndOptions(hostDeviceId: string, data: MobileRolesAndOptionsResult): void {
    this.db.runSync(
      `INSERT INTO cached_roles (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(data), Date.now()],
    );
  }

  getConnectedApps(hostDeviceId: string): MobileConnectedAppsResult | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_apps WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileConnectedAppsResult | null>(row.payload_json, null) : null;
  }

  saveConnectedApps(hostDeviceId: string, data: MobileConnectedAppsResult): void {
    this.db.runSync(
      `INSERT INTO cached_apps (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(data), Date.now()],
    );
  }

  getMuseSpaces(hostDeviceId: string): MobileMuseSpace[] {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_muse_spaces WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileMuseSpace[]>(row.payload_json, []) : [];
  }

  saveMuseSpaces(hostDeviceId: string, spaces: MobileMuseSpace[]): void {
    this.db.runSync(
      `INSERT INTO cached_muse_spaces (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(spaces), Date.now()],
    );
  }

  getUsageDashboard(hostDeviceId: string): MobileUsageDashboardResult | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_usage_dashboard WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileUsageDashboardResult | null>(row.payload_json, null) : null;
  }

  saveUsageDashboard(hostDeviceId: string, data: MobileUsageDashboardResult): void {
    this.db.runSync(
      `INSERT INTO cached_usage_dashboard (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(data), Date.now()],
    );
  }

  getCrmOverview(hostDeviceId: string): MobileCrmOverviewResult | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM cached_crm_overview WHERE host_device_id = ?',
      [hostDeviceId],
    );
    return row ? safeJsonParse<MobileCrmOverviewResult | null>(row.payload_json, null) : null;
  }

  saveCrmOverview(hostDeviceId: string, data: MobileCrmOverviewResult): void {
    this.db.runSync(
      `INSERT INTO cached_crm_overview (host_device_id, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(host_device_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [hostDeviceId, JSON.stringify(data), Date.now()],
    );
  }

  clearWorkspaceCache(): void {
    this.db.runSync('DELETE FROM cached_crm_overview', []);
    this.db.runSync('DELETE FROM cached_usage_dashboard', []);
    this.db.runSync('DELETE FROM cached_muse_spaces', []);
    this.db.runSync('DELETE FROM cached_apps', []);
    this.db.runSync('DELETE FROM cached_roles', []);
    this.db.runSync('DELETE FROM cached_heartbeats', []);
    this.db.runSync('DELETE FROM cached_briefing', []);
    this.db.runSync('DELETE FROM cached_approvals', []);
    this.db.runSync('DELETE FROM outbound_queue', []);
    this.db.runSync('DELETE FROM cached_muse_tasks', []);
    this.db.runSync('DELETE FROM cached_muse_messages', []);
    this.db.runSync('DELETE FROM cached_muse_threads', []);
    this.db.runSync('DELETE FROM cached_channel_messages', []);
    this.db.runSync('DELETE FROM cached_channels', []);
    this.db.runSync('DELETE FROM cached_messages', []);
    this.db.runSync('DELETE FROM cached_threads', []);
    this.db.runSync('DELETE FROM cached_minions', []);
    this.db.runSync('DELETE FROM cached_muse_pulse', []);
  }

  getPreferences(): AppPreferences {
    const rows = this.db.getAllSync<{ key: string; value: string }>(
      'SELECT key, value FROM app_preferences',
    );
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const rawTheme = map.get('theme_preference');
    const themePreference: ThemePreference =
      rawTheme === 'dark' || rawTheme === 'light' || rawTheme === 'system' ? rawTheme : 'dark';
    const avatarStyle: AvatarStyleMode = map.get('avatar_style') === 'mono' ? 'mono' : 'colour';
    return {
      themePreference,
      avatarStyle,
      activeHostDeviceId: map.get('active_host_device_id') || null,
      phoneDisplayName: map.get('phone_display_name') || 'My Android Phone',
      workspaceMode: map.get('workspace_mode') === 'muse' ? 'muse' : 'mbots',
      backgroundAlertsEnabled: map.get('background_alerts_enabled') === '1',
    };
  }

  setPreference(key: string, value: string): void {
    this.db.runSync(
      `INSERT INTO app_preferences (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value],
    );
  }
}

/**
 * In-memory repository fallback for Node/Vitest unit tests (implements identical semantics).
 */
export class InMemoryOfflineCache implements OfflineCacheRepository {
  private computers = new Map<string, PairedComputerRecord>();
  private minions = new Map<string, MobileMinionSummary[]>();
  private pulses = new Map<string, CachedMusePulse>();
  private threads = new Map<string, MobileThreadSummary[]>(); // key: `${host}:${minion}`
  private messages = new Map<string, Map<string, MobileChatMessage>>(); // key: `${host}:${thread}`
  private channels = new Map<string, MobileChannelSummary[]>(); // key: host
  private channelMessages = new Map<string, Map<string, MobileChannelMessage>>(); // key: `${host}:${channel}`
  private museThreads = new Map<string, MobileMuseThread[]>(); // key: host
  private museMessages = new Map<string, Map<string, MobileMuseMessage>>(); // key: `${host}:${thread}`
  private museTasks = new Map<string, Map<string, MobileMuseTask>>(); // key: host
  private outbox: OutboundQueueItem[] = [];
  private approvals = new Map<string, MobileApprovalsInboxResult>();
  private briefings = new Map<string, MobileBriefingSnapshot>();
  private heartbeats = new Map<string, MobileHeartbeatsListResult>();
  private roles = new Map<string, MobileRolesAndOptionsResult>();
  private apps = new Map<string, MobileConnectedAppsResult>();
  private spaces = new Map<string, MobileMuseSpace[]>();
  private usageDashboards = new Map<string, MobileUsageDashboardResult>();
  private crmOverviews = new Map<string, MobileCrmOverviewResult>();
  private prefs = new Map<string, string>();

  listComputers(): PairedComputerRecord[] {
    return Array.from(this.computers.values()).sort((a, b) => {
      if (a.isHome !== b.isHome) return a.isHome ? -1 : 1;
      return b.pairedAt - a.pairedAt;
    });
  }

  upsertComputer(record: PairedComputerRecord): void {
    const shouldBeHome = record.isHome || this.computers.size === 0;
    if (shouldBeHome) {
      for (const [id, item] of this.computers) {
        if (id !== record.hostDeviceId && item.isHome) {
          this.computers.set(id, { ...item, isHome: false });
        }
      }
    }
    this.computers.set(record.hostDeviceId, { ...record, isHome: shouldBeHome });
  }

  setHomeComputer(hostDeviceId: string): void {
    for (const [id, item] of this.computers) {
      this.computers.set(id, { ...item, isHome: id === hostDeviceId });
    }
  }

  markComputerRevoked(hostDeviceId: string, reason: string): void {
    const cur = this.computers.get(hostDeviceId);
    if (cur) {
      this.computers.set(hostDeviceId, { ...cur, status: 'revoked', revokedReason: reason });
    }
  }

  deleteComputer(hostDeviceId: string): void {
    this.computers.delete(hostDeviceId);
    this.minions.delete(hostDeviceId);
    this.pulses.delete(hostDeviceId);
    this.channels.delete(hostDeviceId);
    this.museThreads.delete(hostDeviceId);
    this.museTasks.delete(hostDeviceId);
    this.approvals.delete(hostDeviceId);
    this.briefings.delete(hostDeviceId);
    this.heartbeats.delete(hostDeviceId);
    this.roles.delete(hostDeviceId);
    this.apps.delete(hostDeviceId);
    this.spaces.delete(hostDeviceId);
    for (const k of [...this.threads.keys()]) {
      if (k.startsWith(`${hostDeviceId}:`)) this.threads.delete(k);
    }
    for (const k of [...this.messages.keys()]) {
      if (k.startsWith(`${hostDeviceId}:`)) this.messages.delete(k);
    }
    for (const k of [...this.channelMessages.keys()]) {
      if (k.startsWith(`${hostDeviceId}:`)) this.channelMessages.delete(k);
    }
    for (const k of [...this.museMessages.keys()]) {
      if (k.startsWith(`${hostDeviceId}:`)) this.museMessages.delete(k);
    }
    this.outbox = this.outbox.filter((o) => o.hostDeviceId !== hostDeviceId);
    const list = this.listComputers();
    if (list.length > 0 && !list.some((c) => c.isHome)) {
      this.setHomeComputer(list[0]!.hostDeviceId);
    }
  }

  listMinions(hostDeviceId: string): MobileMinionSummary[] {
    return [...(this.minions.get(hostDeviceId) ?? [])].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  replaceMinions(hostDeviceId: string, minions: MobileMinionSummary[], syncedAt: number): void {
    this.minions.set(hostDeviceId, [...minions]);
    const cur = this.computers.get(hostDeviceId);
    if (cur) {
      this.computers.set(hostDeviceId, {
        ...cur,
        lastSyncedAt: syncedAt,
        lastSeenAt: syncedAt,
      });
    }
  }

  getMusePulse(hostDeviceId: string): CachedMusePulse | null {
    return this.pulses.get(hostDeviceId) ?? null;
  }

  saveMusePulse(pulse: CachedMusePulse): void {
    this.pulses.set(pulse.hostDeviceId, { ...pulse });
  }

  listThreads(hostDeviceId: string, minionId: string): MobileThreadSummary[] {
    return [...(this.threads.get(`${hostDeviceId}:${minionId}`) ?? [])].sort((a, b) => {
      if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }

  replaceThreads(hostDeviceId: string, minionId: string, threads: MobileThreadSummary[]): void {
    this.threads.set(`${hostDeviceId}:${minionId}`, [...threads]);
  }

  listMessages(hostDeviceId: string, threadId: string): MobileChatMessage[] {
    const map = this.messages.get(`${hostDeviceId}:${threadId}`);
    if (!map) return [];
    return Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
  }

  upsertMessages(hostDeviceId: string, messages: MobileChatMessage[]): void {
    for (const m of messages) {
      const key = `${hostDeviceId}:${m.threadId}`;
      let map = this.messages.get(key);
      if (!map) {
        map = new Map();
        this.messages.set(key, map);
      }
      map.set(m.id, { ...m });
    }
  }

  listChannels(hostDeviceId: string): MobileChannelSummary[] {
    return [...(this.channels.get(hostDeviceId) ?? [])].sort(
      (a, b) => (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt),
    );
  }

  replaceChannels(hostDeviceId: string, channels: MobileChannelSummary[]): void {
    this.channels.set(hostDeviceId, [...channels]);
  }

  listChannelMessages(hostDeviceId: string, channelId: string): MobileChannelMessage[] {
    const map = this.channelMessages.get(`${hostDeviceId}:${channelId}`);
    if (!map) return [];
    return Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
  }

  upsertChannelMessages(hostDeviceId: string, messages: MobileChannelMessage[]): void {
    for (const m of messages) {
      const key = `${hostDeviceId}:${m.channelId}`;
      let map = this.channelMessages.get(key);
      if (!map) {
        map = new Map();
        this.channelMessages.set(key, map);
      }
      map.set(m.id, { ...m });
    }
  }

  listMuseThreads(hostDeviceId: string): MobileMuseThread[] {
    return [...(this.museThreads.get(hostDeviceId) ?? [])].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }

  replaceMuseThreads(hostDeviceId: string, threads: MobileMuseThread[]): void {
    this.museThreads.set(hostDeviceId, [...threads]);
  }

  listMuseMessages(hostDeviceId: string, threadId: string): MobileMuseMessage[] {
    const map = this.museMessages.get(`${hostDeviceId}:${threadId}`);
    if (!map) return [];
    return Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
  }

  upsertMuseMessages(hostDeviceId: string, messages: MobileMuseMessage[]): void {
    for (const m of messages) {
      const key = `${hostDeviceId}:${m.threadId}`;
      let map = this.museMessages.get(key);
      if (!map) {
        map = new Map();
        this.museMessages.set(key, map);
      }
      map.set(m.id, { ...m });
    }
  }

  listMuseTasks(hostDeviceId: string): MobileMuseTask[] {
    const map = this.museTasks.get(hostDeviceId);
    if (!map) return [];
    return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  upsertMuseTasks(hostDeviceId: string, tasks: MobileMuseTask[]): void {
    let map = this.museTasks.get(hostDeviceId);
    if (!map) {
      map = new Map();
      this.museTasks.set(hostDeviceId, map);
    }
    for (const t of tasks) {
      map.set(t.id, { ...t });
    }
  }

  listOutbox(hostDeviceId: string): OutboundQueueItem[] {
    return this.outbox
      .filter((o) => o.hostDeviceId === hostDeviceId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  enqueueOutbox(item: OutboundQueueItem): void {
    if (this.outbox.some((o) => o.clientMessageId === item.clientMessageId)) return;
    this.outbox.push({ ...item, attachments: [...item.attachments] });
  }

  updateOutboxStatus(
    clientMessageId: string,
    status: OutboundQueueItem['status'],
    errorText: string | null = null,
  ): void {
    const idx = this.outbox.findIndex((o) => o.clientMessageId === clientMessageId);
    if (idx >= 0) {
      this.outbox[idx] = { ...this.outbox[idx]!, status, errorText };
    }
  }

  removeOutboxItem(clientMessageId: string): void {
    this.outbox = this.outbox.filter((o) => o.clientMessageId !== clientMessageId);
  }

  getApprovalsInbox(hostDeviceId: string): MobileApprovalsInboxResult | null {
    return this.approvals.get(hostDeviceId) ?? null;
  }

  saveApprovalsInbox(hostDeviceId: string, inbox: MobileApprovalsInboxResult): void {
    this.approvals.set(hostDeviceId, { ...inbox });
  }

  getBriefing(hostDeviceId: string): MobileBriefingSnapshot | null {
    return this.briefings.get(hostDeviceId) ?? null;
  }

  saveBriefing(hostDeviceId: string, briefing: MobileBriefingSnapshot): void {
    this.briefings.set(hostDeviceId, { ...briefing });
  }

  getHeartbeats(hostDeviceId: string): MobileHeartbeatsListResult | null {
    return this.heartbeats.get(hostDeviceId) ?? null;
  }

  saveHeartbeats(hostDeviceId: string, heartbeats: MobileHeartbeatsListResult): void {
    this.heartbeats.set(hostDeviceId, { ...heartbeats });
  }

  getRolesAndOptions(hostDeviceId: string): MobileRolesAndOptionsResult | null {
    return this.roles.get(hostDeviceId) ?? null;
  }

  saveRolesAndOptions(hostDeviceId: string, data: MobileRolesAndOptionsResult): void {
    this.roles.set(hostDeviceId, { ...data });
  }

  getConnectedApps(hostDeviceId: string): MobileConnectedAppsResult | null {
    return this.apps.get(hostDeviceId) ?? null;
  }

  saveConnectedApps(hostDeviceId: string, data: MobileConnectedAppsResult): void {
    this.apps.set(hostDeviceId, { ...data });
  }

  getMuseSpaces(hostDeviceId: string): MobileMuseSpace[] {
    return [...(this.spaces.get(hostDeviceId) ?? [])];
  }

  saveMuseSpaces(hostDeviceId: string, spaces: MobileMuseSpace[]): void {
    this.spaces.set(hostDeviceId, [...spaces]);
  }

  getUsageDashboard(hostDeviceId: string): MobileUsageDashboardResult | null {
    return this.usageDashboards.get(hostDeviceId) ?? null;
  }

  saveUsageDashboard(hostDeviceId: string, data: MobileUsageDashboardResult): void {
    this.usageDashboards.set(hostDeviceId, { ...data });
  }

  getCrmOverview(hostDeviceId: string): MobileCrmOverviewResult | null {
    return this.crmOverviews.get(hostDeviceId) ?? null;
  }

  saveCrmOverview(hostDeviceId: string, data: MobileCrmOverviewResult): void {
    this.crmOverviews.set(hostDeviceId, { ...data });
  }

  clearWorkspaceCache(): void {
    this.minions.clear();
    this.pulses.clear();
    this.threads.clear();
    this.messages.clear();
    this.channels.clear();
    this.channelMessages.clear();
    this.museThreads.clear();
    this.museMessages.clear();
    this.museTasks.clear();
    this.approvals.clear();
    this.briefings.clear();
    this.heartbeats.clear();
    this.roles.clear();
    this.apps.clear();
    this.spaces.clear();
    this.usageDashboards.clear();
    this.crmOverviews.clear();
    this.outbox = [];
  }

  getPreferences(): AppPreferences {
    const rawTheme = this.prefs.get('theme_preference');
    const themePreference: ThemePreference =
      rawTheme === 'dark' || rawTheme === 'light' || rawTheme === 'system' ? rawTheme : 'dark';
    const avatarStyle: AvatarStyleMode =
      this.prefs.get('avatar_style') === 'mono' ? 'mono' : 'colour';
    return {
      themePreference,
      avatarStyle,
      activeHostDeviceId: this.prefs.get('active_host_device_id') || null,
      phoneDisplayName: this.prefs.get('phone_display_name') || 'My Android Phone',
      workspaceMode: this.prefs.get('workspace_mode') === 'muse' ? 'muse' : 'mbots',
      backgroundAlertsEnabled: this.prefs.get('background_alerts_enabled') === '1',
    };
  }

  setPreference(key: string, value: string): void {
    this.prefs.set(key, value);
  }
}

let cachedRepo: OfflineCacheRepository | null = null;

export function getOfflineCache(): OfflineCacheRepository {
  if (cachedRepo) return cachedRepo;
  if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const SQLite = require('expo-sqlite') as {
      openDatabaseSync: (name: string) => SqliteDatabaseLike;
    };
    const db = SQLite.openDatabaseSync('mbots-mobile-v1.db');
    cachedRepo = new SqliteOfflineCache(db);
    return cachedRepo;
  }
  cachedRepo = new InMemoryOfflineCache();
  return cachedRepo;
}
