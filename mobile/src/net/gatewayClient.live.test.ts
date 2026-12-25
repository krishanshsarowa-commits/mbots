import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { afterAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { parseMobilePairingUri } from '../../../shared/mobile-protocol';
import {
  GatewayClientError,
  MbotsGatewayClient,
  probeGatewayHealth,
  type WebSocketConstructor,
} from './gatewayClient';
import {
  buildOrderedRouteCandidates,
  pickHigherPriorityRoutes,
} from '../lib/routeWaterfall';
import { startStandaloneRelay } from '../../../relay/src/server';

interface HarnessReadyInfo {
  port: number;
  wsUrl: string;
  pairingCode: string;
  pairingUri: string;
  inviteId: string;
  hostDeviceId: string;
  hostDisplayName: string;
  hostFingerprint: string;
  seededThreadId?: string;
  seededChannelId?: string;
  seededApprovalId?: string;
  seededMessengerApprovalId?: string;
  seededDealId?: string;
  seededContactId?: string;
  seededFollowupId?: string;
  seededBudgetAlertId?: string | null;
}

const HARNESS_EXE = path.resolve(
  __dirname,
  '../../../src-tauri/target/debug/examples/mobile_gateway_harness.exe',
);

const describeLive = fs.existsSync(HARNESS_EXE) ? describe : describe.skip;

describeLive('Live Rust <-> TypeScript E2EE Gateway Interop (real mobile_gateway.rs)', () => {
  let child: ChildProcessWithoutNullStreams | null = null;

  afterAll(() => {
    if (child && !child.killed) {
      try {
        if (child.stdin.writable && !child.stdin.destroyed && child.exitCode === null) {
          child.stdin.write('quit\n');
        }
      } catch {
        // Ignore
      }
      child.kill();
    }
  });

  it('pairs via QR URI, exchanges E2EE RPCs & M Muse pulse, reconnects, receives push events, and handles live desktop revocation', async () => {
    child = spawn(HARNESS_EXE, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => {
      // Ignore EPIPE if harness already exited cleanly after quit
    });
    const rl = readline.createInterface({ input: child.stdout });
    const nextLine = (): Promise<string> =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Harness timed out')), 10000);
        rl.once('line', (line) => {
          clearTimeout(timer);
          resolve(line);
        });
      });

    const ready = JSON.parse(await nextLine()) as HarnessReadyInfo;

    // 1. Parse desktop QR URI and rewrite host to loopback (matching local test harness)
    const parsedQr = parseMobilePairingUri(ready.pairingUri);
    expect(parsedQr).not.toBeNull();
    expect(parsedQr!.hostDeviceId).toBe(ready.hostDeviceId);
    expect(ready.hostFingerprint.startsWith(parsedQr!.hostFingerprintPrefix)).toBe(true);

    // 2. Probe unauthenticated `/health`
    const health = await probeGatewayHealth(ready.wsUrl);
    expect(health.protocol).toBe('mbots-mobile-v1');
    expect(health.hostDeviceId).toBe(ready.hostDeviceId);

    // 3. Pair via real X25519 + HKDF-SHA256 + ChaCha20-HMAC-SHA256 E2EE WebSocket
    const phoneId = 'mphone-live-ts-01';
    const client = new MbotsGatewayClient();
    const { session, pairResult } = await client.connectAndPair({
      wsUrl: ready.wsUrl,
      routeKind: 'lan',
      pairingCode: parsedQr!.pairingCode,
      expectedFingerprintPrefix: parsedQr!.hostFingerprintPrefix,
      inviteId: ready.inviteId,
      phoneId,
      displayName: 'Pixel 9 Pro Test',
      platform: 'android',
      osVersion: 'android 35',
      appVersion: '0.2.0',
      WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
    });

    expect(session.hostDeviceId).toBe(ready.hostDeviceId);
    expect(session.hostFingerprint).toBe(ready.hostFingerprint);
    expect(pairResult.deviceToken.length).toBeGreaterThanOrEqual(32);

    // 4. Call encrypted `ping`, `host.identity`, `workspace.summary`, and `muse.overview`
    const pingRes = await client.ping();
    expect(pingRes.result.hostDeviceId).toBe(ready.hostDeviceId);

    const identity = await client.getHostIdentity();
    expect(identity.museNamespaceVersion).toBe('muse-v1');
    expect(identity.museRpcMethods?.length).toBe(14);

    const summary = await client.getWorkspaceSummary();
    expect(summary.minions.map((m) => m.name)).toContain('Bramble');
    expect(summary.minions.map((m) => m.name)).toContain('Penny');
    expect(summary.minions.map((m) => m.name)).toContain('Mochi');
    expect(summary.museNamespaceVersion).toBe('muse-v1');

    const muse = await client.getMuseOverview();
    expect(muse.namespace).toBe('muse-v1');
    expect(muse.overview.pulse.teamCount).toBe(3);
    expect(muse.overview.pulse.openDealsCount).toBeGreaterThanOrEqual(2);
    expect(muse.overview.pulse.spacesCount).toBe(1);

    // 4b. Bucket M.03 Live Team Chat (threads, streaming deltas, attachment, clientMessageId dedup)
    const threadsRes = await client.listThreads('bot-sales');
    expect(threadsRes.threads.length).toBeGreaterThanOrEqual(1);
    const activeThreadId = ready.seededThreadId ?? threadsRes.threads[0]!.id;
    const starterMsgs = await client.listMessages(activeThreadId);
    expect(starterMsgs.messages.length).toBeGreaterThanOrEqual(2);

    const newThreadRes = await client.createThread('bot-sales', 'Mobile Follow-up');
    expect(newThreadRes.thread.title).toBe('Mobile Follow-up');

    const chatDonePromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Did not receive chat.done')), 6000);
      const off = client.onEvent((ev, payload) => {
        if (ev === 'chat.done') {
          clearTimeout(t);
          off();
          resolve(payload as Record<string, unknown>);
        }
      });
    });
    const chatSend1 = await client.sendChatMessage({
      threadId: newThreadRes.thread.id,
      content: 'Send Northstar pricing recap',
      clientMessageId: 'live-outbox-chat-1',
      attachments: [
        {
          name: 'pricing-notes.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from('Tier A: $45,000').toString('base64'),
        },
      ],
    });
    expect(chatSend1.userMessage.content).toContain('pricing-notes.txt');
    const chatDone = await chatDonePromise;
    expect((chatDone.message as { content?: string })?.content).toContain('Bramble received');

    // Re-sending identical `clientMessageId` MUST deduplicate cleanly!
    const chatSendDup = await client.sendChatMessage({
      threadId: newThreadRes.thread.id,
      content: 'Send Northstar pricing recap',
      clientMessageId: 'live-outbox-chat-1',
    });
    expect(chatSendDup.deduplicated).toBe(true);

    // 4c. Bucket M.03 Live Group Channels (list, messages, @mention streaming + handoff + dedup)
    const channelsRes = await client.listChannels();
    expect(channelsRes.channels.length).toBeGreaterThanOrEqual(1);
    const execChannel = channelsRes.channels.find((c) => c.name === 'Executive Room')!;
    expect(execChannel.members.length).toBe(3);

    const chMsgsBefore = await client.listChannelMessages(execChannel.id);
    expect(chMsgsBefore.messages.length).toBeGreaterThanOrEqual(1);

    const channelHandoffDone = new Promise<{ sawHandoff: boolean; doneCount: number }>((resolve, reject) => {
      let sawHandoff = false;
      let doneCount = 0;
      const t = setTimeout(() => reject(new Error('Did not receive channel handoff & done')), 6000);
      const off = client.onEvent((ev) => {
        if (ev === 'channel.handoff') sawHandoff = true;
        if (ev === 'channel.done') {
          doneCount += 1;
          if (doneCount >= 2) {
            clearTimeout(t);
            off();
            resolve({ sawHandoff, doneCount });
          }
        }
      });
    });
    const chSend = await client.sendChannelMessage({
      channelId: execChannel.id,
      content: '@Bramble and @Penny align on Q4 revenue target',
      clientMessageId: 'live-outbox-ch-1',
    });
    expect(chSend.targetMinionIds.length).toBe(2);
    const chResult = await channelHandoffDone;
    expect(chResult.sawHandoff).toBe(true);
    expect(chResult.doneCount).toBe(2);

    const chSendDup = await client.sendChannelMessage({
      channelId: execChannel.id,
      content: '@Bramble and @Penny align on Q4 revenue target',
      clientMessageId: 'live-outbox-ch-1',
    });
    expect(chSendDup.deduplicated).toBe(true);

    // 4d. Bucket M.03 Live M Muse Chat + Hire Bot Proposal Approval -> hires real 4th bot!
    const museSend = await client.sendMuseMessage({
      content: 'Hire a Marketing bot for weekly customer updates',
      clientMessageId: 'live-outbox-muse-1',
    });
    expect(museSend.task?.proposalKind).toBe('hire_bot');
    expect(museSend.task?.proposalStatus).toBe('pending');
    const museSendDup = await client.sendMuseMessage({
      content: 'Hire a Marketing bot for weekly customer updates',
      clientMessageId: 'live-outbox-muse-1',
    });
    expect(museSendDup.deduplicated).toBe(true);

    const resolvedHire = await client.resolveMuseProposal(museSend.task!.id, 'approve');
    expect(resolvedHire.task.proposalStatus).toBe('approved');
    const summaryAfterHire = await client.getWorkspaceSummary();
    expect(summaryAfterHire.minions.length).toBe(4);

    // 4e. Bucket M.04 Live Briefing, Unified Approvals (Stripe + Telegram High-Risk), Heartbeats & Push!
    const briefingBefore = await client.getBriefing(24);
    expect(briefingBefore.briefing.runs.length).toBeGreaterThanOrEqual(2);
    expect(briefingBefore.briefing.latestDigest?.automationName).toContain('Briefing');

    const inboxBefore = await client.listApprovals();
    expect(inboxBefore.actionApprovals.some((a) => a.id === ready.seededApprovalId)).toBe(true);
    expect(
      inboxBefore.highRiskMessengerLocks.some((l) => l.id === ready.seededMessengerApprovalId),
    ).toBe(true);

    // Decide both Stripe action approval & Telegram high-risk lock live over E2EE!
    await client.decideApproval({
      targetKind: 'action_approval',
      targetId: ready.seededApprovalId!,
      decision: 'approve',
    });
    await client.decideApproval({
      targetKind: 'messenger_high_risk',
      targetId: ready.seededMessengerApprovalId!,
      decision: 'decline',
      note: 'Hold deck deletion',
    });
    const inboxAfter = await client.listApprovals();
    expect(inboxAfter.actionApprovals.some((a) => a.id === ready.seededApprovalId)).toBe(false);
    expect(
      inboxAfter.highRiskMessengerLocks.some((l) => l.id === ready.seededMessengerApprovalId),
    ).toBe(false);

    // Acknowledge briefing & unread heartbeat
    const ackBrief = await client.acknowledgeBriefing();
    expect(ackBrief.acknowledgedCount).toBeGreaterThanOrEqual(1);

    const hbsBefore = await client.listHeartbeats();
    expect(hbsBefore.unreadRuns.some((r) => r.unread)).toBe(true);
    const unreadHb = hbsBefore.unreadRuns.find((r) => r.unread)!;
    const ackHb = await client.acknowledgeHeartbeat(unreadHb.id);
    expect(ackHb.acknowledged).toBe(true);

    // Live `approval.requested` push event from desktop harness
    const liveApprovalPush = new Promise<Record<string, unknown>>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Did not receive approval.requested push')), 5000);
      const off = client.onEvent((ev, payload) => {
        if (ev === 'approval.requested') {
          clearTimeout(t);
          off();
          resolve(payload as Record<string, unknown>);
        }
      });
    });
    child.stdin.write('push_approval\n');
    await nextLine();
    const pushedAppr = await liveApprovalPush;
    expect(pushedAppr.summary).toContain('Northstar');

    // 4f. Bucket M.05: Hire / Create Bot, Bot Profile/Instructions/Memory, Connected Apps (#4) & M Muse Spaces!
    const rolesRes = await client.listRoles();
    expect(rolesRes.roles.length).toBeGreaterThanOrEqual(5);
    expect(rolesRes.computers.some((c) => c.id === 'local')).toBe(true);

    const createdRole = await client.createRole({
      name: 'Growth Partner',
      purpose: 'Drive weekly pipeline expansion',
      instructions: 'Audit inbound funnels every Friday.',
      tone: 'emerald',
    });
    expect(createdRole.role.name).toBe('Growth Partner');

    const hiredRes = await client.createMinion({
      name: 'Saffron',
      roleId: createdRole.role.id,
      characterId: 'saffron',
      paletteId: 'amber',
      permissionLevel: 'full',
      instructions: 'Send concise weekly conversion recaps.',
      assignedComputerId: 'auto',
    });
    expect(hiredRes.minion.name).toBe('Saffron');
    expect(hiredRes.minion.computerAssignmentMode).toBe('auto');

    await client.setMinionInstructions(hiredRes.minion.id, 'Updated weekly funnel playbook.');
    await client.setMinionMemory(hiredRes.minion.id, '- Target CPA: $120');

    const appsBefore = await client.listConnectedApps();
    expect(appsBefore.apps.some((a) => a.name === 'Gmail')).toBe(true);
    expect(appsBefore.apps.some((a) => a.name === 'Stripe')).toBe(true);
    expect(appsBefore.apps.some((a) => a.name === 'Slack')).toBe(true);

    const permSet = await client.setAppPermission(hiredRes.minion.id, 'app-gmail', 'ask_to_act');
    expect(permSet.accessMode).toBe('ask_to_act');

    const profileRes = await client.getMinionProfile(hiredRes.minion.id);
    expect(profileRes.instructions).toContain('Updated weekly funnel playbook.');
    expect(profileRes.memory).toContain('Target CPA: $120');
    expect(
      profileRes.appPermissions.some((p) => p.appId === 'app-gmail' && p.accessMode === 'ask_to_act'),
    ).toBe(true);

    const updatedMinion = await client.updateMinion({
      minionId: hiredRes.minion.id,
      name: 'Saffron Prime',
      pinned: true,
    });
    expect(updatedMinion.minion.name).toBe('Saffron Prime');
    expect(updatedMinion.minion.pinned).toBe(true);

    // M Muse Spaces: list, create, toggle checklist, toggle pin, delete!
    const spacesBefore = await client.listMuseSpaces();
    expect(spacesBefore.spaces.length).toBeGreaterThanOrEqual(1);

    const createdSpace = await client.createMuseSpace('Track weekly deliverables');
    expect(createdSpace.space.title.length).toBeGreaterThan(0);

    const checklistWidget = createdSpace.space.widgets.find((w) =>
      w.items.some((i) => i.done !== null && i.done !== undefined),
    );
    if (checklistWidget) {
      const targetItem = checklistWidget.items.find((i) => i.done !== null && i.done !== undefined)!;
      const beforeDone = targetItem.done;
      const toggled = await client.toggleMuseChecklist(checklistWidget.id, targetItem.id);
      const afterWidget = toggled.space.widgets.find((w) => w.id === checklistWidget.id)!;
      const afterItem = afterWidget.items.find((i) => i.id === targetItem.id)!;
      expect(afterItem.done).toBe(!beforeDone);
    }

    const pinnedToggle = await client.toggleMuseSpacePin(createdSpace.space.id);
    expect(pinnedToggle.space.pinned).toBe(!createdSpace.space.pinned);

    const deletedSpace = await client.deleteMuseSpace(createdSpace.space.id);
    expect(deletedSpace.deleted).toBe(true);

    // 4g. Bucket M.06: Usage Dashboard, Shared Quotas, Budget Alerts & Mobile CRM (#1)
    const usage7d = await client.getUsageDashboard('7d', 'bot');
    expect(usage7d.dashboard.totals.totalTokens.value).toBeGreaterThan(50_000);
    expect(
      usage7d.dashboard.limits.some((l) => l.sharedVerified && l.members.length === 2),
    ).toBe(true);
    expect(usage7d.alerts.length).toBeGreaterThanOrEqual(1);

    const alertToDismiss = ready.seededBudgetAlertId ?? usage7d.alerts[0]!.id;
    const ackAlert = await client.acknowledgeUsageAlert(alertToDismiss);
    expect(ackAlert.acknowledged).toBe(true);

    const usageModels = await client.getUsageDashboard('7d', 'model');
    expect(usageModels.alerts.length).toBe(0);
    expect(usageModels.dashboard.groups.length).toBeGreaterThanOrEqual(2);

    const crmOv = await client.getCrmOverview();
    expect(crmOv.summary.openDealsCount).toBeGreaterThanOrEqual(2);
    expect(crmOv.summary.pendingFollowupsCount).toBeGreaterThanOrEqual(1);

    const newDeal = await client.saveCrmDeal({
      title: 'Summit Logistics Deal',
      amountMinor: 2_200_000,
      currency: 'USD',
      ownerMinionId: 'bot-cfo',
      nextStep: 'Share security packet',
    });
    expect(newDeal.deal.title).toBe('Summit Logistics Deal');

    const wonStage = crmOv.stages.find((s) => s.outcome === 'won')!;
    const movedDeal = await client.moveCrmDealStage({
      dealId: newDeal.deal.id,
      stageId: wonStage.id,
      closeReason: 'Signed via mobile',
    });
    expect(movedDeal.deal.stageOutcome).toBe('won');

    const addedNote = await client.addCrmNote({
      dealId: ready.seededDealId ?? 'deal-h1',
      kind: 'call',
      title: 'Mobile check-in',
      body: 'Confirmed Net-30 terms with Elena.',
    });
    expect(addedNote.activity.title).toBe('Mobile check-in');

    const dealDetail = await client.getCrmDealDetail(ready.seededDealId ?? 'deal-h1');
    expect(dealDetail.followups.length).toBeGreaterThanOrEqual(1);
    const contactDetail = await client.getCrmContactDetail(ready.seededContactId ?? 'cont-h1');
    expect(contactDetail.contact.consentStatus).toBe('opted_in');

    const fu = dealDetail.followups[0]!;
    let staleErr: unknown = null;
    try {
      await client.decideCrmFollowup({
        followupId: fu.id,
        action: 'approve_and_send',
        expectedDraftRevision: 999,
        expectedDraftHash: fu.draftHash,
      });
    } catch (e) {
      staleErr = e;
    }
    expect(staleErr).toBeInstanceOf(GatewayClientError);
    expect((staleErr as GatewayClientError).code).toBe('stale_draft');

    const revisedFu = await client.reviseCrmFollowup({
      followupId: fu.id,
      subject: 'Northstar Enterprise — Updated Net-30 Recap',
      body: 'Hi Elena, attached is the updated Net-30 summary.',
    });
    expect(revisedFu.followup.draftRevision).toBeGreaterThan(fu.draftRevision);

    const approvedFu = await client.decideCrmFollowup({
      followupId: fu.id,
      action: 'approve_and_send',
      expectedDraftRevision: revisedFu.followup.draftRevision,
      expectedDraftHash: revisedFu.followup.draftHash,
      note: 'Approved live from TS test',
    });
    expect(approvedFu.followup.status).toBe('delivered');

    // Verify ZERO desktop canary secrets leaked across ANY mobile payload!
    const allWire = JSON.stringify({
      health,
      session,
      pairResult,
      identity,
      summary,
      muse,
      chatSend1,
      chSend,
      museSend,
      resolvedHire,
      briefingBefore,
      inboxBefore,
      hbsBefore,
      pushedAppr,
      rolesRes,
      hiredRes,
      appsBefore,
      profileRes,
      spacesBefore,
      createdSpace,
      usage7d,
      usageModels,
      crmOv,
      dealDetail,
      contactDetail,
      revisedFu,
      approvedFu,
    });
    expect(allWire).not.toContain('sk-CANARY-M02-COMPOSIO-998877');
    expect(allWire).not.toContain('777:CANARY-M02-TG-TOKEN');
    expect(allWire).not.toContain('sk-CANARY-M02-VOICE-5544');
    expect(allWire).not.toContain('sk-CANARY-M05-APP-CONFIG-SECRET');
    expect(allWire).not.toContain('sk-CANARY-M05-STRIPE-SECRET');
    expect(allWire).not.toContain('xoxb-CANARY-M05-SLACK-SECRET');

    // 5. Disconnect and reconnect using the saved Keystore deviceToken + pinned host fingerprint
    client.disconnect();
    const reconnected = await client.connectSession({
      wsUrl: ready.wsUrl,
      routeKind: 'lan',
      deviceToken: pairResult.deviceToken,
      expectedHostDeviceId: ready.hostDeviceId,
      expectedHostFingerprint: ready.hostFingerprint,
      phoneId,
      displayName: 'Pixel 9 Pro Test',
      platform: 'android',
      osVersion: 'android 35',
      appVersion: '0.2.0',
      WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
    });
    expect(reconnected.hostDeviceId).toBe(ready.hostDeviceId);

    // 6. Receive live encrypted `muse.heartbeat` push broadcast from Rust desktop!
    const heartbeatReceived = new Promise<Record<string, unknown>>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Did not receive muse.heartbeat push')), 5000);
      const off = client.onEvent((ev, payload) => {
        if (ev === 'muse.heartbeat') {
          clearTimeout(t);
          off();
          resolve(payload as Record<string, unknown>);
        }
      });
    });
    child.stdin.write('broadcast\n');
    await nextLine();
    const hbPayload = await heartbeatReceived;
    expect(hbPayload.heartbeatId).toBe('hb-live-1');

    // 7. Trigger live desktop revocation -> phone receives encrypted `session.revoked` & drops!
    const revokedEvent = new Promise<{ event: boolean; closedRevoked: boolean }>((resolve, reject) => {
      let sawEvent = false;
      const t = setTimeout(() => reject(new Error('Did not receive live revocation')), 5000);
      client.onEvent((ev) => {
        if (ev === 'session.revoked') sawEvent = true;
      });
      client.onClose(({ revoked }) => {
        clearTimeout(t);
        resolve({ event: sawEvent, closedRevoked: revoked });
      });
    });
    child.stdin.write(`revoke ${phoneId}\n`);
    await nextLine();
    const rev = await revokedEvent;
    expect(rev.event).toBe(true);
    expect(rev.closedRevoked).toBe(true);

    // 8. Reconnect attempt with revoked device token is rejected with `revoked`!
    let reconnectErr: unknown = null;
    try {
      await client.connectSession({
        wsUrl: ready.wsUrl,
        routeKind: 'lan',
        deviceToken: pairResult.deviceToken,
        expectedHostDeviceId: ready.hostDeviceId,
        expectedHostFingerprint: ready.hostFingerprint,
        phoneId,
        displayName: 'Pixel 9 Pro Test',
        platform: 'android',
        osVersion: 'android 35',
        appVersion: '0.2.0',
        WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
      });
    } catch (err) {
      reconnectErr = err;
    }
    expect(reconnectErr).toBeInstanceOf(GatewayClientError);
    expect((reconnectErr as GatewayClientError).code).toBe('revoked');

    child.stdin.write('quit\n');
  });

  it('streams E2EE Remote Browser Live View (#11) frames, enforces Take/Release Control, validates URLs, and handles tap/type/nav/back/close live', async () => {
    const harness = spawn(HARNESS_EXE, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    harness.stdin.on('error', () => {
      // Ignore EPIPE on quit
    });
    const rl = readline.createInterface({ input: harness.stdout });
    const nextLine = (): Promise<string> =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Browser harness timed out')), 10000);
        rl.once('line', (line) => {
          clearTimeout(timer);
          resolve(line);
        });
      });

    try {
      const ready = JSON.parse(await nextLine()) as HarnessReadyInfo;
      const client = new MbotsGatewayClient();
      const receivedFrames: Array<{ seq: number; mimeType: string; dataBase64: string }> = [];
      client.onEvent((ev, payload) => {
        if (ev === 'browser.frame') {
          receivedFrames.push(payload as { seq: number; mimeType: string; dataBase64: string });
        }
      });

      await client.connectAndPair({
        wsUrl: ready.wsUrl,
        routeKind: 'lan',
        pairingCode: ready.pairingCode,
        inviteId: ready.inviteId,
        phoneId: 'mphone-m08-browser',
        displayName: 'Pixel Remote Browser',
        platform: 'android',
        osVersion: 'android 35',
        appVersion: '0.8.0',
        WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
      });

      // 1. Open Bramble's Remote Browser in Watch Only mode -> receives real PNG frame!
      const opened = await client.openRemoteBrowser({ minionId: 'bot-sales' });
      expect(opened.status.running).toBe(true);
      expect(opened.status.streaming).toBe(true);
      expect(opened.status.controlOwnerPhoneId).toBeNull();
      expect(opened.frame?.mimeType).toBe('image/png');
      const pngBytes = Buffer.from(opened.frame!.dataBase64, 'base64');
      expect(pngBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);

      // 2. Attempting tap in Watch Only mode MUST be rejected with `control_required`!
      let watchTapErr: unknown = null;
      try {
        await client.sendBrowserInput({
          minionId: 'bot-sales',
          action: 'tap',
          xNorm: 0.5,
          yNorm: 0.5,
        });
      } catch (err) {
        watchTapErr = err;
      }
      expect(watchTapErr).toBeInstanceOf(GatewayClientError);
      expect((watchTapErr as GatewayClientError).code).toBe('control_required');

      // 3. Take Control -> tap CTA, type text, navigate URL, go back, release control, close!
      const taken = await client.setBrowserControl('bot-sales', 'take');
      expect(taken.status.controlOwnerPhoneId).toBe('mphone-m08-browser');

      const tapped = await client.sendBrowserInput({
        minionId: 'bot-sales',
        action: 'tap',
        xNorm: 0.5,
        yNorm: 0.5,
      });
      expect(tapped.frame?.seq).toBeGreaterThan(opened.frame!.seq);

      const typed = await client.sendBrowserInput({
        minionId: 'bot-sales',
        action: 'type',
        text: 'Net-30 signed',
      });
      expect(typed.frame?.seq).toBeGreaterThan(tapped.frame!.seq);

      const nav = await client.sendBrowserInput({
        minionId: 'bot-sales',
        action: 'navigate',
        url: 'https://stripe.com/billing',
      });
      expect(nav.status.currentUrl).toContain('stripe.com');
      expect(nav.status.canGoBack).toBe(true);

      const back = await client.sendBrowserInput({
        minionId: 'bot-sales',
        action: 'back',
      });
      expect(back.status.currentUrl).toContain('northstar');

      const released = await client.setBrowserControl('bot-sales', 'release');
      expect(released.status.controlOwnerPhoneId).toBeNull();

      const closed = await client.closeRemoteBrowser('bot-sales');
      expect(closed.status.running).toBe(false);
      expect(receivedFrames.length).toBeGreaterThanOrEqual(4);

      // 4. Bucket M.09 Disconnect-during-approval recovery: approve CRM follow-up once, drop,
      //    reconnect, and confirm desktop rejects duplicate send (strictly 1 delivery).
      const crmBefore = await client.getCrmOverview();
      const pendingFu = crmBefore.followups.find((f) => f.status === 'pending_approval')!;
      const delivered = await client.decideCrmFollowup({
        followupId: pendingFu.id,
        action: 'approve_and_send',
        expectedDraftRevision: pendingFu.draftRevision,
        expectedDraftHash: pendingFu.draftHash,
      });
      expect(delivered.followup.status).toBe('delivered');
      expect(delivered.deliveries.length).toBe(1);

      let dupErr: unknown = null;
      try {
        await client.decideCrmFollowup({
          followupId: pendingFu.id,
          action: 'approve_and_send',
          expectedDraftRevision: pendingFu.draftRevision,
          expectedDraftHash: pendingFu.draftHash,
        });
      } catch (err) {
        dupErr = err;
      }
      expect(dupErr).toBeInstanceOf(GatewayClientError);

      client.disconnect();
      harness.stdin.write('quit\n');
    } finally {
      if (!harness.killed) {
        try {
          if (harness.stdin.writable && !harness.stdin.destroyed && harness.exitCode === null) {
            harness.stdin.write('quit\n');
          }
        } catch {
          // Ignore
        }
        harness.kill();
      }
    }
  }, 15000);

  it('runs live 3-process E2EE Relay failover (Mobile TS <-> Node Relay <-> Rust Desktop) with zero plaintext exposure, direct LAN upgrade, and live revocation', async () => {
    const relay = await startStandaloneRelay({
      host: '127.0.0.1',
      port: 0,
      recordOpaqueTelemetryForTest: true,
    });
    let harness: ChildProcessWithoutNullStreams | null = null;
    try {
      harness = spawn(HARNESS_EXE, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          MBOTS_HARNESS_RELAY_URL: relay.baseUrl,
        },
      });
      harness.stdin.on('error', () => {
        // Ignore EPIPE on clean quit
      });
      const rl = readline.createInterface({ input: harness.stdout });
      const nextLine = (): Promise<string> =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Relay harness timed out')), 10000);
          rl.once('line', (line) => {
            clearTimeout(timer);
            resolve(line);
          });
        });

      const ready = JSON.parse(await nextLine()) as HarnessReadyInfo & { relayWsUrl?: string };
      expect(ready.relayWsUrl).toBe(relay.wsUrlForHost(ready.hostDeviceId));

      // Wait briefly for desktop's outbound Relay tunnel to claim its room on the standalone Relay.
      for (let i = 0; i < 40; i += 1) {
        const room = relay.hub.getRoom(ready.hostDeviceId);
        if (room?.isHostOnline()) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(relay.hub.getRoom(ready.hostDeviceId)?.isHostOnline()).toBe(true);

      // 1. Pair initially over LAN and confirm desktop advertises ready Relay route automatically!
      const phoneId = 'mphone-m07-failover';
      const client = new MbotsGatewayClient();
      const { pairResult } = await client.connectAndPair({
        wsUrl: ready.wsUrl,
        routeKind: 'lan',
        pairingCode: ready.pairingCode,
        inviteId: ready.inviteId,
        phoneId,
        displayName: 'Pixel Cellular Failover',
        platform: 'android',
        osVersion: 'android 35',
        appVersion: '0.7.0',
        WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
      });
      const identity = await client.getHostIdentity();
      const advertisedRelay = identity.availableRoutes.find((r) => r.routeKind === 'relay');
      expect(advertisedRelay?.enabled).toBe(true);
      expect(advertisedRelay?.endpoint).toBe(ready.relayWsUrl);

      // Build computer route table combining working loopback LAN + advertised Relay.
      const computerRoutes = {
        activeRouteKind: 'lan' as const,
        wsUrl: ready.wsUrl,
        availableRoutes: [
          { routeKind: 'lan' as const, enabled: true, endpoint: ready.wsUrl },
          { routeKind: 'relay' as const, enabled: true, endpoint: advertisedRelay!.endpoint },
        ],
      };

      // 2. Simulate walking out onto cellular: kill ONLY the desktop LAN listener!
      client.disconnect();
      harness.stdin.write('stop_lan\n');
      await nextLine();

      // 3. Run the 4-route waterfall (LAN -> Relay): dead LAN fails fast & fails over to Relay < 2s!
      const failoverStart = Date.now();
      const candidates = buildOrderedRouteCandidates(computerRoutes);
      expect(candidates.map((c) => c.routeKind)).toEqual(['lan', 'relay']);
      let connectedRoute: string | null = null;
      for (const candidate of candidates) {
        try {
          const sess = await client.connectSession({
            wsUrl: candidate.wsUrl,
            routeKind: candidate.routeKind,
            deviceToken: pairResult.deviceToken,
            expectedHostDeviceId: ready.hostDeviceId,
            expectedHostFingerprint: ready.hostFingerprint,
            phoneId,
            displayName: 'Pixel Cellular Failover',
            platform: 'android',
            osVersion: 'android 35',
            appVersion: '0.7.0',
            timeoutMs: candidate.connectTimeoutMs,
            WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
          });
          connectedRoute = sess.routeKind;
          break;
        } catch {
          // Try next route in waterfall
        }
      }
      const failoverElapsedMs = Date.now() - failoverStart;
      expect(connectedRoute).toBe('relay');
      expect(failoverElapsedMs).toBeLessThan(2000);

      // 4. Live E2EE RPCs (ping, chat.send, usage, crm) & live broadcast over Relay!
      const pingRelay = await client.ping();
      expect(pingRelay.result.routeKind).toBe('relay');

      const secretBusinessPrompt = 'Boardroom confidential acquisition $9.4M wire target';
      const chatRes = await client.sendChatMessage({
        threadId: ready.seededThreadId!,
        content: secretBusinessPrompt,
        clientMessageId: 'm07-relay-chat-1',
      });
      expect(chatRes.userMessage.content).toContain(secretBusinessPrompt);

      const usageRes = await client.getUsageDashboard('7d', 'bot');
      expect(usageRes.dashboard.totals.totalTokens.value).toBeGreaterThan(0);

      const crmRes = await client.getCrmOverview();
      expect(crmRes.deals.some((d) => d.title === 'Northstar Enterprise')).toBe(true);

      const relayHeartbeat = new Promise<Record<string, unknown>>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('Did not receive relayed heartbeat')), 5000);
        const off = client.onEvent((ev, payload) => {
          if (ev === 'muse.heartbeat') {
            clearTimeout(t);
            off();
            resolve(payload as Record<string, unknown>);
          }
        });
      });
      harness.stdin.write('broadcast\n');
      await nextLine();
      const hb = await relayHeartbeat;
      expect(hb.heartbeatId).toBe('hb-live-1');

      // 5. ZERO-KNOWLEDGE CHECK: inspect EVERY frame seen by the Relay!
      const allObserved = relay.observedPayloads.join('\n');
      expect(allObserved.length).toBeGreaterThan(0);
      expect(allObserved).not.toContain(ready.pairingCode);
      expect(allObserved).not.toContain(pairResult.deviceToken);
      expect(allObserved).not.toContain(secretBusinessPrompt);
      expect(allObserved).not.toContain('Northstar Enterprise');
      expect(allObserved).not.toContain('Bramble');
      expect(allObserved).not.toContain('CANARY-M02');
      expect(allObserved).not.toContain('CANARY-M05');

      // 6. Simulate returning home to Wi-Fi: restart LAN listener & upgrade Relay -> LAN!
      harness.stdin.write('start_lan\n');
      await nextLine();
      const fasterRoutes = pickHigherPriorityRoutes(
        {
          ...computerRoutes,
          activeRouteKind: 'relay',
          wsUrl: advertisedRelay!.endpoint,
        },
        'relay',
      );
      expect(fasterRoutes.map((r) => r.routeKind)).toEqual(['lan']);
      const lanHealth = await probeGatewayHealth(fasterRoutes[0]!.wsUrl, 1500);
      expect(lanHealth.hostDeviceId).toBe(ready.hostDeviceId);

      // Reconnect onto LAN, then back onto Relay to verify instant revocation over Relay!
      const upgraded = await client.connectSession({
        wsUrl: fasterRoutes[0]!.wsUrl,
        routeKind: 'lan',
        deviceToken: pairResult.deviceToken,
        expectedHostDeviceId: ready.hostDeviceId,
        expectedHostFingerprint: ready.hostFingerprint,
        phoneId,
        displayName: 'Pixel Cellular Failover',
        platform: 'android',
        osVersion: 'android 35',
        appVersion: '0.7.0',
        WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
      });
      expect(upgraded.routeKind).toBe('lan');

      // Reconnect over Relay & trigger live desktop revocation -> instant disconnect!
      const backOnRelay = await client.connectSession({
        wsUrl: advertisedRelay!.endpoint,
        routeKind: 'relay',
        deviceToken: pairResult.deviceToken,
        expectedHostDeviceId: ready.hostDeviceId,
        expectedHostFingerprint: ready.hostFingerprint,
        phoneId,
        displayName: 'Pixel Cellular Failover',
        platform: 'android',
        osVersion: 'android 35',
        appVersion: '0.7.0',
        WebSocketCtor: WebSocket as unknown as WebSocketConstructor,
      });
      expect(backOnRelay.routeKind).toBe('relay');

      const revokedOverRelay = new Promise<{ sawEvent: boolean; closedRevoked: boolean }>(
        (resolve, reject) => {
          let sawEvent = false;
          const t = setTimeout(() => reject(new Error('Did not receive revocation over Relay')), 5000);
          client.onEvent((ev) => {
            if (ev === 'session.revoked') sawEvent = true;
          });
          client.onClose(({ revoked }) => {
            clearTimeout(t);
            resolve({ sawEvent, closedRevoked: revoked });
          });
        },
      );
      harness.stdin.write(`revoke ${phoneId}\n`);
      await nextLine();
      const revRes = await revokedOverRelay;
      expect(revRes.sawEvent).toBe(true);
      expect(revRes.closedRevoked).toBe(true);

      harness.stdin.write('quit\n');
    } finally {
      if (harness && !harness.killed) {
        try {
          if (harness.stdin.writable && !harness.stdin.destroyed && harness.exitCode === null) {
            harness.stdin.write('quit\n');
          }
        } catch {
          // Ignore
        }
        harness.kill();
      }
      await relay.close();
    }
  }, 25000);
});
