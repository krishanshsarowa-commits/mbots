/**
 * Offline-First SQLite Cache (`expo-sqlite`, WAL mode) for M Bots Mobile (D-M4).
 *
 * Stores ONLY non-secret metadata:
 * - Paired computers (device ID, verified host fingerprint, routes, Home flag, status)
 * - Cached minion roster (names, roles, pixel character/palette, pin/computer assignment)
 * - Cached M Muse pulse counters (approvals, proposals, open deals, Spaces, Heartbeats)
 * - UI preferences (theme, Colour/Mono pixel avatar mode, active computer ID, phone label)
 *
 * Long-lived `deviceToken` secrets NEVER touch SQLite — they stay strictly in `tokenVault.ts`.
 */

import type {
  MobileMinionSummary,
  MobilePairingScope,
  MobileRouteKind,
} from '../../../shared/mobile-protocol';
import type { AvatarStyleMode, ThemePreference } from '../theme/tokens';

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

export interface AppPreferences {
  themePreference: ThemePreference;
  avatarStyle: AvatarStyleMode;
  activeHostDeviceId: string | null;
  phoneDisplayName: string;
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
  clearWorkspaceCache(): void;
  getPreferences(): AppPreferences;
  setPreference(key: string, value: string): void;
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
    return rows.map((r) => {
      let routes: AvailableRouteRecord[] = [];
      try {
        routes = JSON.parse(String(r.available_routes_json ?? '[]')) as AvailableRouteRecord[];
      } catch {
        routes = [];
      }
      return {
        hostDeviceId: String(r.host_device_id),
        displayName: String(r.display_name),
        hostFingerprint: String(r.host_fingerprint),
        hostPlatform: String(r.host_platform ?? 'windows'),
        scope: r.scope === 'read_only' ? 'read_only' : 'full_control',
        activeRouteKind: (r.active_route_kind as MobileRouteKind) ?? 'lan',
        wsUrl: String(r.ws_url),
        availableRoutes: routes,
        isHome: Number(r.is_home ?? 0) !== 0,
        status: r.status === 'revoked' ? 'revoked' : 'paired',
        pairedAt: Number(r.paired_at ?? 0),
        lastSeenAt: r.last_seen_at != null ? Number(r.last_seen_at) : null,
        lastSyncedAt: r.last_synced_at != null ? Number(r.last_synced_at) : null,
        revokedReason: String(r.revoked_reason ?? ''),
      };
    });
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

  clearWorkspaceCache(): void {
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

  clearWorkspaceCache(): void {
    this.minions.clear();
    this.pulses.clear();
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
