// Browser-only simulated replies. Desktop sends go directly to the native runtime.
import type {
  ActionApproval, BrowserRuntime, ChannelMessage, ChatMessage, ConnectedApp,
  DelegationRecord, FallbackState, Minion, SendChannelMessageAck, SendMessageAck, Thread,
} from './api';
import {
  browserGetSimulatedTurnFailure,
  browserPlanMinionTurn,
  browserRecordCleanFailure,
  browserRecordProviderSuccess,
  browserRecordSimulatedExternalActionDispatch,
  formatBlockedAfterActionReason,
  formatCleanFallbackReason,
  type BrowserRoutingPlan,
} from './browserRouting';
import { plainText, wordPreview } from './ownerText';

function resolveBrowserChannelResponders(text: string, members: Minion[]): Minion[] {
  let fence = '';
  const visible = text.split('\n').map((line) => {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line.trim()) fence = '';
      return '';
    }
    if (marker) fence = marker;
    return fence || /^(?: {4}|\t|\s*>)/.test(line) ? '' : line;
  }).join('\n').replace(/(`+)[\s\S]*?(?:\1|$)/g, ' ').toLowerCase();
  const sorted = [...members].sort((a, b) => b.name.length - a.name.length);
  const mentioned: Minion[] = [];
  for (const match of visible.matchAll(/(?:^|[^\p{L}\p{M}\p{N}_@+./\\-])@/gu)) {
    const after = visible.slice(match.index! + match[0].length);
    const matches = (name: string) => after.startsWith(name) &&
      !/^[\p{L}\p{M}\p{N}_]/u.test(after.slice(name.length));
    if (['team', 'everyone', 'all'].some(matches)) return members;
    const member = sorted.find((m) => matches(m.name.trim().toLowerCase()));
    if (member && !mentioned.includes(member)) mentioned.push(member);
  }
  if (mentioned.length > 0) return mentioned;
  const memberSet = new Set(members.map((m) => m.id));
  const counts = new Map<string, number>();
  for (const m of members) {
    if (m.managerId && memberSet.has(m.managerId)) {
      counts.set(m.managerId, (counts.get(m.managerId) ?? 0) + 1);
    }
  }
  const rank = (m: Minion) => [
    Number(counts.has(m.id)), Number(!m.managerId || !memberSet.has(m.managerId)),
    Number(m.roleId === 'ceo'), counts.get(m.id) ?? 0,
  ];
  const lead = [...members].sort((a, b) => {
    const right = rank(b);
    return rank(a).map((value, i) => right[i]! - value).find(Boolean) ?? 0;
  })[0];
  return lead ? [lead] : [];
}

function previewApproval(
  runtime: BrowserRuntime,
  ownerMinion: Minion,
  trimmed: string,
  messageId: string,
  threadId: string | null,
  channelId: string | null,
): ActionApproval | null {
  const { readBrowserDb, randomHexId } = runtime;
  const db = readBrowserDb();
  const { id: minionId, name: minionName } = ownerMinion;
  const roleName = db.roles.find((r) => r.id === ownerMinion.roleId)?.name ?? 'Team member';
  // Browser preview: if this minion has an enabled `ask_to_act` app and the prompt asks for an external action,
  // pause for a real interactive Approval Card before completing the turn!
  const actAppIds = new Set(
    db.minionAppPermissions
      .filter((p) => p.minionId === minionId && p.accessMode === 'ask_to_act')
      .map((p) => p.appId),
  );
  const actApps = db.connectedApps.filter((a) => a.status === 'connected' && actAppIds.has(a.id));
  const wantsEmail = /\b(email|send|outreach|proposal|quote|follow[- ]?up)\b/i.test(trimmed);
  const wantsMoney = /\b(invoice|refund|charge|pay|payout|bill|stripe|quickbooks)\b/i.test(trimmed);
  const wantsPost = /\b(slack|post|announce|notify|message)\b/i.test(trimmed);
  const pickActionApp = (): ConnectedApp | null => {
    if (actApps.length === 0) return null;
    if (wantsMoney) return actApps.find((a) => a.category === 'payments' || a.category === 'accounting') ?? null;
    if (wantsPost && !/\bemail\b/i.test(trimmed)) return actApps.find((a) => a.category === 'messaging') ?? null;
    if (wantsEmail) return actApps.find((a) => a.category === 'email') ?? null;
    return null;
  };
  const gatedApp = pickActionApp();

  if (!gatedApp) {
    const browserCfg = db.minionBrowserSettings?.[minionId];
    const wantsBrowserAction =
      /\b(browser|portal|website|web|supplier|order|checkout|workflow|show me|submit)\b/i.test(trimmed);
    if (browserCfg?.accessMode === 'interactive' && wantsBrowserAction) {
      const targetUrl =
        browserCfg.startUrl || 'https://portal.northstar-supply.example/orders';
      const isMoneyClick = /\b(pay|checkout|order|purchase|invoice|buy)\b/i.test(trimmed);
      return {
        id: randomHexId(),
        threadId,
        channelId,
        messageId,
        minionId,
        minionName,
        minionRoleName: roleName,
        minionCharacterId: ownerMinion.characterId,
        minionPaletteId: ownerMinion.paletteId,
        appId: null,
        appName: 'Minion Browser',
        appIconKey: 'globe',
        toolName: 'browser_click',
        actionTitle: isMoneyClick
          ? 'Click "Submit Purchase Order ($1,240)"'
          : 'Click "Confirm Portal Update"',
        riskLevel: isMoneyClick ? 'money' : 'write',
        summaryFields: [
          { label: 'Website', value: targetUrl.split(/[?#]/)[0] ?? '' },
          { label: 'Page', value: 'Northstar Supplier Portal — Weekly Restock' },
          {
            label: 'Button',
            value: isMoneyClick ? 'Submit Purchase Order ($1,240)' : 'Confirm Portal Update',
          },
        ],
        argumentsJson: '{}',
        status: 'pending',
        decisionNote: null,
        resultSummary: null,
        createdAt: Date.now(),
        decidedAt: null,
        completedAt: null,
      };
    }
    return null;
  }
  const isMoney = gatedApp.category === 'payments' || gatedApp.category === 'accounting' || wantsMoney;
  const isSend = !isMoney && (gatedApp.category === 'email' || gatedApp.category === 'messaging' || wantsEmail || wantsPost);
  const riskLevel: 'send' | 'money' | 'write' = isMoney ? 'money' : isSend ? 'send' : 'write';
  const actionTitle = isMoney
    ? /\brefund\b/i.test(trimmed)
      ? 'Create Refund'
      : 'Create Invoice'
    : gatedApp.category === 'messaging'
      ? 'Post Message'
      : gatedApp.category === 'email'
        ? 'Send Email'
        : `Update ${gatedApp.name}`;
  const toolName = isMoney
    ? `${gatedApp.slug}_create_invoice`
    : gatedApp.category === 'messaging'
      ? `${gatedApp.slug}_post_message`
      : `${gatedApp.slug}_send_email`;
  const summaryFields = isMoney
    ? [
        { label: 'Customer', value: 'Acme Co (billing@acme.co)' },
        { label: 'Amount', value: '$450.00 USD' },
        { label: 'Description', value: 'Q3 onboarding & pilot retainer' },
      ]
    : gatedApp.category === 'messaging'
      ? [
          { label: 'Channel', value: '#launch-updates' },
          { label: 'Message', value: 'Pilot invitations go out Monday at 9 AM with 10 early customers.' },
        ]
      : [
          { label: 'To', value: 'sarah@acme.co' },
          { label: 'Subject', value: 'Q3 Launch Proposal & Pilot Timeline' },
          { label: 'Message', value: 'Hi Sarah, attached is our Q3 pilot plan and pricing breakdown. Happy to walk through it Thursday.' },
        ];

  const approvalId = randomHexId();
  return {
    id: approvalId,
    threadId,
    channelId,
    messageId,
    minionId,
    minionName,
    minionRoleName: roleName,
    minionCharacterId: ownerMinion.characterId,
    minionPaletteId: ownerMinion.paletteId,
    appId: gatedApp.id,
    appName: gatedApp.name,
    appIconKey: gatedApp.iconKey,
    toolName,
    actionTitle,
    riskLevel,
    summaryFields,
    argumentsJson: JSON.stringify(
      Object.fromEntries(summaryFields.map((f) => [f.label.toLowerCase(), f.value])),
    ),
    status: 'pending',
    decisionNote: null,
    resultSummary: null,
    createdAt: Date.now(),
    decidedAt: null,
    completedAt: null,
  };

}

export async function browserSendMessage(
  runtime: BrowserRuntime,
  threadId: string,
  content: string,
  detectedDefault: string | null = null,
): Promise<SendMessageAck> {
  const {
    browserActiveTimers, readBrowserDb, writeBrowserDb, randomHexId,
    makePreviewSnippet, emitBrowserDelegationEvent, emitBrowserChatEvent,
    emitBrowserApprovalEvent, browserPendingApprovalResolvers,
  } = runtime;
  const trimmed = content.trim();
  if (!trimmed) throw new Error('Please write a message first.');

  if (browserActiveTimers.has(threadId)) throw new Error('A reply is already in progress.');
  const initialDb = readBrowserDb();
  let ownerMinion: Minion | undefined;
  let ownerThread: Thread | undefined;
  for (const [minionId, threads] of Object.entries(initialDb.threadsByMinionId)) {
    const t = threads.find((x) => x.id === threadId);
    if (t) {
      ownerThread = t;
      ownerMinion = initialDb.minions.find((m) => m.id === minionId);
      break;
    }
  }
  if (!ownerMinion || !ownerThread) throw new Error('Thread was not found.');

  const hasConnectedApps = initialDb.minionAppPermissions.some(
    (p) => p.minionId === ownerMinion.id,
  );
  const plan = await browserPlanMinionTurn(runtime, ownerMinion, {
    turnKind: 'chat',
    prompt: trimmed,
    hasConnectedApps,
    detectedDefault,
  });
  const primaryCandidate = plan.primary;
  const simFail = browserGetSimulatedTurnFailure(primaryCandidate.resolved.accountId);
  const isBlockedAfterAction = simFail?.mode === 'after_external_action';
  const isCleanFailover =
    simFail?.mode === 'clean_before_action' && plan.fallback !== null;
  const isCleanFailureWithoutFallback =
    simFail?.mode === 'clean_before_action' && plan.fallback === null;

  const activeCandidate = isCleanFailover && plan.fallback ? plan.fallback : primaryCandidate;
  const resolvedAccount = activeCandidate.resolved;
  const activeSelectionMode = plan.mode;
  const activeSelectionReason =
    activeCandidate.selectionReason ?? primaryCandidate.selectionReason;
  const activeFallbackState: FallbackState | null = isBlockedAfterAction
    ? 'blocked_after_action'
    : isCleanFailover && plan.fallback
      ? plan.fallback.fallbackTag
      : null;
  const activeFallbackReason: string | null = isBlockedAfterAction
    ? formatBlockedAfterActionReason(simFail.actionLabel)
    : isCleanFailover && plan.fallback
      ? formatCleanFallbackReason(primaryCandidate.resolved, plan.fallback)
      : null;

  const db = readBrowserDb();
  const readyProvider = {
    id: resolvedAccount.providerId,
    name: resolvedAccount.accountName,
  };
  const nextSessionId =
    ownerThread.cliAccountId === resolvedAccount.accountId &&
    ownerThread.cliProvider === resolvedAccount.providerId &&
    ownerThread.cliSessionId
      ? ownerThread.cliSessionId
      : `sess-${resolvedAccount.accountId}-${randomHexId().slice(0, 8)}`;

  const now = Date.now();
  const userMessage: ChatMessage = {
    id: randomHexId(),
    threadId,
    role: 'user',
    content: trimmed,
    thinking: null,
    toolEvents: [],
    status: 'completed',
    providerId: null,
    modelId: null,
    errorText: null,
    createdAt: now,
    completedAt: now,
  };
  const assistantMessage: ChatMessage = {
    id: randomHexId(),
    threadId,
    role: 'assistant',
    content: '',
    thinking: null,
    toolEvents: [],
    status: 'streaming',
    providerId: readyProvider.id,
    modelId: resolvedAccount.modelId,
    errorText: null,
    selectionMode: activeSelectionMode,
    selectionReason: activeSelectionReason,
    fallbackState: activeFallbackState,
    fallbackReason: activeFallbackReason,
    createdAt: now + 1,
    completedAt: null,
  };

  const existingMsgs = db.messagesByThreadId[threadId] ?? [];
  const nextMinions = db.minions.map((m) =>
    m.id === ownerMinion.id
      ? {
          ...m,
          lastMessagePreview: makePreviewSnippet(trimmed),
          lastMessageAt: now,
          updatedAt: now,
        }
      : m,
  );
  const ownerThreads = (db.threadsByMinionId[ownerMinion.id] ?? []).map((t) =>
    t.id === threadId
      ? {
          ...t,
          cliProvider: resolvedAccount.providerId,
          cliAccountId: resolvedAccount.accountId,
          cliSessionId: nextSessionId,
          updatedAt: now,
        }
      : t,
  );
  writeBrowserDb({
    ...db,
    minions: nextMinions,
    threadsByMinionId: {
      ...db.threadsByMinionId,
      [ownerMinion.id]: ownerThreads,
    },
    messagesByThreadId: {
      ...db.messagesByThreadId,
      [threadId]: [...existingMsgs, userMessage, assistantMessage],
    },
  });

  // Simulate crisp streaming response in browser preview / test mode.
  const role = db.roles.find((r) => r.id === ownerMinion.roleId);
  const roleName = role?.name ?? 'Team member';
  const directReports = db.minions.filter((m) => m.managerId === ownerMinion.id).slice(0, 2);
  const hasDelegations = directReports.length > 0;

  const timers: ReturnType<typeof setTimeout>[] = [];
  const minionId = ownerMinion.id;
  const minionName = ownerMinion.name;
  const threadTitle = ownerThread.title;

  if (isBlockedAfterAction || isCleanFailureWithoutFallback) {
    timers.push(
      setTimeout(() => {
        browserActiveTimers.delete(threadId);
        if (isBlockedAfterAction) {
          browserRecordSimulatedExternalActionDispatch();
        } else {
          browserRecordCleanFailure(
            primaryCandidate.resolved.accountId,
            primaryCandidate.resolved.modelId,
          );
        }
        const latestDb = readBrowserDb();
        const finishedAt = Date.now();
        const errMsg =
          activeFallbackReason ??
          `Primary ${primaryCandidate.resolved.accountName} was unavailable and no fallback account is configured.`;
        const finalMsg: ChatMessage = {
          ...assistantMessage,
          content: isBlockedAfterAction
            ? `Started **${simFail?.actionLabel ?? 'external action'}** before the provider connection dropped.`
            : '',
          status: 'error',
          errorText: errMsg,
          selectionMode: activeSelectionMode,
          selectionReason: primaryCandidate.selectionReason,
          fallbackState: isBlockedAfterAction ? 'blocked_after_action' : null,
          fallbackReason: isBlockedAfterAction ? activeFallbackReason : null,
          completedAt: finishedAt,
        };
        const msgs = (latestDb.messagesByThreadId[threadId] ?? []).map((m) =>
          m.id === assistantMessage.id ? finalMsg : m,
        );
        writeBrowserDb({
          ...latestDb,
          messagesByThreadId: { ...latestDb.messagesByThreadId, [threadId]: msgs },
        });
        emitBrowserChatEvent({
          kind: 'error',
          threadId,
          minionId,
          messageId: assistantMessage.id,
          delta: null,
          toolEvent: null,
          message: finalMsg,
          error: errMsg,
        });
        void import('./browserUsage').then(({ recordBrowserUsageAttempt }) => {
          recordBrowserUsageAttempt(runtime, {
            providerId: primaryCandidate.resolved.providerId,
            accountId: primaryCandidate.resolved.accountId,
            accountName: primaryCandidate.resolved.accountName,
            modelId: primaryCandidate.resolved.modelId,
            attemptKind: 'chat',
            attemptNumber: 1,
            status: 'error',
            minionId,
            minionName,
            threadId,
            externalSessionId: nextSessionId,
            uncachedInputTokens: null,
            cacheReadTokens: null,
            outputTokens: null,
            startedAt: now,
            completedAt: finishedAt,
            selectionMode: activeSelectionMode,
            selectionReason: primaryCandidate.selectionReason,
            fallbackState: isBlockedAfterAction ? 'blocked_after_action' : null,
          });
        });
      }, 40),
    );
    browserActiveTimers.set(threadId, timers);
    return {
      userMessage,
      assistantMessage,
      providerId: readyProvider.id,
      modelId: resolvedAccount.modelId,
    };
  }

  const card = hasDelegations ? null :
    previewApproval(runtime, ownerMinion, trimmed, assistantMessage.id, threadId, null);
  if (card) {
    const { id: approvalId, actionTitle, appName } = card;
    const finishAfterDecision = (approved: boolean, note?: string | null) => {
      browserActiveTimers.delete(threadId);
      const latestDb = readBrowserDb();
      const finishedAt = Date.now();
      const finalText = approved
        ? `Done — **${actionTitle}** finished in **${appName}** after your approval.`
        : `Understood — I did **not** run **${actionTitle}** in **${appName}**.${note ? ` I noted your feedback: *“${note}”*.` : ''} Let me know how you’d like to adjust the details first.`;
      const finalMsg: ChatMessage = {
        ...assistantMessage,
        content: finalText,
        thinking: `Prepared ${actionTitle} in ${appName} and waited for owner approval.`,
        status: 'completed',
        completedAt: finishedAt,
      };
      const msgs = (latestDb.messagesByThreadId[threadId] ?? []).map((m) =>
        m.id === assistantMessage.id ? finalMsg : m,
      );
      const updatedMinions = latestDb.minions.map((m) =>
        m.id === minionId
          ? {
              ...m,
              lastMessagePreview: makePreviewSnippet(finalText),
              lastMessageAt: finishedAt,
              updatedAt: finishedAt,
            }
          : m,
      );
      writeBrowserDb({
        ...latestDb,
        minions: updatedMinions,
        messagesByThreadId: { ...latestDb.messagesByThreadId, [threadId]: msgs },
      });
      emitBrowserChatEvent({
        kind: 'done',
        threadId,
        minionId,
        messageId: assistantMessage.id,
        delta: null,
        toolEvent: null,
        message: finalMsg,
        error: null,
      });
    };

    timers.push(
      setTimeout(() => {
        const cur = readBrowserDb();
        browserPendingApprovalResolvers.set(approvalId, finishAfterDecision);
        writeBrowserDb({
          ...cur,
          actionApprovals: [...cur.actionApprovals, card],
        });
        emitBrowserChatEvent({
          kind: 'delta',
          threadId,
          minionId,
          messageId: assistantMessage.id,
          delta: `Please review the details below before I continue in **${appName}**.`,
          toolEvent: null,
          message: null,
          error: null,
        });
        emitBrowserApprovalEvent({ kind: 'requested', approval: card });
      }, 45),
    );
    browserActiveTimers.set(threadId, timers);
    return {
      userMessage,
      assistantMessage,
      providerId: readyProvider.id,
      modelId: resolvedAccount.modelId,
    };
  }

  let knowledgeCitations: import('./api').KnowledgeCitation[] = [];
  let knowledgeChunks: string[] | null = null;
  if (
    typeof window !== 'undefined' &&
    window.localStorage.getItem('mbots-v2-library-preview-v1')
  ) {
    const { browserEvaluateKnowledgeForPrompt } = await import('./browserLibrary');
    const evalRes = browserEvaluateKnowledgeForPrompt(
      runtime,
      ownerMinion.id,
      trimmed,
      readyProvider.id,
      threadId,
      assistantMessage.id,
    );
    if (evalRes.citations.length > 0) {
      knowledgeCitations = evalRes.citations;
      const summaryLines = evalRes.permittedSnippets.map(
        (s) =>
          `Based on **${s.title}** (**${s.versionLabel}**):\n\n\`\`\`\n${s.content.slice(0, 320)}\n\`\`\`\n`,
      );
      knowledgeChunks = [
        `I checked your shared Company Knowledge in Library:\n\n`,
        ...summaryLines,
        `\nSource cited: ${evalRes.permittedSnippets.map((s) => `${s.title} (${s.versionLabel})`).join(', ')}.`,
      ];
    } else if (evalRes.deniedTitles.length > 0) {
      knowledgeChunks = [
        `Access denied: I do not have permission to read restricted Library documents for this request.\n\n`,
        `Ask the owner to grant **${ownerMinion.name}** or the **${roleName}** role access in Library if you want me to use that file.`,
      ];
    }
  }

  let streamOffsetMs = 60;
  const launch = /\blaunch\b/i.test(trimmed);
  const taskFor = (rep: Minion) => launch
    ? rep.roleId === 'sales' ? 'Plan the first round of customer outreach.' : 'Identify the priorities for launch week.'
    : wordPreview(trimmed, 100);
  const replyChunks = knowledgeChunks
    ? knowledgeChunks
    : hasDelegations
    ? [
        launch ? 'I recommend a **small pilot before the full launch**. That gives us time to fix issues before inviting everyone.\n\n'
          : `I reviewed **${wordPreview(trimmed, 100)}** with the team.\n\n`,
        '| Action | Owner | Next step |\n| --- | --- | --- |\n',
        ...directReports.map((rep) => `| ${taskFor(rep).replace(/\|/g, ' ')} | ${rep.name} | Ready for your review |\n`),
      ]
    : [
        `Here is my ${roleName} take on **"${wordPreview(trimmed, 120)}"**:\n\n`,
        `1. **Immediate priority:** Clarify the concrete goal and timeline for this week.\n`,
        `2. **Key trade-off:** Focus on the highest-leverage action first before expanding scope.\n\n`,
        `| Action | Owner | Next step |\n| --- | --- | --- |\n| Draft plan | ${ownerMinion.name} | Ready for your review |\n| Final approval | Owner | Confirm before sending externally |`,
      ];

  if (hasDelegations) {
    const delegationRecords: DelegationRecord[] = directReports.map((rep) => {
      const repRole = db.roles.find((r) => r.id === rep.roleId);
      const repRoleName = repRole?.name ?? 'Teammate';
      return {
        id: randomHexId(),
        parentThreadId: threadId,
        parentMessageId: assistantMessage.id,
        fromMinionId: ownerMinion.id,
        toMinionId: rep.id,
        toMinionName: rep.name,
        toRoleName: repRoleName,
        toCharacterId: rep.characterId,
        toPaletteId: rep.paletteId,
        task: taskFor(rep),
        result: '',
        thinking: null,
        status: 'queued',
        providerId: readyProvider.id,
        modelId: rep.modelId,
        errorText: null,
        depth: 1,
        createdAt: Date.now(),
        completedAt: null,
      };
    });

    const curDb = readBrowserDb();
    writeBrowserDb({
      ...curDb,
      delegationsByThreadId: {
        ...curDb.delegationsByThreadId,
        [threadId]: [...(curDb.delegationsByThreadId[threadId] ?? []), ...delegationRecords],
      },
    });

    delegationRecords.forEach((rec, idx) => {
      timers.push(
        setTimeout(() => {
          const running: DelegationRecord = { ...rec, status: 'running' };
          const d = readBrowserDb();
          writeBrowserDb({
            ...d,
            delegationsByThreadId: {
              ...d.delegationsByThreadId,
              [threadId]: (d.delegationsByThreadId[threadId] ?? []).map((x) =>
                x.id === rec.id ? running : x,
              ),
            },
          });
          emitBrowserDelegationEvent({
            kind: 'upsert',
            threadId,
            parentMessageId: assistantMessage.id,
            delegation: running,
          });
        }, 20 + idx * 15),
      );
      timers.push(
        setTimeout(() => {
          const completed: DelegationRecord = {
            ...rec,
            status: 'completed',
            result: launch
              ? directReports[idx]?.roleId === 'sales'
                ? 'Sales check complete. Invite ten existing customers first, then follow up two days after the demo.'
                : 'Launch check complete. Test sign-up and onboarding with the pilot group before opening access to everyone.'
              : `${rec.toRoleName} check complete. I’ve prepared a checklist for ${minionName} to review.`,
            completedAt: Date.now(),
          };
          const d = readBrowserDb();
          writeBrowserDb({
            ...d,
            delegationsByThreadId: {
              ...d.delegationsByThreadId,
              [threadId]: (d.delegationsByThreadId[threadId] ?? []).map((x) =>
                x.id === rec.id ? completed : x,
              ),
            },
          });
          emitBrowserDelegationEvent({
            kind: 'upsert',
            threadId,
            parentMessageId: assistantMessage.id,
            delegation: completed,
          });
          void import('./browserUsage').then(({ recordBrowserUsageAttempt }) => {
            recordBrowserUsageAttempt(runtime, {
              providerId: readyProvider.id,
              accountId: resolvedAccount.accountId,
              accountName: resolvedAccount.accountName,
              modelId: rec.modelId ?? resolvedAccount.modelId,
              attemptKind: 'delegation',
              attemptNumber: 1,
              status: 'completed',
              minionId: rec.toMinionId,
              minionName: rec.toMinionName,
              threadId,
              externalSessionId: `${readyProvider.id}-del-${rec.id}`,
              uncachedInputTokens: 310,
              cacheReadTokens: 1120,
              outputTokens: 140,
              startedAt: rec.createdAt,
              completedAt: completed.completedAt,
            });
          });
        }, 80 + idx * 25),
      );
    });
    streamOffsetMs = 135;
  }

  timers.push(
    setTimeout(() => {
      emitBrowserChatEvent({
        kind: 'thinking',
        threadId,
        minionId,
        messageId: assistantMessage.id,
        delta: hasDelegations
          ? `Coordinating direct reports (${directReports.map((r) => r.name).join(', ')}) and combining their recommendations.`
          : `Reviewing ${roleName} priorities and recent notes to give a concise recommendation.`,
        toolEvent: null,
        message: null,
        error: null,
      });
    }, 30),
  );

  let accumulated = '';
  replyChunks.forEach((chunk, index) => {
    timers.push(
      setTimeout(() => {
        const visible = plainText(chunk);
        accumulated += visible;
        emitBrowserChatEvent({
          kind: 'delta',
          threadId,
          minionId,
          messageId: assistantMessage.id,
          delta: visible,
          toolEvent: null,
          message: null,
          error: null,
        });
      }, streamOffsetMs + index * 30),
    );
  });

  timers.push(
    setTimeout(() => {
      browserActiveTimers.delete(threadId);
      const latestDb = readBrowserDb();
      const finishedAt = Date.now();
      const finalMsg: ChatMessage = {
        ...assistantMessage,
        content: accumulated,
        thinking: hasDelegations
          ? `Coordinating direct reports (${directReports.map((r) => r.name).join(', ')}) and combining their recommendations.`
          : `Reviewing ${roleName} priorities and recent notes to give a concise recommendation.`,
        status: 'completed',
        knowledgeCitations: knowledgeCitations.length > 0 ? knowledgeCitations : undefined,
        completedAt: finishedAt,
      };
      const msgs = (latestDb.messagesByThreadId[threadId] ?? []).map((m) =>
        m.id === assistantMessage.id ? finalMsg : m,
      );
      const updatedMinions = latestDb.minions.map((m) =>
        m.id === minionId
          ? {
              ...m,
              lastMessagePreview: makePreviewSnippet(accumulated),
              lastMessageAt: finishedAt,
              updatedAt: finishedAt,
            }
          : m,
      );
      const prevLog = latestDb.runLogByMinionId[minionId] ?? `# Activity Log — ${minionName}\n\n`;
      const nextLog = `${prevLog}## ${new Date(finishedAt).toLocaleString()} — ${threadTitle} (${readyProvider.name} · completed)\n- **Request:** ${trimmed}\n- **Result:** ${makePreviewSnippet(accumulated)}\n\n`;
      writeBrowserDb({
        ...latestDb,
        minions: updatedMinions,
        messagesByThreadId: { ...latestDb.messagesByThreadId, [threadId]: msgs },
        runLogByMinionId: { ...latestDb.runLogByMinionId, [minionId]: nextLog },
      });
      emitBrowserChatEvent({
        kind: 'done',
        threadId,
        minionId,
        messageId: assistantMessage.id,
        delta: null,
        toolEvent: null,
        message: finalMsg,
        error: null,
      });
      if (isCleanFailover) {
        browserRecordCleanFailure(
          primaryCandidate.resolved.accountId,
          primaryCandidate.resolved.modelId,
        );
      }
      browserRecordProviderSuccess(resolvedAccount.accountId, resolvedAccount.modelId);
      void import('./browserUsage').then(({ recordBrowserUsageAttempt }) => {
        if (isCleanFailover) {
          const midAt = Math.min(now + Math.max(1, Math.floor((finishedAt - now) / 2)), finishedAt);
          recordBrowserUsageAttempt(runtime, {
            providerId: primaryCandidate.resolved.providerId,
            accountId: primaryCandidate.resolved.accountId,
            accountName: primaryCandidate.resolved.accountName,
            modelId: primaryCandidate.resolved.modelId,
            attemptKind: 'chat',
            attemptNumber: 1,
            status: 'error',
            minionId,
            minionName,
            threadId,
            externalSessionId: nextSessionId,
            uncachedInputTokens: null,
            cacheReadTokens: null,
            outputTokens: null,
            startedAt: now,
            completedAt: midAt,
            selectionMode: activeSelectionMode,
            selectionReason: primaryCandidate.selectionReason,
            fallbackState: null,
          });
          recordBrowserUsageAttempt(runtime, {
            providerId: readyProvider.id,
            accountId: resolvedAccount.accountId,
            accountName: resolvedAccount.accountName,
            modelId: resolvedAccount.modelId,
            attemptKind: 'chat_failover',
            attemptNumber: 2,
            status: 'completed',
            minionId,
            minionName,
            threadId,
            externalSessionId: nextSessionId,
            startedAt: midAt,
            completedAt: finishedAt,
            selectionMode: activeSelectionMode,
            selectionReason: activeSelectionReason,
            fallbackState: activeFallbackState,
          });
        } else if (hasDelegations) {
          const midAt = Math.min(now + Math.max(1, Math.floor((finishedAt - now) / 2)), finishedAt);
          recordBrowserUsageAttempt(runtime, {
            providerId: readyProvider.id,
            accountId: resolvedAccount.accountId,
            accountName: resolvedAccount.accountName,
            modelId: resolvedAccount.modelId,
            attemptKind: 'chat',
            attemptNumber: 1,
            status: 'completed',
            minionId,
            minionName,
            threadId,
            externalSessionId: nextSessionId,
            uncachedInputTokens: 290,
            cacheReadTokens: 1200,
            outputTokens: 115,
            startedAt: now,
            completedAt: midAt,
            selectionMode: activeSelectionMode,
            selectionReason: activeSelectionReason,
            fallbackState: activeFallbackState,
          });
          recordBrowserUsageAttempt(runtime, {
            providerId: readyProvider.id,
            accountId: resolvedAccount.accountId,
            accountName: resolvedAccount.accountName,
            modelId: resolvedAccount.modelId,
            attemptKind: 'delegation_synthesis',
            attemptNumber: 1,
            status: 'completed',
            minionId,
            minionName,
            threadId,
            externalSessionId: nextSessionId,
            uncachedInputTokens: 480,
            cacheReadTokens: 1850,
            outputTokens: 230,
            startedAt: midAt,
            completedAt: finishedAt,
            selectionMode: activeSelectionMode,
            selectionReason: activeSelectionReason,
            fallbackState: activeFallbackState,
          });
        } else {
          recordBrowserUsageAttempt(runtime, {
            providerId: readyProvider.id,
            accountId: resolvedAccount.accountId,
            accountName: resolvedAccount.accountName,
            modelId: resolvedAccount.modelId,
            attemptKind: 'chat',
            attemptNumber: 1,
            status: 'completed',
            minionId,
            minionName,
            threadId,
            externalSessionId: nextSessionId,
            startedAt: now,
            completedAt: finishedAt,
            selectionMode: activeSelectionMode,
            selectionReason: activeSelectionReason,
            fallbackState: activeFallbackState,
          });
        }
      });
    }, streamOffsetMs + replyChunks.length * 30 + 35),
  );

  browserActiveTimers.set(threadId, timers);

  return {
    userMessage,
    assistantMessage,
    providerId: readyProvider.id,
    modelId: resolvedAccount.modelId,
  };
}

