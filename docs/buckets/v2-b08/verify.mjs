// Offline desktop acceptance walkthrough for Bucket B.08:
// Automatic model selection (Auto), workspace Auto cost preference, per-account Allow in Auto,
// shared-subscription limit awareness, plain-English selection reasons, safe fallback before
// side effects, and hard-stop no-automatic-retry after external actions across Chat, Schedules,
// Morning Briefing, Hire, Profile, AI Providers, and Usage Activity.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  button,
  capture,
  closeBrowser,
  dbKey,
  errors,
  fixture,
  offlinePage,
  openPage,
  paint,
  seed,
  textBox,
} from '../desktop-fixture.mjs';

const bucketDir = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = path.resolve(bucketDir, '../../..');
const shots = path.join(bucketDir, 'captures');
if (capture) mkdirSync(shots, { recursive: true });

const ANCHOR_MS = Date.parse('2026-12-20T10:30:00.000Z');
const PRIVACY_SENTINEL = 'PRIVATE_PROMPT_SENTINEL_B08_NEVER_LEAK';
const RAW_FINGERPRINT = 'sha256:' + 'a'.repeat(64);
const DRAFT_TEXT = 'Hold Q4 launch email until Auto model selection review finishes.';

const usageBtn = (p) => button(p, /Usage — Open Usage and History/i).first();
const briefingBtn = (p) => button(p, /Briefing — Open Morning Briefing/i).first();
const schedulesBtn = (p) =>
  button(p, /^(open )?(automations|schedules)( — Open Automations)?$/i).first();
const settingsBtn = (p) => button(p, /^Settings/i).first();
const teamBtn = (p) => button(p, /^Team$/).first();
const dialog = (p) => p.getByRole('dialog').last();
const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'ModelPickerPopover-',
    'UsageView-',
    'browserRouting-',
    'browserUsage-',
  ];
  const sizes = {};
  for (const prefix of prefixes) {
    const match = files.find((f) => f.startsWith(prefix));
    assert.ok(match, `Expected separate Vite JS chunk starting with "${prefix}" in dist/assets`);
    const buf = readFileSync(path.join(assetsDir, match));
    const gz = gzipSync(buf, { level: 9 }).length;
    sizes[prefix.replace(/-$/, '')] = { file: match, rawBytes: buf.length, gzipBytes: gz };
  }
  return sizes;
}

async function verifyInitialLazyAssets() {
  const requestedJs = [];
  const p = await openPage(1100, 720, 'dark');
  try {
    await seed(p, 50, false, false);
    p.on('request', (req) => {
      const u = new URL(req.url());
      if (u.pathname.endsWith('.js')) requestedJs.push(path.basename(u.pathname));
    });
    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await paint(p);
    const forbiddenAtStartup = [
      'ModelPickerPopover-',
      'UsageView-',
      'UsageDashboardPanel-',
      'UsageLimitsPanel-',
      'browserRouting-',
      'browserUsage-',
    ];
    for (const prefix of forbiddenAtStartup) {
      assert.equal(
        requestedJs.some((f) => f.startsWith(prefix)),
        false,
        `Lazy chunk "${prefix}" must NOT load on initial Team startup; loaded: ${requestedJs.join(', ')}`,
      );
    }
  } finally {
    await p.close();
  }
}

