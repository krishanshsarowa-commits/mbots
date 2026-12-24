/**
 * Zero-Cloud Local Alerts & Opt-In Android Foreground Service (`#6`, D-M5).
 *
 * - Delivers real Android system notifications directly from live E2EE WebSocket push events
 *   with ZERO third-party push servers, ZERO cloud accounts, and ZERO secret leakage.
 * - Opt-in background Foreground Service (`MbotsForegroundAlerts` native module) keeps the
 *   direct E2EE WebSocket alive with a quiet persistent Live Update status notification.
 * - Guards all native calls safely so Node/Vitest unit tests run cleanly without RN runtime.
 */

import type {
  MobileApprovalEventPayload,
  MobileEventName,
  MuseApprovalRequestedEventPayload,
} from '../../../shared/mobile-protocol';

export type AlertChannelKind = 'approvals' | 'briefings' | 'heartbeats';

export interface FormattedLocalAlert {
  channel: AlertChannelKind;
  title: string;
  body: string;
  route: '/(tabs)/inbox';
  tabSegment: 'approvals' | 'briefing' | 'heartbeats';
}

const CHANNEL_IDS: Record<AlertChannelKind, string> = {
  approvals: 'mbots_approvals',
  briefings: 'mbots_briefings',
  heartbeats: 'mbots_heartbeats',
};

function isReactNativeRuntime(): boolean {
  return typeof navigator !== 'undefined' && navigator.product === 'ReactNative';
}

/**
 * Pure helper mapping incoming encrypted WebSocket push events into user-facing local notifications.
 */
export function formatAlertForEvent(
  eventName: MobileEventName,
  payload: unknown,
): FormattedLocalAlert | null {
  if (eventName === 'approval.requested') {
    const ev = payload as MobileApprovalEventPayload | undefined;
    const appName = ev?.approval?.appName || 'Connected App';
    const botName = ev?.approval?.minionName || 'A teammate';
    const action = ev?.approval?.actionTitle || ev?.summary || 'An action needs your approval.';
    return {
      channel: 'approvals',
      title: `Approval needed · ${botName} (${appName})`,
      body: action,
      route: '/(tabs)/inbox',
      tabSegment: 'approvals',
    };
  }

  if (eventName === 'muse.approval.requested') {
    const ev = payload as MuseApprovalRequestedEventPayload | undefined;
    const isHighRisk = ev?.riskTier === 'high_risk' || ev?.targetKind === 'messenger_high_risk';
    const platform = ev?.platform ? ` (${ev.platform})` : '';
    return {
      channel: 'approvals',
      title: isHighRisk
        ? `High-risk confirmation${platform}`
        : 'M Muse proposal waiting',
      body: ev?.summary || 'Open Inbox to review and decide.',
      route: '/(tabs)/inbox',
      tabSegment: 'approvals',
    };
  }

  if (eventName === 'muse.heartbeat') {
    const ev = payload as
      | { headline?: string; run?: { heartbeatName?: string; headline?: string; detail?: string } }
      | undefined;
    const title = ev?.run?.heartbeatName
      ? `Heartbeat · ${ev.run.heartbeatName}`
      : 'M Muse Heartbeat Alert';
    const body =
      ev?.run?.headline || ev?.headline || ev?.run?.detail || 'A proactive business check needs attention.';
    return {
      channel: 'heartbeats',
      title,
      body,
      route: '/(tabs)/inbox',
      tabSegment: 'heartbeats',
    };
  }

  if (eventName === 'briefing.updated') {
    const ev = payload as
      | { run?: { automationName?: string; status?: string; summaryMarkdown?: string } }
      | undefined;
    const name = ev?.run?.automationName || 'Morning Briefing';
    const body =
      ev?.run?.summaryMarkdown?.slice(0, 120) ||
      'A scheduled run or briefing update is ready in your Inbox.';
    return {
      channel: 'briefings',
      title: `Briefing ready · ${name}`,
      body,
      route: '/(tabs)/inbox',
      tabSegment: 'briefing',
    };
  }

  return null;
}

export function formatForegroundStatusNotification(input: {
  hostName: string;
  connected: boolean;
  pendingCount: number;
}): { title: string; body: string } {
  const host = input.hostName.trim() || 'M Bots Desktop';
  const title = input.connected
    ? `M Bots · Connected to ${host}`
    : `M Bots · Reconnecting to ${host}`;
  const body =
    input.pendingCount > 0
      ? `${input.pendingCount} ${input.pendingCount === 1 ? 'item' : 'items'} waiting in Inbox · Zero-cloud E2EE active`
      : 'All calm · Zero-cloud E2EE alerts active';
  return { title, body };
}

let initialized = false;

export async function initializeLocalNotifications(): Promise<void> {
  if (initialized || !isReactNativeRuntime()) return;
  initialized = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Platform } = require('react-native') as typeof import('react-native');

    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_IDS.approvals, {
        name: 'Action & High-Risk Approvals',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 180, 100, 180],
        lightColor: '#D71921',
      });
      await Notifications.setNotificationChannelAsync(CHANNEL_IDS.briefings, {
        name: 'Briefings & Scheduled Runs',
        importance: Notifications.AndroidImportance.DEFAULT,
        lightColor: '#D71921',
      });
      await Notifications.setNotificationChannelAsync(CHANNEL_IDS.heartbeats, {
        name: 'M Muse Heartbeats',
        importance: Notifications.AndroidImportance.DEFAULT,
        lightColor: '#D71921',
      });
    }
  } catch {
    // Graceful no-op if native notification module unavailable
  }
}

export async function getAlertPermissionStatus(): Promise<'granted' | 'denied' | 'undetermined'> {
  if (!isReactNativeRuntime()) return 'undetermined';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    const res = await Notifications.getPermissionsAsync();
    if (res.granted) return 'granted';
    return res.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'undetermined';
  }
}

export async function requestAlertPermissions(): Promise<boolean> {
  if (!isReactNativeRuntime()) return false;
  try {
    await initializeLocalNotifications();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    const req = await Notifications.requestPermissionsAsync();
    return req.granted;
  } catch {
    return false;
  }
}

export async function sendLocalAlert(alert: FormattedLocalAlert): Promise<boolean> {
  if (!isReactNativeRuntime()) return false;
  try {
    await initializeLocalNotifications();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return false;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: alert.title,
        body: alert.body,
        data: { route: alert.route, segment: alert.tabSegment },
        sound: 'default',
      },
      trigger: {
        channelId: CHANNEL_IDS[alert.channel],
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncForegroundAlertService(options: {
  enabled: boolean;
  hostName: string;
  connected: boolean;
  pendingCount: number;
}): Promise<boolean> {
  if (!isReactNativeRuntime()) return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NativeModules, Platform } = require('react-native') as typeof import('react-native');
    if (Platform.OS !== 'android') return false;
    const mod = NativeModules.MbotsForegroundAlerts as
      | {
          startService: (title: string, body: string) => Promise<boolean>;
          updateService: (title: string, body: string) => Promise<boolean>;
          stopService: () => Promise<boolean>;
        }
      | undefined;
    if (!mod) return false;
    if (!options.enabled) {
      await mod.stopService();
      return false;
    }
    const { title, body } = formatForegroundStatusNotification(options);
    await mod.startService(title, body);
    return true;
  } catch {
    return false;
  }
}