export async function browserSendChannelMessage(
  runtime: BrowserRuntime,
  channelId: string,
  content: string,
  detectedDefault: string | null = null,
): Promise<SendChannelMessageAck> {
  const {
    browserActiveTimers, readBrowserDb, writeBrowserDb, randomHexId,
    makePreviewSnippet, emitBrowserChannelEvent,
  } = runtime;
  const trimmed = content.trim();
  if (!trimmed) throw new Error('Please write a message first.');
  if (browserActiveTimers.has(`channel:${channelId}`)) throw new Error('A reply is already in progress.');
  const initialDb = readBrowserDb();
  const channel = initialDb.channels.find((c) => c.id === channelId);
  if (!channel) throw new Error('Channel was not found.');
  const members = channel.memberIds
    .map((id) => initialDb.minions.find((m) => m.id === id))
    .filter((m): m is Minion => Boolean(m));
  if (members.length === 0) throw new Error('Add at least one teammate to this channel first.');

  const initial = resolveBrowserChannelResponders(trimmed, members);
  const planByMinionId = new Map<string, BrowserRoutingPlan>();
  for (const responder of initial) {
    planByMinionId.set(
      responder.id,
      await browserPlanMinionTurn(runtime, responder, {
        turnKind: 'channel',
        prompt: trimmed,
        detectedDefault,
      }),
    );
  }
  const fallbackMemberPlan =
    planByMinionId.get(initial[0]?.id ?? '') ??
    (await browserPlanMinionTurn(runtime, members[0]!, {
      turnKind: 'channel',
      prompt: trimmed,
      detectedDefault,
    }));
  const primaryResolved = fallbackMemberPlan.primary.resolved;
  const db = readBrowserDb();

  const now = Date.now();
  const userMessage: ChannelMessage = {
    id: randomHexId(),
    channelId,
    senderType: 'user',
    senderMinionId: null,
    senderName: 'You',
    senderRoleName: null,
    senderCharacterId: null,
    senderPaletteId: null,
    handoffFromMinionId: null,
    handoffFromName: null,
    content: trimmed,
    thinking: null,
    toolEvents: [],
    status: 'completed',
    providerId: null,
    modelId: null,
    errorText: null,
    createdAt: now,
    completedAt: now,
  };

  writeBrowserDb({
    ...db,
    channels: db.channels.map((c) =>
      c.id === channelId
        ? { ...c, lastMessagePreview: makePreviewSnippet(trimmed), lastMessageAt: now, updatedAt: now }
        : c,
    ),
    messagesByChannelId: {
      ...db.messagesByChannelId,
      [channelId]: [...(db.messagesByChannelId[channelId] ?? []), userMessage],
    },
  });

  const timerKey = `channel:${channelId}`;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const turnId = userMessage.id;
  const activated = new Set(initial.map((m) => m.id));
  const handoffTarget = members.find((m) => !activated.has(m.id)) ?? null;

  let waiting = 0;
  let waveEnded = false;
  const finishWave = () => {
    if (!waveEnded || waiting) return;
    browserActiveTimers.delete(timerKey);
    emitBrowserChannelEvent({
      turnId, kind: 'wave_done', channelId, messageId: null, minionId: null,
      delta: null, toolEvent: null, message: null, error: null,
    });
  };

  const scheduleMinionReply = (
    minion: Minion,
    startDelay: number,
    replyText: string,
    handoffFrom: { id: string; name: string } | null,
  ) => {
    const roleName = db.roles.find((r) => r.id === minion.roleId)?.name ?? 'Teammate';
    const msgId = randomHexId();
    const mPlan = planByMinionId.get(minion.id) ?? fallbackMemberPlan;
    const mAcct = mPlan.primary.resolved;
    timers.push(
      setTimeout(() => {
        const started: ChannelMessage = {
          id: msgId,
          channelId,
          senderType: 'minion',
          senderMinionId: minion.id,
          senderName: minion.name,
          senderRoleName: roleName,
          senderCharacterId: minion.characterId,
          senderPaletteId: minion.paletteId,
          handoffFromMinionId: handoffFrom?.id ?? null,
          handoffFromName: handoffFrom?.name ?? null,
          content: '',
          thinking: null,
          toolEvents: [],
          status: 'streaming',
          providerId: mAcct.providerId ?? primaryResolved.providerId,
          modelId: mAcct.modelId ?? minion.modelId,
          errorText: null,
          selectionMode: mPlan.mode,
          selectionReason: mPlan.primary.selectionReason,
          fallbackState: null,
          fallbackReason: null,
          createdAt: Date.now(),
          completedAt: null,
        };
        const latest = readBrowserDb();
        writeBrowserDb({
          ...latest,
          messagesByChannelId: {
            ...latest.messagesByChannelId,
            [channelId]: [...(latest.messagesByChannelId[channelId] ?? []), started],
          },
        });
        emitBrowserChannelEvent({
          turnId,
          kind: 'start',
          channelId,
          messageId: msgId,
          minionId: minion.id,
          delta: null,
          toolEvent: null,
          message: started,
          error: null,
        });
      }, startDelay),
    );

    timers.push(
      setTimeout(() => {
        emitBrowserChannelEvent({
          turnId,
          kind: 'delta',
          channelId,
          messageId: msgId,
          minionId: minion.id,
          delta: replyText,
          toolEvent: null,
          message: null,
          error: null,
        });
      }, startDelay + 35),
    );

    const finish = (replyText: string) => {
      const latest = readBrowserDb();
      const finishedAt = Date.now();
      const existing = (latest.messagesByChannelId[channelId] ?? []).find((m) => m.id === msgId);
      if (!existing) return;
      const doneMsg: ChannelMessage = {
        ...existing,
        content: replyText,
        status: 'completed',
        completedAt: finishedAt,
      };
      const preview = makePreviewSnippet(`${minion.name}: ${replyText}`);
      writeBrowserDb({
        ...latest,
        channels: latest.channels.map((c) =>
          c.id === channelId
            ? { ...c, lastMessagePreview: preview, lastMessageAt: finishedAt, updatedAt: finishedAt }
            : c,
        ),
        messagesByChannelId: {
          ...latest.messagesByChannelId,
          [channelId]: (latest.messagesByChannelId[channelId] ?? []).map((m) =>
            m.id === msgId ? doneMsg : m,
          ),
        },
      });
      emitBrowserChannelEvent({
        turnId,
        kind: 'done',
        channelId,
        messageId: msgId,
        minionId: minion.id,
        delta: null,
        toolEvent: null,
        message: doneMsg,
        error: null,
      });
      const acct = planByMinionId.get(minion.id)?.primary.resolved ?? primaryResolved;
      const acctPlan = planByMinionId.get(minion.id) ?? fallbackMemberPlan;
      void import('./browserUsage').then(({ recordBrowserUsageAttempt }) => {
        recordBrowserUsageAttempt(runtime, {
          providerId: acct.providerId,
          accountId: acct.accountId,
          accountName: acct.accountName,
          modelId: acct.modelId,
          attemptKind: 'channel',
          attemptNumber: 1,
          status: 'completed',
          minionId: minion.id,
          minionName: minion.name,
          channelId,
          startedAt: existing.createdAt,
          completedAt: finishedAt,
          selectionMode: acctPlan.mode,
          selectionReason: acctPlan.primary.selectionReason,
          fallbackState: null,
        });
      });
    };

    timers.push(
      setTimeout(() => {
        const card = handoffFrom ? null : previewApproval(runtime, minion, trimmed, msgId, null, channelId);
        if (!card) return finish(replyText);
        waiting++;
        const latest = readBrowserDb();
        writeBrowserDb({ ...latest, actionApprovals: [...latest.actionApprovals, card] });
        runtime.browserPendingApprovalResolvers.set(card.id, (approved) => {
          finish(approved ? 'The action finished after your approval.' : 'Declined. Nothing was changed.');
          waiting--;
          finishWave();
        });
        runtime.emitBrowserApprovalEvent({ kind: 'requested', approval: card });
      }, startDelay + 70),
    );
  };

  initial.forEach((minion, idx) => {
    const roleName = db.roles.find((r) => r.id === minion.roleId)?.name ?? 'Teammate';
    const shouldHandOff = idx === 0 && handoffTarget !== null;
    const textBody = shouldHandOff
      ? /\blaunch\b/i.test(trimmed)
        ? `Let’s start with a **Monday pilot**, review feedback on Wednesday and decide on Friday whether to open access to everyone.\n\n**@${handoffTarget.name}**, can you confirm what needs to be ready for Monday?`
        : `Let’s agree on the first step for **${wordPreview(trimmed, 80)}**.\n\n**@${handoffTarget.name}**, what would you check first?`
      : `Checking in from **${roleName}**. I’m ready to help with **${wordPreview(trimmed, 80)}**.`;
    scheduleMinionReply(minion, 25 + idx * 20, plainText(textBody), null);
  });

  const waveEnd = 100 + (initial.length - 1) * 20;
  if (handoffTarget && initial[0]) {
    scheduleMinionReply(
      handoffTarget,
      waveEnd + 25,
      /\blaunch\b/i.test(trimmed)
        ? 'Following up on the pilot, I’ll check sign-up, the welcome email and the feedback form by Friday. **I need your approval** on the customer list before we send invitations.'
        : `Following up on **${initial[0].name}**’s question, I’d confirm the deadline and who needs to approve the work first.`,
      { id: initial[0].id, name: initial[0].name },
    );
  }

  timers.push(
    setTimeout(() => {
      waveEnded = true;
      finishWave();
    }, waveEnd + (handoffTarget ? 120 : 20)),
  );

  browserActiveTimers.set(timerKey, timers);

  return {
    userMessage,
    targetMinionIds: initial.map((m) => m.id),
  };
}
