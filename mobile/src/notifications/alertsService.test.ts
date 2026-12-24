import { describe, expect, it } from 'vitest';
import {
  formatAlertForEvent,
  formatForegroundStatusNotification,
} from './alertsService';

describe('Zero-Cloud Local Alerts Formatter (#6, D-M5)', () => {
  it('formats Connected App approval.requested events cleanly', () => {
    const alert = formatAlertForEvent('approval.requested', {
      kind: 'requested',
      approval: {
        minionName: 'Penny',
        appName: 'Stripe',
        actionTitle: 'Wire $2,400 vendor invoice',
      },
    });
    expect(alert).toEqual({
      channel: 'approvals',
      title: 'Approval needed · Penny (Stripe)',
      body: 'Wire $2,400 vendor invoice',
      route: '/(tabs)/inbox',
      tabSegment: 'approvals',
    });
  });

  it('formats Telegram high-risk escalations and M Muse heartbeats cleanly', () => {
    const highRisk = formatAlertForEvent('muse.approval.requested', {
      targetKind: 'messenger_high_risk',
      targetId: 'mappr-1',
      riskTier: 'high_risk',
      platform: 'telegram',
      summary: 'Delete archived Q3 pricing deck',
    });
    expect(highRisk?.channel).toBe('approvals');
    expect(highRisk?.title).toContain('High-risk confirmation (telegram)');

    const hb = formatAlertForEvent('muse.heartbeat', {
      heartbeatId: 'hb-1',
      headline: 'Northstar deal waiting',
    });
    expect(hb?.channel).toBe('heartbeats');
    expect(hb?.body).toBe('Northstar deal waiting');
  });

  it('formats opt-in Android Foreground Service live status text', () => {
    expect(
      formatForegroundStatusNotification({
        hostName: 'Studio PC',
        connected: true,
        pendingCount: 2,
      }),
    ).toEqual({
      title: 'M Bots · Connected to Studio PC',
      body: '2 items waiting in Inbox · Zero-cloud E2EE active',
    });
    expect(
      formatForegroundStatusNotification({
        hostName: 'Studio PC',
        connected: false,
        pendingCount: 0,
      }),
    ).toEqual({
      title: 'M Bots · Reconnecting to Studio PC',
      body: 'All calm · Zero-cloud E2EE alerts active',
    });
  });
});
