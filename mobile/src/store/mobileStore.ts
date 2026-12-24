/**
 * Central Mobile App State Store (Zustand).
 *
 * - Hydrates immediately from offline SQLite (`< 1.5 s` cold start in Airplane Mode).
 * - Defaults to the Home computer (`D-M4`).
 * - Coordinates live E2EE WebSocket sessions (`MbotsGatewayClient`) with multi-route fallback
 *   (LAN -> Tailscale -> Cloudflare; Relay unlocks in M.07).
 * - Immediately wipes Keystore credentials on `session.revoked` push event (`D-M5`).
 */

import { Platform } from 'react-native';
import { create } from 'zustand';
import type {
  MobileMinionSummary,
  MobileRouteKind,
} from '../../../shared/mobile-protocol';
import {
  GatewayClientError,
  MbotsGatewayClient,
  type MusePulseOverviewResult,
} from '../net/gatewayClient';
import {
  getOfflineCache,
  type AvailableRouteRecord,
  type CachedMusePulse,
  type PairedComputerRecord,
} from '../storage/offlineDb';
import { defaultTokenVault } from '../storage/tokenVault';
import type { AvatarStyleMode, ThemePreference } from '../theme/tokens';

export type ConnectionState = 'idle' | 'connecting' | 'online' | 'offline' | 'revoked';

export interface PairComputerInput {
  wsUrl: string;
  routeKind: MobileRouteKind;
  pairingCode: string;
  expectedFingerprintPrefix?: string;
  inviteId?: string;
}

interface MobileAppState {
  hydrated: boolean;
  phoneId: string | null;
  phoneDisplayName: string;
  themePreference: ThemePreference;
  avatarStyle: AvatarStyleMode;

  computers: PairedComputerRecord[];
  activeHostDeviceId: string | null;
  minions: MobileMinionSummary[];
  musePulse: CachedMusePulse | null;

  connectionState: ConnectionState;
  activeRouteKind: MobileRouteKind | null;
  lastPingMs: number | null;
  connectionError: string | null;
  syncing: boolean;

  hydrate: () => Promise<void>;
  pairComputer: (input: PairComputerInput) => Promise<PairedComputerRecord>;
  connectActiveComputer: () => Promise<void>;
  refreshActiveComputer: () => Promise<void>;
  pingActiveComputer: () => Promise<number | null>;
  selectComputer: (hostDeviceId: string) => Promise<void>;
  setHomeComputer: (hostDeviceId: string) => void;
  forgetComputer: (hostDeviceId: string) => Promise<void>;
  clearOfflineCache: () => void;
  setThemePreference: (pref: ThemePreference) => void;
  setAvatarStyle: (style: AvatarStyleMode) => void;
  setPhoneDisplayName: (name: string) => void;
  disconnectNow: () => void;
}

const gatewayClient = new MbotsGatewayClient();

function pickInitialComputer(
  computers: PairedComputerRecord[],
  preferredId: string | null,
): PairedComputerRecord | null {
  if (computers.length === 0) return null;
  // Default to Home computer on launch (D-M4); fall back to saved active or newest paired.
  const home = computers.find((c) => c.isHome);
  if (home) return home;
  if (preferredId) {
    const matched = computers.find((c) => c.hostDeviceId === preferredId);
    if (matched) return matched;
  }
  return computers[0] ?? null;
}

function buildRouteCandidates(computer: PairedComputerRecord): Array<{
  routeKind: MobileRouteKind;
  wsUrl: string;
}> {
  const ordered: Array<{ routeKind: MobileRouteKind; wsUrl: string }> = [];
  const seen = new Set<string>();
  const add = (routeKind: MobileRouteKind, wsUrl: string) => {
    const clean = wsUrl.trim();
    if (!clean || routeKind === 'relay') return;
    // Skip any malformed or port-0 endpoints so native Android OkHttp never throws.
    try {
      const u = new URL(clean);
      if (u.port) {
        const p = Number(u.port);
        if (!Number.isInteger(p) || p < 1 || p > 65535) return;
      }
    } catch {
      return;
    }
    const key = `${routeKind}|${clean}`;
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push({ routeKind, wsUrl: clean });
  };

  // Prefer last active route first, then LAN -> Tailscale -> Cloudflare waterfall.
  add(computer.activeRouteKind, computer.wsUrl);
  const priority: MobileRouteKind[] = ['lan', 'tailscale', 'cloudflare'];
  for (const rk of priority) {
    for (const r of computer.availableRoutes) {
      if (r.routeKind === rk && r.enabled && r.endpoint) {
        add(rk, r.endpoint);
      }
    }
  }
  return ordered;
}