let checks = 0;
async function inspect(p, name, { checkContrast = true } = {}) {
  await p.mouse.move(0, 0);
  const toast = button(p, 'Dismiss notification');
  while (await toast.count()) await toast.first().click();
  await paint(p);
  const issues = await p.evaluate(
    ({ sentinel, rawFp, checkContrast }) => {
      const problems = [];
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (document.documentElement.scrollWidth > vw + 1) {
        problems.push(`Horizontal overflow: ${document.documentElement.scrollWidth} > ${vw}`);
      }
      const bodyText = document.body.innerText || '';
      if (bodyText.includes(rawFp)) {
        problems.push('Raw vendor fingerprint leaked into visible UI!');
      }
      // Check sentinel does not leak into Auto selection reasons or usage rows
      for (const el of document.querySelectorAll('article, [role="status"], [role="alert"]')) {
        const txt = el.textContent || '';
        if (txt.includes('Auto chose') && txt.includes(sentinel)) {
          problems.push('Prompt sentinel leaked into Auto selection reason!');
        }
      }
      if (checkContrast) {
        const parseRgb = (str) => {
          const m = str && str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
          if (!m) return null;
          return {
            r: Number(m[1]),
            g: Number(m[2]),
            b: Number(m[3]),
            a: m[4] === undefined ? 1 : Number(m[4]),
          };
        };
        const lum = ({ r, g, b }) => {
          const f = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ratio = (c1, c2) => {
          const l1 = lum(c1);
          const l2 = lum(c2);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const effectiveBg = (el) => {
          let cur = el;
          while (cur) {
            const bg = parseRgb(getComputedStyle(cur).backgroundColor);
            if (bg && bg.a > 0.85) return bg;
            cur = cur.parentElement;
          }
          return { r: 255, g: 255, b: 255, a: 1 };
        };
        for (const el of document.querySelectorAll(
          'button, [role="radio"], [role="switch"], [role="alert"], h1, h2',
        )) {
          const rect = el.getBoundingClientRect();
          if (rect.width < 4 || rect.height < 4 || rect.bottom < 0 || rect.top > vh) continue;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.opacity === '0') continue;
          const text = (el.textContent || '').trim();
          if (!text || text.length > 140) continue;
          const fg = parseRgb(style.color);
          const bg = effectiveBg(el);
          if (!fg || !bg) continue;
          const r = ratio(fg, bg);
          const fs = parseFloat(style.fontSize) || 12;
          const fw = parseInt(style.fontWeight, 10) || 400;
          const isLarge = fs >= 18 || (fs >= 14 && fw >= 700);
          const minRatio = isLarge ? 3.0 : 4.2;
          if (r < minRatio) {
            problems.push(
              `Low contrast (${r.toFixed(2)} < ${minRatio}) on "${text.slice(0, 40)}"`,
            );
          }
        }
      }
      return problems;
    },
    { sentinel: PRIVACY_SENTINEL, rawFp: RAW_FINGERPRINT, checkContrast },
  );
  assert.deepEqual(issues, [], `Visual/accessibility issues on ${name}: ${issues.join('; ')}`);
  if (capture) {
    await p.screenshot({ path: path.join(shots, `${name}.png`) });
  }
  checks += 1;
}

async function seedB08Scenario(p) {
  await seed(p, 3, false, true);
  await p.evaluate(
    ({ dbKey, anchorMs, rawFp, sentinel }) => {
      const db = JSON.parse(localStorage.getItem(dbKey));
      const now = anchorMs;
      // Ensure Codex (System), Codex Work (isolated, shares exhausted subscription!), Claude (System, ready!), OpenCode (System, ready!)
      const existingAccts = Array.isArray(db.providerAccounts) ? db.providerAccounts : [];
      const ensure = (id, patch) => {
        const idx = existingAccts.findIndex((a) => a.id === id);
        if (idx >= 0) {
          existingAccts[idx] = { ...existingAccts[idx], ...patch };
        } else {
          existingAccts.push(patch);
        }
      };
      ensure('sys-codex', {
        id: 'sys-codex',
        computerId: 'local',
        providerId: 'codex',
        name: 'Codex (System)',
        profileKind: 'system',
        profileSlug: null,
        binaryOverride: null,
        defaultModel: 'gpt-5',
        enabled: true,
        autoEligible: true,
        simulatedSignedIn: true,
        simulatedModels: ['gpt-5', 'gpt-5.4-mini'],
        createdAt: now - 10_000,
        updatedAt: now - 10_000,
      });
      ensure('acct-codex-work', {
        id: 'acct-codex-work',
        computerId: 'local',
        providerId: 'codex',
        name: 'Codex · Work',
        profileKind: 'isolated',
        profileSlug: 'codex-work',
        binaryOverride: null,
        defaultModel: 'gpt-5.4-mini',
        enabled: true,
        autoEligible: true,
        simulatedSignedIn: true,
        simulatedModels: ['gpt-5', 'gpt-5.4-mini'],
        createdAt: now - 9_000,
        updatedAt: now - 9_000,
      });
      ensure('sys-claude', {
        id: 'sys-claude',
        computerId: 'local',
        providerId: 'claude',
        name: 'Claude Code (System)',
        profileKind: 'system',
        profileSlug: null,
        binaryOverride: null,
        defaultModel: 'sonnet',
        enabled: true,
        autoEligible: true,
        simulatedSignedIn: true,
        simulatedModels: ['opus', 'sonnet', 'haiku'],
        createdAt: now - 8_000,
        updatedAt: now - 8_000,
      });
      ensure('sys-opencode', {
        id: 'sys-opencode',
        computerId: 'local',
        providerId: 'opencode',
        name: 'OpenCode (System)',
        profileKind: 'system',
        profileSlug: null,
        binaryOverride: null,
        defaultModel: 'opencode/big-pickle',
        enabled: true,
        autoEligible: false, // Manual-only account demonstration
        simulatedSignedIn: true,
        simulatedModels: ['opencode/big-pickle', 'opencode/gpt-5-nano'],
        createdAt: now - 7_000,
        updatedAt: now - 7_000,
      });
      db.providerAccounts = existingAccts;

      // Bramble (bot-0) starts Fixed on Codex; Cobalt (bot-1) is Auto; Mochi (bot-2) is Auto with explicit Claude backup
      db.minions = db.minions.map((m) => {
        if (m.id === 'bot-0') {
          return {
            ...m,
            modelSelectionMode: 'fixed',
            providerId: 'codex',
            providerAccountId: 'sys-codex',
            modelId: 'gpt-5',
            backupProviderId: 'claude',
            backupProviderAccountId: 'sys-claude',
            backupModelId: 'sonnet',
          };
        }
        if (m.id === 'bot-1') {
          return {
            ...m,
            modelSelectionMode: 'auto',
            providerId: null,
            providerAccountId: null,
            modelId: null,
            backupProviderId: null,
            backupProviderAccountId: null,
            backupModelId: null,
          };
        }
        if (m.id === 'bot-2') {
          return {
            ...m,
            modelSelectionMode: 'auto',
            providerId: null,
            providerAccountId: null,
            modelId: null,
            backupProviderId: 'claude',
            backupProviderAccountId: 'sys-claude',
            backupModelId: 'sonnet',
          };
        }
        return m;
      });

      // Seed Bramble's main chat with an Auto reply, a clean Auto fallback reply, AND a blocked-after-action thread!
      db.messagesByThreadId['main-0'] = [
        {
          id: 'msg-u1',
          threadId: 'main-0',
          role: 'user',
          content: 'Compare Q4 enterprise pricing tiers and recommend the best pilot offer.',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: null,
          modelId: null,
          errorText: null,
          createdAt: now - 120_000,
          completedAt: now - 120_000,
        },
        {
          id: 'msg-a1',
          threadId: 'main-0',
          role: 'assistant',
          content:
            'Recommend a **$1,450/mo pilot tier** for the first 10 customers with a 30-day review.\n\n- Protects 74% gross margin while removing procurement friction.\n- Clear upgrade path to annual contract once usage passes 25 seats.',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: 'claude',
          modelId: 'opus',
          errorText: null,
          selectionMode: 'auto',
          selectionReason:
            'Auto chose Claude Code (System) · opus — deep analysis task, Balanced cost, 75% limit left (skipped Codex (System): 5-hour window limit reached).',
          fallbackState: null,
          fallbackReason: null,
          createdAt: now - 115_000,
          completedAt: now - 112_000,
        },
      ];

      // Seed Cobalt's main chat with a safe pre-action Auto fallback!
      db.messagesByThreadId['main-1'] = [
        {
          id: 'msg-u2',
          threadId: 'main-1',
          role: 'user',
          content: 'Summarize Monday launch readiness in three crisp bullets.',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: null,
          modelId: null,
          errorText: null,
          createdAt: now - 90_000,
          completedAt: now - 90_000,
        },
        {
          id: 'msg-a2',
          threadId: 'main-1',
          role: 'assistant',
          content:
            '1. **Onboarding:** Self-serve sign-up tested cleanly across 10 pilot accounts.\n2. **Support:** Triage templates approved and ready for Monday 9 AM.\n3. **Billing:** Pilot invoice link verified and awaiting your final go-ahead.',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: 'claude',
          modelId: 'sonnet',
          errorText: null,
          selectionMode: 'auto',
          selectionReason:
            'Auto chose Claude Code (System) · sonnet — quick task, Balanced cost, 75% limit left.',
          fallbackState: 'used_auto_fallback',
          fallbackReason:
            'Primary Codex · Work was unavailable before any action — switched to Auto fallback Claude Code (System) (sonnet).',
          createdAt: now - 86_000,
          completedAt: now - 82_000,
        },
      ];

      // Seed Mochi's main chat with a hard-stop blocked_after_action failure!
      db.messagesByThreadId['main-2'] = [
        {
          id: 'msg-u3',
          threadId: 'main-2',
          role: 'user',
          content: 'Create invoice #4021 for Acme Co ($450).',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: null,
          modelId: null,
          errorText: null,
          createdAt: now - 60_000,
          completedAt: now - 60_000,
        },
        {
          id: 'msg-a3',
          threadId: 'main-2',
          role: 'assistant',
          content: 'Started **Create Invoice via Stripe** before the provider connection dropped.',
          thinking: null,
          toolEvents: [],
          status: 'error',
          providerId: 'codex',
          modelId: 'gpt-5',
          errorText:
            'This run stopped after starting "Create Invoice via Stripe". M Bots did not retry automatically to avoid paying or sending it twice. Check your app and retry manually if needed.',
          selectionMode: 'auto',
          selectionReason:
            'Auto chose Codex (System) · gpt-5 — action task, Balanced cost, 66% limit left.',
          fallbackState: 'blocked_after_action',
          fallbackReason:
            'This run stopped after starting "Create Invoice via Stripe". M Bots did not retry automatically to avoid paying or sending it twice. Check your app and retry manually if needed.',
          createdAt: now - 58_000,
          completedAt: now - 55_000,
        },
      ];

      // Seed Schedules & Morning Briefing runs (1 Auto fallback completed + 1 blocked_after_action failed!)
      db.automations = [
        {
          id: 'auto-1',
          minionId: 'bot-1',
          name: 'Daily launch readiness brief',
          prompt: 'Summarize launch blockers and priorities.',
          workflowId: null,
          scheduleKind: 'weekdays',
          scheduleTime: '08:00',
          scheduleDays: [],
          intervalHours: 24,
          enabled: true,
          catchUpMissed: true,
          deliveryMode: 'briefing_and_chat',
          finishCheck: {
            requireNonEmpty: true,
            requiredTerms: ['priorities'],
            checkInstructions: 'Keep concise.',
            maxRetries: 1,
          },
          nextRunAt: now + 86_400_000,
          lastRunAt: now - 70_000,
          lastStatus: 'completed',
          createdAt: now - 86_400_000,
          updatedAt: now - 70_000,
        },
        {
          id: 'auto-2',
          minionId: 'bot-2',
          name: 'Morning invoice sync',
          prompt: 'Check overdue invoices and prepare billing action.',
          workflowId: null,
          scheduleKind: 'daily',
          scheduleTime: '07:30',
          scheduleDays: [],
          intervalHours: 24,
          enabled: true,
          catchUpMissed: true,
          deliveryMode: 'briefing_and_chat',
          finishCheck: {
            requireNonEmpty: true,
            requiredTerms: [],
            checkInstructions: '',
            maxRetries: 1,
          },
          nextRunAt: now + 86_400_000,
          lastRunAt: now - 40_000,
          lastStatus: 'failed',
          createdAt: now - 86_400_000,
          updatedAt: now - 40_000,
        },
      ];

      db.automationRuns = [
        {
          id: 'run-blocked',
          automationId: 'auto-2',
          minionId: 'bot-2',
          minionName: 'Mochi',
          minionRoleName: 'CFO',
          minionCharacterId: 'mochi',
          minionPaletteId: 'berry',
          automationName: 'Morning invoice sync',
          triggerKind: 'scheduled',
          status: 'failed',
          providerId: 'codex',
          modelId: 'gpt-5',
          usedBackupModel: false,
          backupReason: null,
          finishCheckPassed: false,
          finishCheckSummary: 'No finished summary to check.',
          retryCount: 0,
          summaryMarkdown: '',
          threadId: 'main-2',
          messageId: 'msg-a3',
          errorText:
            'This run stopped after starting "Create Invoice via Stripe". M Bots did not retry automatically to avoid paying or sending it twice. Check your app and retry manually if needed.',
          selectionMode: 'auto',
          selectionReason:
            'Auto chose Codex (System) · gpt-5 — action task, Balanced cost, 66% limit left.',
          fallbackState: 'blocked_after_action',
          fallbackReason:
            'This run stopped after starting "Create Invoice via Stripe". M Bots did not retry automatically to avoid paying or sending it twice. Check your app and retry manually if needed.',
          acknowledgedAt: null,
          startedAt: now - 45_000,
          completedAt: now - 40_000,
        },
        {
          id: 'run-auto-fb',
          automationId: 'auto-1',
          minionId: 'bot-1',
          minionName: 'Cobalt',
          minionRoleName: 'CEO',
          minionCharacterId: 'cobalt',
          minionPaletteId: 'amber',
          automationName: 'Daily launch readiness brief',
          triggerKind: 'scheduled',
          status: 'completed',
          providerId: 'claude',
          modelId: 'sonnet',
          usedBackupModel: true,
          backupReason:
            'Primary Codex · Work was unavailable before any action — switched to Auto fallback Claude Code (System) (sonnet).',
          finishCheckPassed: true,
          finishCheckSummary: 'All 2 finish checks passed.',
          retryCount: 0,
          summaryMarkdown:
            '**Launch priorities on track:** Pilot cohort ready for Monday 9 AM; billing review card awaiting approval.',
          threadId: 'main-1',
          messageId: 'msg-a2',
          errorText: null,
          selectionMode: 'auto',
          selectionReason:
            'Auto chose Claude Code (System) · sonnet — standard task, Balanced cost, 75% limit left.',
          fallbackState: 'used_auto_fallback',
          fallbackReason:
            'Primary Codex · Work was unavailable before any action — switched to Auto fallback Claude Code (System) (sonnet).',
          acknowledgedAt: null,
          startedAt: now - 75_000,
          completedAt: now - 70_000,
        },
      ];

      // Seed Usage records (separate failed attempt #1 + Auto fallback attempt #2 + blocked_after_action attempt!) + collapsed shared quota
      db.usageState = {
        records: [
          {
            id: 'use-blocked',
            source: 'mbots',
            dedupKey: null,
            computerId: 'local',
            providerId: 'codex',
            accountId: 'sys-codex',
            accountNameSnapshot: 'Codex (System)',
            modelId: 'gpt-5',
            attemptKind: 'schedule',
            attemptNumber: 1,
            status: 'error',
            minionId: 'bot-2',
            minionNameSnapshot: 'Mochi',
            threadId: 'main-2',
            channelId: null,
            automationRunId: 'run-blocked',
            externalSessionId: 'codex-mbots-blocked',
            uncachedInputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            outputTokens: null,
            reasoningTokens: null,
            usageCoverage: 'unknown',
            estimatedCostUsd: null,
            estimatedCacheSavingsUsd: null,
            reportedCostUsd: null,
            pricingVersion: '2026-12-v1',
            startedAt: now - 45_000,
            completedAt: now - 40_000,
            durationMs: 5000,
            createdAt: now - 40_000,
            selectionMode: 'auto',
            selectionReason:
              'Auto chose Codex (System) · gpt-5 — action task, Balanced cost, 66% limit left.',
            fallbackState: 'blocked_after_action',
          },
          {
            id: 'use-fb-2',
            source: 'mbots',
            dedupKey: null,
            computerId: 'local',
            providerId: 'claude',
            accountId: 'sys-claude',
            accountNameSnapshot: 'Claude Code (System)',
            modelId: 'sonnet',
            attemptKind: 'chat_failover',
            attemptNumber: 2,
            status: 'completed',
            minionId: 'bot-1',
            minionNameSnapshot: 'Cobalt',
            threadId: 'main-1',
            channelId: null,
            automationRunId: null,
            externalSessionId: 'claude-mbots-fb2',
            uncachedInputTokens: 640,
            cacheReadTokens: 2100,
            cacheWriteTokens: 120,
            outputTokens: 280,
            reasoningTokens: 0,
            usageCoverage: 'measured',
            estimatedCostUsd: 0.0074,
            estimatedCacheSavingsUsd: 0.0057,
            reportedCostUsd: 0.0074,
            pricingVersion: '2026-12-v1',
            startedAt: now - 84_000,
            completedAt: now - 82_000,
            durationMs: 2000,
            createdAt: now - 82_000,
            selectionMode: 'auto',
            selectionReason:
              'Auto chose Claude Code (System) · sonnet — quick task, Balanced cost, 75% limit left.',
            fallbackState: 'used_auto_fallback',
          },
          {
            id: 'use-fb-1',
            source: 'mbots',
            dedupKey: null,
            computerId: 'local',
            providerId: 'codex',
            accountId: 'acct-codex-work',
            accountNameSnapshot: 'Codex · Work',
            modelId: 'gpt-5.4-mini',
            attemptKind: 'chat',
            attemptNumber: 1,
            status: 'error',
            minionId: 'bot-1',
            minionNameSnapshot: 'Cobalt',
            threadId: 'main-1',
            channelId: null,
            automationRunId: null,
            externalSessionId: 'codex-mbots-fb1',
            uncachedInputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            outputTokens: null,
            reasoningTokens: null,
            usageCoverage: 'unknown',
            estimatedCostUsd: null,
            estimatedCacheSavingsUsd: null,
            reportedCostUsd: null,
            pricingVersion: '2026-12-v1',
            startedAt: now - 86_000,
            completedAt: now - 85_000,
            durationMs: 1000,
            createdAt: now - 85_000,
            selectionMode: 'auto',
            selectionReason:
              'Auto chose Codex · Work · gpt-5.4-mini — quick task, Balanced cost, limit unknown.',
            fallbackState: null,
          },
        ],
        consentByAccountId: {},
        quotaByAccountId: {
          'sys-codex': [
            {
              id: 'q-c1',
              computerId: 'local',
              accountId: 'sys-codex',
              providerId: 'codex',
              vendorAccountFingerprint: rawFp,
              planLabel: 'Plus',
              windowLabel: '5-hour window',
              usedPercent: 99,
              resetsAt: now + 3_600_000,
              status: 'available',
              note: null,
              capturedAt: now - 5_000,
            },
          ],
          'acct-codex-work': [
            {
              id: 'q-c2',
              computerId: 'local',
              accountId: 'acct-codex-work',
              providerId: 'codex',
              vendorAccountFingerprint: rawFp,
              planLabel: 'Plus',
              windowLabel: '5-hour window',
              usedPercent: 20,
              resetsAt: now + 3_600_000,
              status: 'available',
              note: null,
              capturedAt: now - 10_000,
            },
          ],
          'sys-claude': [
            {
              id: 'q-cl1',
              computerId: 'local',
              accountId: 'sys-claude',
              providerId: 'claude',
              vendorAccountFingerprint: 'sha256:' + 'b'.repeat(64),
              planLabel: 'Pro',
              windowLabel: 'Weekly window',
              usedPercent: 25,
              resetsAt: now + 86_400_000,
              status: 'available',
              note: null,
              capturedAt: now - 5_000,
            },
          ],
        },
        budgets: [],
        budgetAlerts: [],
      };

      localStorage.setItem(dbKey, JSON.stringify(db));
      localStorage.setItem('mbots:setting:auto_cost_preference', 'balanced');
    },
    { dbKey, anchorMs: ANCHOR_MS, rawFp: RAW_FINGERPRINT, sentinel: PRIVACY_SENTINEL },
  );
  await p.reload();
}

async function runNoProviderScenario() {
  for (const [width, height] of [
    [1100, 720],
    [760, 520],
  ]) {
    for (const theme of ['dark', 'light']) {
      const p = await offlinePage(width, height, theme);
      try {
        await p.waitForFunction(
          (key) => JSON.parse(localStorage.getItem(key) || '{}').providerAccounts?.length >= 4,
          dbKey,
        );
        await p.evaluate((t) => localStorage.setItem('mbots:setting:theme', t), theme);
        await seed(p, 1, false, false);
        await p.reload();
        await composer(p, 'Bramble').waitFor();
        const trigger = button(p, 'AI account for Bramble');
        await trigger.click();
        const pop = dialog(p);
        await pop.getByRole('button', { name: 'Auto', exact: true }).click();
        await pop.getByText(/No Auto-eligible account is ready right now/i).waitFor();
        await inspect(p, `setup-no-provider-${theme}-${width}`);
      } finally {
        await p.close();
      }
    }
  }
}

async function runFullWalkthrough(width, height, theme) {
  const p = await openPage(width, height, theme);
  try {
    await seedB08Scenario(p);
    await composer(p, 'Bramble').waitFor();
    await composer(p, 'Bramble').fill(DRAFT_TEXT);

    // 01. Auto option inside custom picker (live preview skips exhausted shared Codex!)
    const chatTrigger = button(p, 'AI account for Bramble');
    await chatTrigger.click();
    const pop = dialog(p);
    await pop.getByRole('button', { name: 'Auto', exact: true }).click();
    await pop.getByText(/Automatic selection \(Auto\)/i).waitFor();
    await pop.getByText(/Current pick:/i).waitFor();
    await pop.getByText(/Claude Code \(System\)/i).first().waitFor();
    await pop.getByText(/Auto always uses Default effort/i).waitFor();
    await inspect(p, `auto-picker-${theme}-${width}`);
    await pop.getByRole('button', { name: 'Apply', exact: true }).click();
    await pop.waitFor({ state: 'hidden' });
    assert.ok((await chatTrigger.textContent()).includes('Auto'), 'Chat trigger must show Auto');
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT, 'Draft must stay intact');

    // 03. Auto reply provenance + selection reason on Bramble chat
    await p.getByText(/75% limit left/i).waitFor();
    await inspect(p, `auto-reply-${theme}-${width}`);

    // 04. Clean pre-action Auto fallback on Cobalt chat
    await p.getByRole('button', { name: /Cobalt/i }).first().click();
    await p.getByText(/was unavailable before any action/i).waitFor();
    await inspect(p, `clean-fallback-${theme}-${width}`);

    // 05. Blocked-after-action hard stop on Mochi chat
    await p.getByRole('button', { name: /Mochi/i }).first().click();
    await p.getByText(/Stopped — no automatic retry/i).first().waitFor();
    await p.getByText(/did not retry automatically/i).first().waitFor();
    await inspect(p, `blocked-after-action-${theme}-${width}`);

    // 07. Bot Profile showing Auto primary + fixed Backup (Backup picker must omit Auto!)
    await p.getByRole('button', { name: /Open Mochi profile/i }).click();
    await p.getByRole('button', { name: 'AI account and model for Mochi', exact: true }).waitFor();
    await inspect(p, `profile-auto-${theme}-${width}`);
    await p.getByRole('button', { name: /Backup AI account/i }).click();
    const bkDialog = dialog(p);
    assert.equal(
      await bkDialog.getByRole('button', { name: 'Auto', exact: true }).count(),
      0,
      'Backup picker must never offer Auto',
    );
    await p.keyboard.press('Escape');
    await bkDialog.waitFor({ state: 'hidden' });

    // 06. Hire Step 3 modal with Auto selected
    await p.getByRole('button', { name: /Hire a minion/i }).click();
    const hireModal = dialog(p);
    await hireModal.getByRole('button', { name: /Next/i }).click();
    await hireModal.getByRole('button', { name: /Next/i }).click();
    const hirePickerBtn = hireModal.getByRole('button', { name: /AI account and model for/i });
    await hirePickerBtn.click();
    const hirePop = p.getByRole('dialog', { name: /Choose AI account, model, and effort/i });
    await hirePop.getByRole('button', { name: 'Auto', exact: true }).click();
    await hirePop.getByRole('button', { name: 'Apply', exact: true }).click();
    await hirePop.waitFor({ state: 'hidden' });
    assert.ok((await hirePickerBtn.textContent()).includes('Auto'));
    await inspect(p, `hire-auto-${theme}-${width}`);
    await p.keyboard.press('Escape');
    await hireModal.waitFor({ state: 'hidden' });

    // 02. AI Providers workspace: Auto cost preference + Allow in Auto switches
    await settingsBtn(p).click();
    await p.getByRole('menuitem', { name: /AI Providers/i }).click();
    const costGroup = p.getByRole('radiogroup', { name: /Auto cost preference/i });
    await costGroup.waitFor();
    await costGroup.getByRole('radio', { name: /Save cost/i }).click();
    await p.getByText('Manual only').waitFor();
    await inspect(p, `providers-auto-${theme}-${width}`);
    // Return to Balanced so other checks remain deterministic
    await costGroup.getByRole('radio', { name: /Balanced/i }).click();

    // 08. Morning Briefing showing Auto fallback + No automatic retry callout
    await briefingBtn(p).click();
    await p.getByText(/No automatic retry/i).first().waitFor();
    await p.getByText(/Create Invoice via Stripe/i).first().waitFor();
    await inspect(p, `briefing-safety-${theme}-${width}`);

    // 09. Schedules showing Recent runs with Auto, Auto fallback used, and No automatic retry
    await schedulesBtn(p).click();
    await p.getByText(/Recent runs/i).waitFor();
    await p.getByText(/Auto fallback used/i).waitFor();
    await inspect(p, `schedules-runs-${theme}-${width}`);

    // 10. Usage Activity ledger showing separate failed #1, Auto fallback #2, and No automatic retry rows
    await usageBtn(p).click();
    const activityBtn = p.getByRole('button', { name: /Activity/i }).first();
    await activityBtn.waitFor();
    await activityBtn.click();
    await p.getByText(/No automatic retry/i).first().waitFor();
    const fbRow = p.getByText(/Attempt #2 · Auto fallback/i).first();
    await fbRow.waitFor();
    await fbRow.scrollIntoViewIfNeeded();
    await inspect(p, `usage-ledger-${theme}-${width}`);

    // Verify switching back to Team restores Bramble's unsent draft cleanly, and live send with sentinel never leaks into selectionReason!
    await teamBtn(p).click();
    await p.getByRole('button', { name: /Bramble/i }).first().click();
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT);
    if (width === 1100 && theme === 'dark') {
      await composer(p, 'Bramble').fill(`Quick summary ${PRIVACY_SENTINEL}`);
      await button(p, 'Send message').click();
      await p.getByText(/Here is my Sales Executive take/i).waitFor();
      const dbAfter = await p.evaluate((k) => JSON.parse(localStorage.getItem(k)), dbKey);
      const latestMsg = (dbAfter.messagesByThreadId['main-0'] || []).at(-1);
      assert.ok(latestMsg?.selectionReason?.includes('Auto chose'), 'Live Auto reply should store selectionReason');
      assert.ok(!latestMsg.selectionReason.includes(PRIVACY_SENTINEL), 'selectionReason must never leak prompt text');
    }
  } finally {
    await p.close();
  }
}

