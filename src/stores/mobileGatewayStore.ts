import { create } from 'zustand';
import { formatApiError } from '../lib/api';
import type {
  MobileGatewayOverview,
  MobilePairingInviteView,
  MobilePairingScope,
  MobileRouteKind,
  UpdateMobileGatewayConfigInput,
} from '../lib/mobileGatewayApi';

// Strictly lazy: mobileGatewayApi, browserMobileGateway, and qrSvg are NEVER imported
// on initial desktop Team startup (0 bytes added to startup entry bundle).

export interface MobileGatewayStoreState {
  overview: MobileGatewayOverview | null;
  loading: boolean;
  error: string | null;
  latestInvite: MobilePairingInviteView | null;

  loadOverview: () => Promise<MobileGatewayOverview | null>;
  updateConfig: (input: UpdateMobileGatewayConfigInput) => Promise<MobileGatewayOverview>;
  createInvite: (input?: {
    routeKind?: MobileRouteKind;
    scope?: MobilePairingScope;
    label?: string;
  }) => Promise<MobilePairingInviteView>;
  cancelInvite: (inviteId: string) => Promise<void>;
  clearLatestInvite: () => void;
  revokePhone: (phoneId: string, reason?: string | null) => Promise<MobileGatewayOverview>;
  reset: () => void;
}

export const useMobileGatewayStore = create<MobileGatewayStoreState>((set, get) => ({
  overview: null,
  loading: false,
  error: null,
  latestInvite: null,

  loadOverview: async () => {
    set({ loading: true, error: null });
    try {
      const api = await import('../lib/mobileGatewayApi');
      const overview = await api.getMobileGatewayOverview();
      // Clear latestInvite if it was consumed or cancelled on desktop.
      const prevInvite = get().latestInvite;
      const stillActive =
        prevInvite && overview.activeInvites.some((i) => i.id === prevInvite.id);
      set({
        overview,
        loading: false,
        latestInvite: stillActive ? prevInvite : null,
      });
      return overview;
    } catch (err) {
      set({ loading: false, error: formatApiError(err) });
      return null;
    }
  },

  updateConfig: async (input) => {
    set({ error: null });
    const api = await import('../lib/mobileGatewayApi');
    const overview = await api.updateMobileGatewayConfig(input);
    set({
      overview,
      latestInvite: overview.config.enabled ? get().latestInvite : null,
    });
    return overview;
  },

  createInvite: async (input) => {
    set({ error: null });
    const api = await import('../lib/mobileGatewayApi');
    const invite = await api.createMobilePairingInvite(input);
    const overview = await api.getMobileGatewayOverview();
    set({ overview, latestInvite: invite });
    return invite;
  },

  cancelInvite: async (inviteId) => {
    set({ error: null });
    const api = await import('../lib/mobileGatewayApi');
    await api.cancelMobilePairingInvite(inviteId);
    const overview = await api.getMobileGatewayOverview();
    set((state) => ({
      overview,
      latestInvite: state.latestInvite?.id === inviteId ? null : state.latestInvite,
    }));
  },

  clearLatestInvite: () => set({ latestInvite: null }),

  revokePhone: async (phoneId, reason) => {
    set({ error: null });
    const api = await import('../lib/mobileGatewayApi');
    const overview = await api.revokePairedPhone(phoneId, reason);
    set({ overview });
    return overview;
  },

  reset: () =>
    set({
      overview: null,
      loading: false,
      error: null,
      latestInvite: null,
    }),
}));