function mapMusePulse(
  hostDeviceId: string,
  muse: MusePulseOverviewResult | null,
  channelsCount: number,
  pairedComputersCount: number,
  fallbackTeamCount: number,
  fallbackApprovalsCount: number,
): CachedMusePulse {
  const p = muse?.overview?.pulse;
  return {
    hostDeviceId,
    museNamespaceVersion: muse?.namespace ?? 'muse-v1',
    teamCount: p?.teamCount ?? fallbackTeamCount,
    pendingApprovalsCount: p?.pendingApprovalsCount ?? fallbackApprovalsCount,
    pendingProposalsCount: p?.pendingProposalsCount ?? 0,
    openDealsCount: p?.openDealsCount ?? 0,
    openDealsValueMinor: p?.openDealsValueMinor ?? 0,
    spacesCount: p?.spacesCount ?? 0,
    unreadHeartbeatsCount: p?.unreadHeartbeatsCount ?? 0,
    channelsCount,
    pairedComputersCount: p?.pairedComputersCount ?? pairedComputersCount,
    updatedAt: Date.now(),
  };
}

export const useMobileStore = create<MobileAppState>((set, get) => {
  gatewayClient.onEvent((eventName, payload) => {
    if (eventName === 'session.revoked') {
      const hostId = get().activeHostDeviceId;
      const reason =
        typeof (payload as { reason?: string })?.reason === 'string'
          ? (payload as { reason: string }).reason
          : 'Access revoked from desktop.';
      if (hostId) {
        const cache = getOfflineCache();
        cache.markComputerRevoked(hostId, reason);
        void defaultTokenVault.deleteDeviceToken(hostId);
        set({
          computers: cache.listComputers(),
          connectionState: 'revoked',
          connectionError: reason,
          lastPingMs: null,
        });
      }
    } else if (
      eventName === 'host.status_changed' ||
      eventName === 'muse.heartbeat' ||
      eventName === 'muse.approval.requested'
    ) {
      // Quietly refresh cached workspace & M Muse pulse when live push arrives.
      if (gatewayClient.connected) {
        void get().refreshActiveComputer();
      }
    }
  });

  gatewayClient.onClose(({ revoked, reason }) => {
    const curState = get().connectionState;
    if (curState === 'revoked') return;
    if (revoked) {
      const hostId = get().activeHostDeviceId;
      if (hostId) {
        const cache = getOfflineCache();
        cache.markComputerRevoked(hostId, reason || 'Access revoked by desktop.');
        void defaultTokenVault.deleteDeviceToken(hostId);
        set({
          computers: cache.listComputers(),
          connectionState: 'revoked',
          connectionError: reason || 'Access revoked by desktop. Pair again to reconnect.',
          lastPingMs: null,
        });
      }
      return;
    }
    if (get().activeHostDeviceId) {
      set({
        connectionState: 'offline',
        lastPingMs: null,
      });
    }
  });

  return {
    hydrated: false,
    phoneId: null,
    phoneDisplayName: Platform.OS === 'ios' ? 'My iPhone' : 'My Android Phone',
    themePreference: 'dark',
    avatarStyle: 'colour',

    computers: [],
    activeHostDeviceId: null,
    minions: [],
    musePulse: null,

    connectionState: 'idle',
    activeRouteKind: null,
    lastPingMs: null,
    connectionError: null,
    syncing: false,

    hydrate: async () => {
      if (get().hydrated) return;
      const cache = getOfflineCache();
      const prefs = cache.getPreferences();
      const computers = cache.listComputers();
      const initial = pickInitialComputer(computers, prefs.activeHostDeviceId);
      const activeId = initial?.hostDeviceId ?? null;
      const minions = activeId ? cache.listMinions(activeId) : [];
      const musePulse = activeId ? cache.getMusePulse(activeId) : null;

      set({
        hydrated: true,
        themePreference: prefs.themePreference,
        avatarStyle: prefs.avatarStyle,
        phoneDisplayName: prefs.phoneDisplayName,
        computers,
        activeHostDeviceId: activeId,
        minions,
        musePulse,
        connectionState:
          initial?.status === 'revoked'
            ? 'revoked'
            : initial
              ? 'offline'
              : 'idle',
        connectionError: initial?.status === 'revoked' ? initial.revokedReason : null,
      });

      const phoneId = await defaultTokenVault.getOrCreatePhoneId();
      set({ phoneId });

      if (initial && initial.status === 'paired') {
        void get().connectActiveComputer();
      }
    },

    pairComputer: async (input) => {
      const cache = getOfflineCache();
      const phoneId = get().phoneId ?? (await defaultTokenVault.getOrCreatePhoneId());
      set({ phoneId, connectionState: 'connecting', connectionError: null });

      try {
        const { session, pairResult } = await gatewayClient.connectAndPair({
          wsUrl: input.wsUrl,
          routeKind: input.routeKind,
          pairingCode: input.pairingCode,
          expectedFingerprintPrefix: input.expectedFingerprintPrefix,
          inviteId: input.inviteId,
          phoneId,
          displayName: get().phoneDisplayName,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          osVersion: `${Platform.OS} ${String(Platform.Version)}`,
          appVersion: '0.2.0',
        });

        // Save long-lived device token strictly in Android Keystore / iOS Keychain!
        await defaultTokenVault.saveDeviceToken(pairResult.hostDeviceId, pairResult.deviceToken);

        const [identity, summary, museOv, pingRes] = await Promise.all([
          gatewayClient.getHostIdentity().catch(() => null),
          gatewayClient.getWorkspaceSummary().catch(() => null),
          gatewayClient.getMuseOverview().catch(() => null),
          gatewayClient.ping().catch(() => null),
        ]);

        const availableRoutes: AvailableRouteRecord[] =
          identity?.availableRoutes?.map((r) => ({
            routeKind: r.routeKind,
            enabled: r.enabled,
            endpoint: r.endpoint,
          })) ?? [
            {
              routeKind: session.routeKind,
              enabled: true,
              endpoint: session.wsUrl,
            },
          ];

        const now = Date.now();
        const existing = cache
          .listComputers()
          .find((c) => c.hostDeviceId === pairResult.hostDeviceId);
        const record: PairedComputerRecord = {
          hostDeviceId: pairResult.hostDeviceId,
          displayName: identity?.hostDisplayName || pairResult.hostDisplayName,
          hostFingerprint: pairResult.hostFingerprint,
          hostPlatform: identity?.hostPlatform || 'windows',
          scope: pairResult.scope,
          activeRouteKind: session.routeKind,
          wsUrl: session.wsUrl,
          availableRoutes,
          isHome: existing ? existing.isHome : cache.listComputers().length === 0,
          status: 'paired',
          pairedAt: pairResult.pairedAt || now,
          lastSeenAt: now,
          lastSyncedAt: now,
          revokedReason: '',
        };

        cache.upsertComputer(record);
        cache.setPreference('active_host_device_id', record.hostDeviceId);

        const minions = summary?.minions ?? [];
        cache.replaceMinions(record.hostDeviceId, minions, now);

        const pulse = mapMusePulse(
          record.hostDeviceId,
          museOv,
          summary?.channelsCount ?? 0,
          summary?.pairedComputersCount ?? identity?.pairedComputersCount ?? 0,
          minions.length,
          summary?.pendingApprovalsCount ?? 0,
        );
        cache.saveMusePulse(pulse);

        set({
          computers: cache.listComputers(),
          activeHostDeviceId: record.hostDeviceId,
          minions: cache.listMinions(record.hostDeviceId),
          musePulse: pulse,
          connectionState: 'online',
          activeRouteKind: session.routeKind,
          lastPingMs: pingRes?.latencyMs ?? null,
          connectionError: null,
        });

        return record;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to pair with desktop computer.';
        set({
          connectionState: get().activeHostDeviceId ? 'offline' : 'idle',
          connectionError: message,
        });
        throw err;
      }
    },

    connectActiveComputer: async () => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return;
      const cache = getOfflineCache();
      const computer = cache.listComputers().find((c) => c.hostDeviceId === activeId);
      if (!computer) return;
      if (computer.status === 'revoked') {
        set({
          connectionState: 'revoked',
          connectionError: computer.revokedReason || 'Access revoked from desktop.',
        });
        return;
      }

      const token = await defaultTokenVault.getDeviceToken(activeId);
      if (!token) {
        cache.markComputerRevoked(activeId, 'Local session credential missing. Pair again.');
        set({
          computers: cache.listComputers(),
          connectionState: 'revoked',
          connectionError: 'Session credential missing on phone. Pair again.',
        });
        return;
      }

      const phoneId = get().phoneId ?? (await defaultTokenVault.getOrCreatePhoneId());
      set({ phoneId, connectionState: 'connecting', connectionError: null });

      const candidates = buildRouteCandidates(computer);
      let lastErr: Error | null = null;

      for (const candidate of candidates) {
        try {
          const session = await gatewayClient.connectSession({
            wsUrl: candidate.wsUrl,
            routeKind: candidate.routeKind,
            deviceToken: token,
            expectedHostDeviceId: computer.hostDeviceId,
            expectedHostFingerprint: computer.hostFingerprint,
            phoneId,
            displayName: get().phoneDisplayName,
            platform: Platform.OS === 'ios' ? 'ios' : 'android',
            osVersion: `${Platform.OS} ${String(Platform.Version)}`,
            appVersion: '0.2.0',
            timeoutMs: 4500,
          });

          set({
            connectionState: 'online',
            activeRouteKind: session.routeKind,
            connectionError: null,
          });
          await get().refreshActiveComputer();
          return;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
          if (
            err instanceof GatewayClientError &&
            (err.code === 'revoked' ||
              err.code === 'unpaired' ||
              err.code === 'auth_failed' ||
              err.code === 'fingerprint_mismatch')
          ) {
            if (err.code === 'revoked' || err.code === 'unpaired') {
              cache.markComputerRevoked(activeId, err.message);
              await defaultTokenVault.deleteDeviceToken(activeId);
              set({
                computers: cache.listComputers(),
                connectionState: 'revoked',
                connectionError: err.message,
                lastPingMs: null,
              });
            } else {
              set({
                connectionState: 'offline',
                connectionError: err.message,
                lastPingMs: null,
              });
            }
            return;
          }
        }
      }

      set({
        connectionState: 'offline',
        lastPingMs: null,
        connectionError:
          lastErr?.message ??
          'Computer is offline or unreachable right now. Showing your cached team.',
      });
    },

    refreshActiveComputer: async () => {
      const activeId = get().activeHostDeviceId;
      if (!activeId) return;
      if (!gatewayClient.connected) {
        await get().connectActiveComputer();
        return;
      }

      set({ syncing: true });
      try {
        const [identity, summary, museOv, pingRes] = await Promise.all([
          gatewayClient.getHostIdentity().catch(() => null),
          gatewayClient.getWorkspaceSummary(),
          gatewayClient.getMuseOverview().catch(() => null),
          gatewayClient.ping().catch(() => null),
        ]);

        const cache = getOfflineCache();
        const existing = cache.listComputers().find((c) => c.hostDeviceId === activeId);
        const now = Date.now();
        if (existing) {
          cache.upsertComputer({
            ...existing,
            displayName: identity?.hostDisplayName || summary.hostDisplayName || existing.displayName,
            hostPlatform: identity?.hostPlatform || existing.hostPlatform,
            availableRoutes:
              identity?.availableRoutes?.map((r) => ({
                routeKind: r.routeKind,
                enabled: r.enabled,
                endpoint: r.endpoint,
              })) ?? existing.availableRoutes,
            lastSeenAt: now,
            lastSyncedAt: now,
          });
        }
        cache.replaceMinions(activeId, summary.minions, now);
        const pulse = mapMusePulse(
          activeId,
          museOv,
          summary.channelsCount,
          summary.pairedComputersCount,
          summary.minions.length,
          summary.pendingApprovalsCount,
        );
        cache.saveMusePulse(pulse);

        set({
          computers: cache.listComputers(),
          minions: cache.listMinions(activeId),
          musePulse: pulse,
          lastPingMs: pingRes?.latencyMs ?? get().lastPingMs,
          connectionState: 'online',
          connectionError: null,
          syncing: false,
        });
      } catch (err) {
        set({
          syncing: false,
          connectionError: err instanceof Error ? err.message : 'Sync failed.',
        });
      }
    },

    pingActiveComputer: async () => {
      if (!gatewayClient.connected) {
        await get().connectActiveComputer();
        return get().lastPingMs;
      }
      try {
        const { latencyMs } = await gatewayClient.ping();
        set({ lastPingMs: latencyMs, connectionError: null });
        return latencyMs;
      } catch (err) {
        set({
          connectionState: 'offline',
          lastPingMs: null,
          connectionError: err instanceof Error ? err.message : 'Ping timed out.',
        });
        return null;
      }
    },

    selectComputer: async (hostDeviceId) => {
      const cache = getOfflineCache();
      gatewayClient.disconnect();
      cache.setPreference('active_host_device_id', hostDeviceId);
      const comp = cache.listComputers().find((c) => c.hostDeviceId === hostDeviceId);
      set({
        activeHostDeviceId: hostDeviceId,
        minions: cache.listMinions(hostDeviceId),
        musePulse: cache.getMusePulse(hostDeviceId),
        connectionState: comp?.status === 'revoked' ? 'revoked' : 'offline',
        activeRouteKind: comp?.activeRouteKind ?? null,
        lastPingMs: null,
        connectionError: comp?.status === 'revoked' ? comp.revokedReason : null,
      });
      if (comp && comp.status === 'paired') {
        await get().connectActiveComputer();
      }
    },

    setHomeComputer: (hostDeviceId) => {
      const cache = getOfflineCache();
      cache.setHomeComputer(hostDeviceId);
      set({ computers: cache.listComputers() });
    },

    forgetComputer: async (hostDeviceId) => {
      const cache = getOfflineCache();
      if (get().activeHostDeviceId === hostDeviceId) {
        gatewayClient.disconnect();
      }
      await defaultTokenVault.deleteDeviceToken(hostDeviceId);
      cache.deleteComputer(hostDeviceId);
      const remaining = cache.listComputers();
      const next = pickInitialComputer(remaining, null);
      const nextId = next?.hostDeviceId ?? null;
      cache.setPreference('active_host_device_id', nextId ?? '');
      set({
        computers: remaining,
        activeHostDeviceId: nextId,
        minions: nextId ? cache.listMinions(nextId) : [],
        musePulse: nextId ? cache.getMusePulse(nextId) : null,
        connectionState: next ? (next.status === 'revoked' ? 'revoked' : 'offline') : 'idle',
        activeRouteKind: next?.activeRouteKind ?? null,
        lastPingMs: null,
        connectionError: null,
      });
      if (next && next.status === 'paired') {
        void get().connectActiveComputer();
      }
    },

    clearOfflineCache: () => {
      const cache = getOfflineCache();
      cache.clearWorkspaceCache();
      set({ minions: [], musePulse: null });
    },

    setThemePreference: (pref) => {
      getOfflineCache().setPreference('theme_preference', pref);
      set({ themePreference: pref });
    },

    setAvatarStyle: (style) => {
      getOfflineCache().setPreference('avatar_style', style);
      set({ avatarStyle: style });
    },

    setPhoneDisplayName: (name) => {
      const clean = name.trim().slice(0, 48) || 'My Android Phone';
      getOfflineCache().setPreference('phone_display_name', clean);
      set({ phoneDisplayName: clean });
    },

    disconnectNow: () => {
      gatewayClient.disconnect();
      set({
        connectionState: get().activeHostDeviceId ? 'offline' : 'idle',
        lastPingMs: null,
      });
    },
  };
});