try {
  if (fixture) {
    await runNoProviderScenario();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join('; ')}`);
    console.log(`B.08 --no-provider walkthrough passed (${checks} checks, 0 errors).`);
  } else {
    const chunkSizes = verifyBuildChunks();
    await verifyInitialLazyAssets();
    for (const [width, height] of [
      [1100, 720],
      [760, 520],
    ]) {
      for (const theme of ['dark', 'light']) {
        await runFullWalkthrough(width, height, theme);
      }
    }
    // 125% zoom equivalent (880 x 576) overflow & contrast check
    const pZoom = await openPage(880, 576, 'dark');
    try {
      await seedB08Scenario(pZoom);
      await composer(pZoom, 'Bramble').waitFor();
      await button(pZoom, 'AI account for Bramble').click();
      await dialog(pZoom).getByRole('button', { name: 'Auto', exact: true }).click();
      await dialog(pZoom).getByText(/Automatic selection \(Auto\)/i).waitFor();
      await inspect(pZoom, 'zoom-125-dark-880', { checkContrast: true });
    } finally {
      await pZoom.close();
    }
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join('; ')}`);
    console.log(
      `B.08 walkthrough passed (${checks} checks, 0 errors). Chunks: ${JSON.stringify(chunkSizes)}`,
    );
  }
} finally {
  await closeBrowser();
}
