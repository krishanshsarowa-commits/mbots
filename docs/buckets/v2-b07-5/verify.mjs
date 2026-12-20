// Offline desktop acceptance walkthrough for Bucket B.07.5:
// Nothing OS ceramic light & graphite dark surfaces, custom account/model/effort picker,
// 3-tab Usage & Limits (Cost | Tokens | Limits) with reconciled provider series & LED meters,
// and six mini-flow starter cards in Schedules.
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

const ANCHOR_MS = Date.parse('2026-12-15T11:59:59.999Z');
const PRIVACY_SENTINEL = 'PRIVATE_PROMPT_SENTINEL_B075_NEVER_LEAK';
const RAW_FINGERPRINT = 'sha256:' + 'a'.repeat(64);
const DRAFT_TEXT = 'Hold Q4 Northstar proposal while reviewing model effort and usage.';

const usageBtn = (p) => button(p, /Usage — Open Usage and History/i).first();
const briefingBtn = (p) => button(p, /Briefing — Open Morning Briefing/i).first();
const schedulesBtn = (p) => button(p, /^(open )?(automations|schedules)( — Open Automations)?$/i).first();
const appsBtn = (p) => button(p, /^(open )?apps( — Open Connected Apps)?$/i).first();
const teamBtn = (p) => button(p, /^Team$/).first();
const usageMain = (p) => p.getByRole('main', { name: 'Usage' });
const briefingMain = (p) => p.getByRole('main', { name: /Morning Business Briefing/i });
const schedulesMain = (p) => p.getByRole('main', { name: 'Scheduled Automations' });
const appsMain = (p) => p.getByRole('main', { name: /Connected Apps/i });
const dialog = (p) => p.getByRole('dialog').last();
const composer = (p, name) => textBox(p, `Message ${name}`);
const readDb = (p) => p.evaluate((key) => JSON.parse(localStorage.getItem(key)), dbKey);

const enter = async (element) => {
  await element.focus();
  await element.press('Enter');
};

async function focusCheck(el) {
  await el.evaluate(
    (e) =>
      new Promise((resolve, reject) => {
        const start = performance.now();
        const check = () =>
          document.activeElement === e
            ? resolve()
            : performance.now() - start > 1500
              ? reject(
                  new Error(
                    'Focus landed on ' + (document.activeElement?.outerHTML || 'null').slice(0, 140),
                  ),
                )
              : requestAnimationFrame(check);
        check();
      }),
  );
}

async function installFixedClock(p) {
  await p.addInitScript((fixedMs) => {
    const RealDate = Date;
    let currentMs = fixedMs;
    class FixedDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(currentMs);
        else super(...args);
      }
      static now() {
        return currentMs;
      }
    }
    FixedDate.UTC = RealDate.UTC;
    FixedDate.parse = RealDate.parse;
    window.Date = FixedDate;
    window.__setFixedClockMs = (nextMs) => {
      currentMs = nextMs;
    };
  }, ANCHOR_MS);
}

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'ModelPickerPopover-',
    'UsageView-',
    'UsageDashboardPanel-',
    'UsageLimitsPanel-',
    'UsageTrendChart-',
    'UsageBudgetsPanel-',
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
      'UsageTrendChart-',
      'UsageBudgetsPanel-',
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
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        problems.push('Reduced motion preference not active');
      }
      if (
        document.documentElement.scrollWidth > innerWidth + 1 ||
        document.documentElement.scrollHeight > innerHeight + 1
      ) {
        problems.push(
          `Page overflow (${document.documentElement.scrollWidth}x${document.documentElement.scrollHeight} vs ${innerWidth}x${innerHeight})`,
        );
      }
      for (const anim of document.getAnimations?.() ?? []) {
        if (anim.playState === 'running') {
          problems.push('Running animation under reduced motion');
        }
      }

      // Undefined CSS custom properties in inline styles or SVG paint render invisibly; fail loudly instead.
      const undefinedVars = new Set();
      for (const el of document.querySelectorAll('[style*="var(--"], [stroke^="var(--"], [fill^="var(--"]')) {
        const elStyle = getComputedStyle(el);
        const raw = `${el.getAttribute('style') || ''} ${el.getAttribute('stroke') || ''} ${el.getAttribute('fill') || ''}`;
        for (const m of raw.matchAll(/var\((--[a-z0-9-]+)\)/gi)) {
          if (!elStyle.getPropertyValue(m[1]).trim()) undefinedVars.add(m[1]);
        }
      }
      for (const v of undefinedVars) problems.push('Undefined CSS variable in paint/style: ' + v);

      // Missing graphics check: every visible <img> and <svg> must load and have non-zero size.
      for (const img of document.querySelectorAll('img')) {
        if (!img.checkVisibility({ visibilityProperty: true })) continue;
        if (!img.complete || img.naturalWidth === 0) {
          problems.push('Broken image: ' + (img.getAttribute('src') || img.alt));
        }
      }
      for (const svg of document.querySelectorAll('svg')) {
        if (!svg.checkVisibility({ visibilityProperty: true })) continue;
        if (svg.closest('.sr-only')) continue;
        const r = svg.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) {
          problems.push('Zero-size visible SVG: ' + (svg.getAttribute('aria-label') || 'unnamed'));
        }
      }

      // Privacy sentinel & internal filename check across ALL rendered surfaces.
      const bodyText = document.body.innerText || '';
      if (bodyText.includes(sentinel)) problems.push('Privacy sentinel leaked in visible UI');
      if (bodyText.includes(rawFp)) problems.push('Raw vendor fingerprint leaked in visible UI');
      if (/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|mbots\.db/.test(bodyText)) {
        problems.push('Internal filename leaked in visible UI');
      }
      const usageArea = document.querySelector('main[aria-label="Usage"]');
      if (usageArea) {
        const statusRegions = usageArea.querySelectorAll('[role="status"]');
        if (statusRegions.length > 1) {
          problems.push(`Duplicate status regions in Usage (${statusRegions.length})`);
        }
      }

      // Clipped actions, unnamed buttons, viewport bounds, pointer targets.
      for (const el of document.querySelectorAll(
        'main,nav,aside,[role=dialog],button,[role=radiogroup],article,[role=region]',
      )) {
        if (!el.checkVisibility({ visibilityProperty: true }) || !el.clientWidth) continue;
        const label =
          el.getAttribute('aria-label') || el.title || el.innerText || el.getAttribute('aria-labelledby');
        if (el.matches('button') && !label?.trim()) {
          problems.push('Unnamed button: ' + el.outerHTML.slice(0, 90));
        }
        if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'auto') {
          problems.push('Clipped ' + (label || el.tagName).slice(0, 60));
        }
        if (el.matches('main,nav,[role=dialog]')) {
          const r = el.getBoundingClientRect();
          if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) {
            problems.push(`${el.tagName || el.getAttribute('role')} outside viewport (${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)})`);
          }
        }
      }

      // WCAG contrast audit using canvas RGBA compositing across ancestor backgrounds.
      if (checkContrast) {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const parseColor = (cssColor) => {
          if (!ctx || !cssColor || cssColor === 'transparent' || cssColor === 'rgba(0, 0, 0, 0)') {
            return [0, 0, 0, 0];
          }
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = cssColor;
          ctx.fillRect(0, 0, 1, 1);
          const d = ctx.getImageData(0, 0, 1, 1).data;
          return [d[0], d[1], d[2], d[3] / 255];
        };
        const composite = (fg, bg) => {
          const a = fg[3];
          return [
            fg[0] * a + bg[0] * (1 - a),
            fg[1] * a + bg[1] * (1 - a),
            fg[2] * a + bg[2] * (1 - a),
            1,
          ];
        };
        const luminance = ([r, g, b]) => {
          const ch = [r, g, b].map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
        };
        const contrastRatio = (c1, c2) => {
          const l1 = luminance(c1);
          const l2 = luminance(c2);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const fallbackBg = document.documentElement.classList.contains('dark')
          ? [11, 11, 12, 1]
          : [244, 244, 241, 1];
        const resolveBg = (el) => {
          const stack = [];
          let cur = el;
          while (cur && cur.nodeType === 1) {
            const bg = parseColor(getComputedStyle(cur).backgroundColor);
            if (bg[3] > 0) stack.push(bg);
            if (bg[3] >= 0.99) break;
            cur = cur.parentElement;
          }
          let out = fallbackBg;
          for (let i = stack.length - 1; i >= 0; i--) {
            out = composite(stack[i], out);
          }
          return out;
        };

        const effectiveOpacity = (el) => {
          let op = 1;
          let cur = el;
          while (cur && cur.nodeType === 1) {
            op *= parseFloat(getComputedStyle(cur).opacity) || 1;
            cur = cur.parentElement;
          }
          return op;
        };

        const lowContrast = [];
        const checkedEls = new Set();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const text = node.textContent?.trim();
          if (!text) continue;
          const el = node.parentElement;
          if (!el || checkedEls.has(el)) continue;
          checkedEls.add(el);
          if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          if (
            el.closest(
              '[aria-hidden="true"], .sr-only, [disabled], [aria-disabled="true"], svg, script, style, option',
            )
          ) {
            continue;
          }
          const cs = getComputedStyle(el);
          const op = effectiveOpacity(el);
          const fgRaw = parseColor(cs.color);
          const fgWithOpacity = [fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * op];
          const bg = resolveBg(el);
          const fg = composite(fgWithOpacity, bg);
          const ratio = contrastRatio(fg, bg);
          const fontSize = parseFloat(cs.fontSize) || 14;
          const weight = parseInt(cs.fontWeight, 10) || 400;
          const isLarge = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
          const minRatio = isLarge ? 3.0 : 4.5;
          if (ratio < minRatio - 0.05) {
            lowContrast.push(
              `Contrast ${ratio.toFixed(2)} < ${minRatio} on "${text.slice(0, 32)}" (fg=${cs.color}, op=${op.toFixed(2)}, bg=rgb(${bg.slice(0, 3).map(Math.round).join(',')}))`,
            );
            if (lowContrast.length >= 8) break;
          }
        }
        problems.push(...lowContrast);
      }

      return problems;
    },
    { sentinel: PRIVACY_SENTINEL, rawFp: RAW_FINGERPRINT, checkContrast },
  );
  if (name && capture) {
    await p.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
  }
  assert.deepEqual(issues, [], name || 'inspect');
  assert.deepEqual(errors, [], `Console/network errors on ${name || 'inspect'}`);
  checks++;
}

async function seedB075Fixture(p) {
  await p.evaluate(
    ({ key, anchorMs, sentinel, rawFp }) => {
      const db = JSON.parse(localStorage.getItem(key));
      const bramble = db.minions.find((m) => m.name === 'Bramble');
      const mochi = db.minions.find((m) => m.name === 'Mochi');
      if (!bramble || !mochi) throw new Error('Seeded bots missing');

      // Add one long-name bot so long-name overflow/truncation is exercised cleanly.
      const longBot = db.minions.find((m) => m.id === 'bot-3');
      if (longBot) {
        longBot.name = 'Northstar Operations & Logistics Coordinator';
      }

      // Add a long-named isolated Codex account + one disabled/needs_attention Claude account for failure/repair checks.
      db.providerAccounts.push(
        {
          id: 'acct-codex-ent',
          computerId: 'local',
          providerId: 'codex',
          name: 'Codex · Enterprise Operations Production',
          profileKind: 'isolated',
          profileSlug: 'codex-enterprise-ops',
          defaultModel: 'gpt-5',
          enabled: true,
          simulatedSignedIn: true,
          createdAt: anchorMs - 86400_000,
          updatedAt: anchorMs - 86400_000,
        },
        {
          id: 'acct-claude-repair',
          computerId: 'local',
          providerId: 'claude',
          name: 'Claude · Billing Sandbox',
          profileKind: 'isolated',
          profileSlug: 'claude-billing-sandbox',
          defaultModel: 'claude-sonnet-4',
          enabled: true,
          simulatedSignedIn: false,
          simulatedIssue: 'expired',
          createdAt: anchorMs - 86400_000,
          updatedAt: anchorMs - 86400_000,
        },
      );

      // Keep Bramble's captured chat realistic, and store the synthetic privacy sentinel in
      // Cobalt's uncaptured thread ('main-1') so every visible surface must exclude it cleanly.
      db.messagesByThreadId['main-0'] = [
        {
          id: 'msg-bramble-user',
          role: 'user',
          content: 'Draft a concise follow-up for Northstar Studio with Studio Pro pricing.',
          threadId: 'main-0',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: 'codex',
          modelId: 'gpt-5',
          errorText: null,
          createdAt: anchorMs - 3600_000,
          completedAt: anchorMs - 3599_000,
        },
        {
          id: 'msg-reply',
          role: 'assistant',
          content: 'Reviewed the Northstar quote and prepared the follow-up outline.',
          threadId: 'main-0',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: 'codex',
          modelId: 'gpt-5',
          errorText: null,
          createdAt: anchorMs - 3598_000,
          completedAt: anchorMs - 3595_000,
        },
      ];
      db.messagesByThreadId['main-1'] = [
        {
          id: 'msg-sentinel',
          role: 'user',
          content: sentinel,
          threadId: 'main-1',
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: 'codex',
          modelId: 'gpt-5',
          errorText: null,
          createdAt: anchorMs - 3600_000,
          completedAt: anchorMs - 3599_000,
        },
      ];

      const baseRec = (overrides) => ({
        source: 'mbots',
        computerId: 'local',
        providerId: 'codex',
        accountId: 'sys-codex',
        accountNameSnapshot: 'Codex (System)',
        modelId: 'gpt-5',
        attemptKind: 'chat',
        attemptNumber: 1,
        status: 'completed',
        minionId: bramble.id,
        minionNameSnapshot: bramble.name,
        threadId: 'main-0',
        channelId: null,
        automationRunId: null,
        externalSessionId: null,
        dedupKey: null,
        uncachedInputTokens: 1000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 500,
        reasoningTokens: 0,
        usageCoverage: 'measured',
        estimatedCostUsd: null,
        estimatedCacheSavingsUsd: null,
        reportedCostUsd: null,
        pricingVersion: '2026-12-v1',
        completedAt: overrides.startedAt + 1200,
        durationMs: 1200,
        createdAt: overrides.startedAt,
        ...overrides,
      });

      // Multi-provider reconciled fixture:
      // Month (Dec 2026) M Bots estimated USD = $26.00 + $14.00 = $40.00 exactly (crosses $50 @ 80% = $40.00!)
      // Includes Codex, Antigravity, OpenCode (with reported $0.00 preserved!), Claude, overlap exclusion, and macbook-pro.
      db.usageState = {
        records: [
          baseRec({
            id: 'r-codex-today',
            startedAt: Date.parse('2026-12-15T09:00:00.000Z'),
            externalSessionId: 'sess-codex-1',
            uncachedInputTokens: 12000,
            cacheReadTokens: 48000,
            outputTokens: 4000,
            estimatedCostUsd: 26.0,
            estimatedCacheSavingsUsd: 4.2,
            reportedCostUsd: 1.5,
          }),
          baseRec({
            id: 'r-antigravity-d2',
            startedAt: Date.parse('2026-12-13T11:00:00.000Z'),
            providerId: 'antigravity',
            accountId: 'sys-antigravity',
            accountNameSnapshot: 'Antigravity (System)',
            modelId: 'gemini-3-pro',
            minionId: mochi.id,
            minionNameSnapshot: mochi.name,
            externalSessionId: 'sess-ag-1',
            uncachedInputTokens: 18000,
            cacheReadTokens: 32000,
            outputTokens: 3000,
            estimatedCostUsd: 14.0,
            estimatedCacheSavingsUsd: 2.1,
            reportedCostUsd: null,
          }),
          baseRec({
            id: 'r-opencode-d4',
            startedAt: Date.parse('2026-12-11T10:00:00.000Z'),
            providerId: 'opencode',
            accountId: 'sys-opencode',
            accountNameSnapshot: 'OpenCode (System)',
            modelId: 'opencode/big-pickle',
            externalSessionId: 'sess-oc-free',
            uncachedInputTokens: 8000,
            cacheReadTokens: 12000,
            outputTokens: 2000,
            estimatedCostUsd: null,
            reportedCostUsd: 0.0, // Reported $0.00 must stay $0.00, not Unknown!
          }),
          baseRec({
            id: 'r-claude-d5',
            startedAt: Date.parse('2026-12-10T10:00:00.000Z'),
            providerId: 'claude',
            accountId: 'sys-claude',
            accountNameSnapshot: 'Claude (System)',
            modelId: 'claude-sonnet-4',
            minionId: mochi.id,
            minionNameSnapshot: mochi.name,
            externalSessionId: 'sess-claude-overlap',
            uncachedInputTokens: 5000,
            cacheReadTokens: 10000,
            outputTokens: 1500,
            estimatedCostUsd: null,
            reportedCostUsd: 3.25,
          }),
          baseRec({
            id: 'r-claude-overlap-imported',
            source: 'imported',
            startedAt: Date.parse('2026-12-10T10:01:00.000Z'),
            providerId: 'claude',
            accountId: 'sys-claude',
            accountNameSnapshot: 'Claude (System)',
            modelId: 'claude-sonnet-4',
            attemptKind: 'outside_cli',
            minionId: null,
            minionNameSnapshot: null,
            externalSessionId: 'sess-claude-overlap',
            uncachedInputTokens: 99000,
            outputTokens: 999,
            estimatedCostUsd: 99.0,
            reportedCostUsd: 50.0,
          }),
          baseRec({
            id: 'r-unknown-d6',
            startedAt: Date.parse('2026-12-09T14:00:00.000Z'),
            attemptKind: 'schedule_failover',
            attemptNumber: 2,
            externalSessionId: null,
            uncachedInputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            outputTokens: null,
            reasoningTokens: null,
            usageCoverage: 'unknown',
          }),
          baseRec({
            id: 'r-30d-remote',
            source: 'imported',
            computerId: 'macbook-pro',
            startedAt: Date.parse('2026-11-25T10:00:00.000Z'),
            providerId: 'opencode',
            accountId: 'sys-opencode',
            accountNameSnapshot: 'OpenCode (System)',
            modelId: 'opencode/deepseek-v4',
            attemptKind: 'outside_cli',
            minionId: null,
            minionNameSnapshot: null,
            externalSessionId: 'sess-oc-remote',
            uncachedInputTokens: 4000,
            outputTokens: 1000,
            reportedCostUsd: 4.0,
          }),
        ],
        consentByAccountId: {},
        quotaByAccountId: {
          'sys-codex': [
            {
              id: 'q-codex-local',
              computerId: 'local',
              providerId: 'codex',
              accountId: 'sys-codex',
              vendorAccountFingerprint: rawFp,
              planLabel: 'Plus',
              windowLabel: '5-hour window',
              usedPercent: 40,
              resetsAt: anchorMs + 3600_000,
              status: 'available',
              note: null,
              capturedAt: anchorMs - 600_000,
            },
            {
              id: 'q-codex-remote',
              computerId: 'macbook-pro',
              providerId: 'codex',
              accountId: 'sys-codex',
              vendorAccountFingerprint: rawFp,
              planLabel: 'Plus',
              windowLabel: '5-hour window',
              usedPercent: 62,
              resetsAt: anchorMs + 3600_000,
              status: 'available',
              note: null,
              capturedAt: anchorMs - 60_000,
            },
            {
              id: 'q-codex-expired',
              computerId: 'local',
              providerId: 'codex',
              accountId: 'sys-codex',
              vendorAccountFingerprint: rawFp,
              planLabel: 'Plus',
              windowLabel: 'Weekly limit',
              usedPercent: 85,
              resetsAt: anchorMs - 10_000,
              status: 'available',
              note: null,
              capturedAt: anchorMs - 60_000,
            },
          ],
          'sys-antigravity': [
            {
              id: 'q-ag-err',
              computerId: 'local',
              providerId: 'antigravity',
              accountId: 'sys-antigravity',
              vendorAccountFingerprint: null,
              planLabel: null,
              windowLabel: 'Account quota',
              usedPercent: null,
              resetsAt: null,
              status: 'error',
              note: 'Sign in to Antigravity to check remaining account quota.',
              capturedAt: anchorMs - 30_000,
            },
          ],
        },
        budgets: [],
        budgetAlerts: [],
      };
      localStorage.setItem(key, JSON.stringify(db));
    },
    { key: dbKey, anchorMs: ANCHOR_MS, sentinel: PRIVACY_SENTINEL, rawFp: RAW_FINGERPRINT },
  );
  await p.reload();
  await composer(p, 'Bramble').waitFor();
  await paint(p);
}

async function openUsageTab(p, tabName) {
  const tabs = usageMain(p).getByRole('tablist', { name: /Usage sections/i });
  await tabs.getByRole('tab', { name: tabName, exact: true }).click();
}

async function ensureSectionOpen(p, btnRegex) {
  const btn = usageMain(p).getByRole('button', { name: btnRegex }).first();
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await btn.click();
  }
}

async function journey(theme, width, height) {
  const p = await openPage(width, height, theme);
  await installFixedClock(p);
  p.setDefaultTimeout(12000);
  const check = (name, opts) => inspect(p, name && [name, theme, width].join('-'), opts);

  try {
    if (fixture) {
      await p.reload();
      await paint(p);
      await check('setup');

      // Open Usage on first-run: verify 3 tabs, no side rail, honest Unknown spend, zero numeric meters on Limits.
      await enter(usageBtn(p));
      await usageMain(p).waitFor();
      const tabs = usageMain(p).getByRole('tablist', { name: /Usage sections/i }).getByRole('tab');
      assert.deepEqual(
        (await tabs.allTextContents()).map((t) => t.trim()),
        ['Cost', 'Tokens', 'Limits'],
      );
      assert.equal(await usageMain(p).getByText('COMPUTERS').count(), 0);
      await openUsageTab(p, 'Limits');
      assert.equal(await usageMain(p).getByRole('meter').count(), 0, 'No meter for unknown first-run limits');
      await check();

      // Open Schedules with zero bots: verify no-bot hire path ("Hire a teammate first" -> Hire modal).
      await enter(schedulesBtn(p));
      await schedulesMain(p).waitFor();
      await schedulesMain(p).getByText('Hire a teammate first').waitFor();
      await schedulesMain(p).getByRole('button', { name: /Hire a minion/i }).click();
      await p.getByRole('dialog', { name: /Hire a minion/i }).waitFor();
      await p.keyboard.press('Escape');
      await p.getByRole('dialog', { name: /Hire a minion/i }).waitFor({ state: 'hidden' });
      await check();
      return;
    }

    await seed(p, 50, true, true);
    await seedB075Fixture(p);

    // -------------------------------------------------------------------------
    // 1. Chat (Bramble & Mochi) + Custom Picker (search, verified FREE, #variant, failure/repair, effort)
    // -------------------------------------------------------------------------
    await composer(p, 'Bramble').fill(DRAFT_TEXT);
    const sendBtn = button(p, 'Send message');
    await sendBtn.waitFor();
    const chatPickerBtn = p.getByRole('button', { name: 'AI account for Bramble' });
    await chatPickerBtn.waitFor();
    assert.equal(await p.locator('select[aria-label="AI account for Bramble"]').count(), 0);
    await check('chat-bramble');

    // Keyboard open -> initial focus in Search models -> popover inside viewport -> Escape closes ONLY picker & returns focus.
    await enter(chatPickerBtn);
    const picker = p.getByRole('dialog', { name: 'Choose AI account, model, and effort' });
    await picker.waitFor();
    await focusCheck(picker.getByRole('searchbox', { name: 'Search models' }));
    const popBox = await picker.boundingBox();
    assert.ok(
      popBox && popBox.x >= 8 && popBox.y >= 8 && popBox.x + popBox.width <= width - 8 && popBox.y + popBox.height <= height - 8,
      `Popover must clamp inside viewport (${width}x${height}): ${JSON.stringify(popBox)}`,
    );
    await p.keyboard.press('Escape');
    await picker.waitFor({ state: 'hidden' });
    await focusCheck(chatPickerBtn);

    // Open picker -> switch to OpenCode -> verify CLI version, no bogus FREE badge on "-free" name, search, explicit #variant & invalid variant error.
    await chatPickerBtn.click();
    await picker.waitFor();
    await picker.getByRole('button', { name: 'OpenCode (System)', exact: true }).click();
    await picker.getByText(/2\.5 \(OpenCode CLI\)/).waitFor();
    const searchInput = picker.getByRole('searchbox', { name: 'Search models' });
    await searchInput.fill('free');
    const unverifiedRow = picker.getByRole('radio', { name: /opencode\/deepseek-v4\.1-flash-free/i });
    await unverifiedRow.waitFor();
    assert.equal(
      await unverifiedRow.getByText('FREE', { exact: true }).count(),
      0,
      'Unverified model with -free in name must NOT receive FREE badge',
    );
    await searchInput.fill('big-pickle');
    const bigPickleRow = picker.getByRole('radio', { name: /opencode\/big-pickle/i });
    await bigPickleRow.waitFor();
    await bigPickleRow.click();
    await picker.getByRole('button', { name: 'Clear model search' }).click();
    await check('picker');

    // Test explicit OpenCode #variant locking + invalid #variant rejection.
    await picker.getByRole('button', { name: /Enter custom model ID/i }).click();
    const customInput = picker.getByRole('textbox', { name: 'Custom model ID' });
    await customInput.fill('opencode/big-pickle#max');
    await picker.getByRole('button', { name: 'Set', exact: true }).click();
    await picker.getByText(/Model already includes an explicit variant/i).waitFor();

    await picker.getByRole('button', { name: /Enter custom model ID/i }).click();
    await picker.getByRole('textbox', { name: 'Custom model ID' }).fill('opencode/big-pickle#max#extra');
    await picker.getByRole('button', { name: 'Set', exact: true }).click();
    await picker.getByRole('alert').waitFor();
    assert.match(await picker.getByRole('alert').innerText(), /variant separator|valid/i);

    // Account failure & repair banner on needs-attention account.
    await picker.getByRole('button', { name: 'Claude · Billing Sandbox', exact: true }).click();
    await picker.getByText(/needs repair|Sign in to finish/i).waitFor();
    assert.equal(await picker.getByRole('button', { name: 'Repair', exact: true }).count(), 1);

    // Select Codex (System) + custom model gpt-5 + High effort -> test failed save preserves draft & recovers on Retry!
    await picker.getByRole('button', { name: 'Codex (System)', exact: true }).click();
    await picker.getByRole('button', { name: /Enter custom model ID/i }).click();
    await picker.getByRole('textbox', { name: 'Custom model ID' }).fill('gpt-5');
    await picker.getByRole('button', { name: 'Set', exact: true }).click();
    await picker.getByRole('radiogroup', { name: 'Reasoning effort' }).getByRole('radio', { name: 'High', exact: true }).click();

    await p.evaluate(() => {
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        invoke: async () => {
          throw new Error('Account store busy — retry save.');
        },
      };
    });
    await picker.getByRole('button', { name: 'Apply', exact: true }).click();
    await picker.getByRole('alert').waitFor();
    assert.match(await picker.getByRole('alert').innerText(), /Account store busy/i);
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT);
    await p.evaluate(() => {
      delete window.isTauri;
      delete window.__TAURI_INTERNALS__;
    });
    await picker.getByRole('button', { name: 'Apply', exact: true }).click();
    await picker.waitFor({ state: 'hidden' });

    const triggerTitle = (await chatPickerBtn.getAttribute('title')) || '';
    assert.match(triggerTitle, /gpt-5/i);
    assert.match(triggerTitle, /High/i);
    if (width >= 1040) {
      assert.match(await chatPickerBtn.innerText(), /gpt-5/i);
      assert.match(await chatPickerBtn.innerText(), /High/i);
    }
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT);

    // Switch to Mochi chat -> verify Nothing OS chat + red Send + capture chat-mochi -> return to Bramble Main chat & check draft!
    await button(p, /^Mochi$/i).first().click();
    await composer(p, 'Mochi').waitFor();
    await check('chat-mochi');
    await button(p, /^Bramble(, needs approval)?$/i).first().click();
    await composer(p, 'Bramble').waitFor();
    const backToMain = p.getByRole('button', { name: 'Back to Main', exact: true });
    if (await backToMain.isVisible()) {
      await backToMain.click();
    }
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT);

    // -------------------------------------------------------------------------
    // 2. Hire Modal Step 3 Custom Picker & Red Create Agent CTA
    // -------------------------------------------------------------------------
    await button(p, /Hire a minion|Hire teammate|Hire/i).first().click();
    const hireDialog = p.getByRole('dialog', { name: /Hire a minion/i }).first();
    await hireDialog.waitFor();
    await hireDialog.getByRole('radio', { name: /Sales Executive/i }).first().click();
    await hireDialog.getByRole('button', { name: /Next/i }).click();
    await hireDialog.getByRole('textbox', { name: /Name/i }).fill('Northstar Regional Coordinator');
    await hireDialog.getByRole('button', { name: /Next/i }).click();

    const hirePickerBtn = hireDialog.getByRole('button', {
      name: 'AI account and model for Northstar Regional Coordinator',
    });
    await hirePickerBtn.waitFor();
    await hirePickerBtn.click();
    const hirePopover = p.getByRole('dialog', { name: 'Choose AI account, model, and effort' });
    await hirePopover.waitFor();
    // Escape closes ONLY nested picker while Hire modal stays open!
    await p.keyboard.press('Escape');
    await hirePopover.waitFor({ state: 'hidden' });
    assert.ok(await hireDialog.isVisible(), 'Escape inside Hire picker must keep Hire modal open');

    await hirePickerBtn.click();
    await hirePopover.waitFor();
    await hirePopover.getByRole('button', { name: 'Codex (System)', exact: true }).click();
    await hirePopover.getByRole('button', { name: /Enter custom model ID/i }).click();
    await hirePopover.getByRole('textbox', { name: 'Custom model ID' }).fill('gpt-5');
    await hirePopover.getByRole('button', { name: 'Set', exact: true }).click();
    await hirePopover.getByRole('radiogroup', { name: 'Reasoning effort' }).getByRole('radio', { name: 'Medium', exact: true }).click();
    await hirePopover.getByRole('button', { name: 'Apply', exact: true }).click();
    await hirePopover.waitFor({ state: 'hidden' });
    assert.match(await hirePickerBtn.innerText(), /Medium/i);
    await check('hire');

    // Back -> Next preserves staged choice inside Hire Step 3.
    await hireDialog.getByRole('button', { name: /Back/i }).click();
    await hireDialog.getByRole('button', { name: /Next/i }).click();
    assert.match(await hirePickerBtn.innerText(), /Medium/i);
    await p.keyboard.press('Escape');
    await hireDialog.waitFor({ state: 'hidden' });

    // -------------------------------------------------------------------------
    // 3. Profile Primary & Backup Pickers
    // -------------------------------------------------------------------------
    await button(p, 'Open Bramble profile').click();
    const profilePrimaryBtn = p.getByRole('button', { name: 'AI account and model for Bramble', exact: true });
    await profilePrimaryBtn.waitFor();
    assert.match(await profilePrimaryBtn.innerText(), /High/i);

    const profileBackupBtn = p.getByRole('button', {
      name: 'Backup AI account and model for Bramble',
      exact: true,
    });
    await profileBackupBtn.click();
    const backupPopover = p.getByRole('dialog', { name: 'Choose backup AI account and model' });
    await backupPopover.waitFor();
    assert.equal(
      await backupPopover.getByRole('radiogroup', { name: 'Reasoning effort' }).count(),
      0,
      'Backup picker must NOT offer Reasoning effort overrides',
    );
    await backupPopover.getByRole('button', { name: 'OpenCode (System)', exact: true }).click();
    await backupPopover.getByRole('button', { name: 'Apply', exact: true }).click();
    await backupPopover.waitFor({ state: 'hidden' });
    await check('profile');
    await button(p, /Back to chat/i).click();
    await composer(p, 'Bramble').waitFor();

    // -------------------------------------------------------------------------
    // 4. 3-Tab Usage (Cost | Tokens | Limits), Provider Trends, Ledger, History Removal, Limits & Briefing Return
    // -------------------------------------------------------------------------
    await enter(usageBtn(p));
    await usageMain(p).waitFor();
    await usageMain(p).getByRole('figure', { name: /Daily usage trend/i }).waitFor();

    // Verify no old side rail & strict 3-tab tablist with keyboard roving focus.
    assert.equal(await usageMain(p).getByText('COMPUTERS').count(), 0);
    const usageTablist = usageMain(p).getByRole('tablist', { name: /Usage sections/i });
    const usageTabs = usageTablist.getByRole('tab');
    assert.deepEqual(
      (await usageTabs.allTextContents()).map((t) => t.trim()),
      ['Cost', 'Tokens', 'Limits'],
    );
    assert.equal(await usageTablist.getByRole('tab', { name: 'Tokens', exact: true }).getAttribute('aria-selected'), 'true');
    await usageTablist.getByRole('tab', { name: 'Tokens', exact: true }).focus();
    await p.keyboard.press('ArrowRight');
    await focusCheck(usageTablist.getByRole('tab', { name: 'Limits', exact: true }));
    await p.keyboard.press('Home');
    await focusCheck(usageTablist.getByRole('tab', { name: 'Cost', exact: true }));
    await p.keyboard.press('ArrowRight');
    await focusCheck(usageTablist.getByRole('tab', { name: 'Tokens', exact: true }));

    // Verify multi-series provider trend paths & 5-cell summary strip on Tokens tab.
    const trendFig = usageMain(p).getByRole('figure', { name: /Daily usage trend/i });
    assert.ok((await trendFig.locator('svg path').count()) >= 3, 'Expected multi-series provider trend lines');
    for (const heading of [
      'Processed tokens',
      'Cached input',
      'Uncached input',
      'Output',
      'Cache savings (est. USD)',
    ]) {
      assert.ok(
        (await usageMain(p).getByText(heading, { exact: true }).count()) >= 1,
        `Missing summary metric: ${heading}`,
      );
    }
    await usageMain(p).evaluate((el) => {
      const s = el.querySelector('.mbots-scroll');
      if (s) s.scrollTop = 0;
    });
    await check('usage-tokens');

    // Keyboard chart navigation + HTML Daily values table equivalence + Escape clears day without leaving Usage.
    const listbox = trendFig.getByRole('listbox', { name: /Inspect daily usage/i });
    await listbox.focus();
    await p.keyboard.press('End');
    await p.keyboard.press('Enter');
    await usageMain(p).getByRole('button', { name: /Remove day:/i }).waitFor();
    await p.keyboard.press('Escape');
    await usageMain(p).getByRole('button', { name: /Remove day:/i }).waitFor({ state: 'hidden' });
    assert.ok(await usageMain(p).isVisible(), 'Escape on active day must stay inside Usage');

    const tableSummary = trendFig.locator('summary', { hasText: /Daily values table/i });
    await tableSummary.click();
    await trendFig.getByRole('columnheader', { name: /Estimated USD/i }).waitFor();
    await trendFig.getByRole('columnheader', { name: /Reported USD/i }).waitFor();
    await trendFig.getByRole('columnheader', { name: 'Coverage', exact: true }).waitFor();
    await tableSummary.click();

    // Cost tab: separate Estimated USD & Reported USD (including $0.00 preserved on Reported basis!).
    await openUsageTab(p, 'Cost');
    const totalsRegion = usageMain(p).getByRole('region', { name: 'Usage totals' });
    const totalsText = await totalsRegion.innerText();
    assert.ok(totalsText.includes('$40.00'), `Expected $40.00 estimated USD: ${totalsText}`);
    assert.ok(totalsText.includes('$4.75'), `Expected $4.75 reported USD: ${totalsText}`);
    await totalsRegion.getByRole('button', { name: 'Reported', exact: true }).click();
    const reportedTotalsText = await totalsRegion.innerText();
    assert.ok(
      reportedTotalsText.includes('$0.00'),
      `Expected $0.00 preserved for OpenCode reported cost: ${reportedTotalsText}`,
    );
    await totalsRegion.getByRole('button', { name: 'Estimated', exact: true }).click();
    await usageMain(p).evaluate((el) => {
      const s = el.querySelector('.mbots-scroll');
      if (s) s.scrollTop = 0;
    });
    await check('usage-cost');

    // Filtered drill-down auto-expands Activity ledger.
    await openUsageTab(p, 'Tokens');
    await usageMain(p).getByRole('button', { name: '90 days', exact: true }).click();
    const breakdown = usageMain(p).getByRole('region', { name: 'Usage breakdown' });
    await breakdown.getByRole('tab', { name: 'Bot', exact: true }).click();
    await breakdown.getByRole('button', { name: /Bramble/i }).first().click();
    await usageMain(p).getByRole('button', { name: /Remove Bot: Bramble/i }).waitFor();
    const ledgerRegion = usageMain(p).getByRole('region', { name: 'Activity ledger' });
    await ledgerRegion.waitFor();
    assert.equal(await ledgerRegion.locator('article').count(), 3);
    await ledgerRegion.scrollIntoViewIfNeeded();
    await check('usage-ledger');
    await usageMain(p).getByRole('button', { name: 'Clear all filters', exact: true }).click();
    await usageMain(p).getByRole('button', { name: '7 days', exact: true }).click();

    // Limits tab: range buttons hidden, applicable filters only, shared verified collapse, LED meters ONLY for finite known values!
    await openUsageTab(p, 'Limits');
    assert.equal(await usageMain(p).getByRole('button', { name: 'Past 24h', exact: true }).count(), 0);
    const limitsRegion = usageMain(p).getByRole('region', { name: 'Subscription limits' });
    await limitsRegion.getByText(/Shared subscription across 2 accounts/i).first().waitFor();
    await limitsRegion.getByText(/62% used/i).waitFor();
    await limitsRegion.getByText('Expired', { exact: true }).waitFor();
    await limitsRegion.getByText(/Sign in to Antigravity/i).waitFor();
    // Exactly ONE finite known quota window (Codex 5-hour window 38% left); Expired & Antigravity error have NO role="meter"!
    const limitMeters = limitsRegion.getByRole('meter');
    assert.equal(await limitMeters.count(), 1, 'Only finite available quota windows may expose role="meter"');
    assert.equal(await limitMeters.first().getAttribute('aria-valuenow'), '38');
    await usageMain(p).evaluate((el) => {
      const s = el.querySelector('.mbots-scroll');
      if (s) s.scrollTop = 0;
    });
    await check('usage-limits');

    // Owner checkpoint budget ($50 @ 80% = $40.00 -> crosses $40.00 cleanly) -> warning banner -> Morning Briefing -> Return & Dismiss!
    await usageMain(p).getByRole('button', { name: /Add budget/i }).click();
    await dialog(p).waitFor();
    await dialog(p).getByLabel(/Budget limit \(USD\)/i).fill('50');
    await dialog(p).getByLabel(/Warn at \(%\)/i).fill('80');
    await dialog(p).getByRole('button', { name: /Save budget/i }).click();
    await dialog(p).waitFor({ state: 'hidden' });

    const warningBanner = usageMain(p).getByRole('status');
    await warningBanner.waitFor();
    assert.match(await warningBanner.innerText(), /1 budget warning/i);
    await usageMain(p).evaluate((el) => {
      const s = el.querySelector('.mbots-scroll');
      if (s) s.scrollTop = 0;
    });
    await check('usage-warning');

    // Morning Briefing handoff -> Review in Usage -> lands on Limits tab & focuses budgets -> Dismiss -> Escape returns to Briefing!
    await enter(briefingBtn(p));
    await briefingMain(p).waitFor();
    const reviewInUsage = briefingMain(p).getByRole('button', { name: /Review in Usage/i });
    await reviewInUsage.waitFor();
    await reviewInUsage.scrollIntoViewIfNeeded();
    await check('briefing');

    await reviewInUsage.click();
    await usageMain(p).waitFor();
    await usageMain(p).getByRole('region', { name: 'Budgets and warnings' }).waitFor();
    assert.equal(
      await usageTablist.getByRole('tab', { name: 'Limits', exact: true }).getAttribute('aria-selected'),
      'true',
    );
    await usageMain(p).getByRole('status').getByRole('button', { name: /Dismiss warning/i }).click();
    await usageMain(p).getByRole('status').waitFor({ state: 'hidden' });
    await p.keyboard.press('Escape');
    await briefingMain(p).waitFor();
    await focusCheck(briefingMain(p).locator('[data-briefing-heading="true"]'));

    // Outside history: return to Usage Tokens -> allow -> import twice (0 duplicates) -> turn off -> remove -> local M Bots records untouched.
    await enter(usageBtn(p));
    await usageMain(p).waitFor();
    await openUsageTab(p, 'Tokens');
    const beforeMbotsIds = (await readDb(p)).usageState.records
      .filter((r) => r.source === 'mbots')
      .map((r) => r.id)
      .sort();
    await ensureSectionOpen(p, /Outside history/i);
    await usageMain(p).getByRole('button', { name: /Allow outside history for Codex \(System\)/i }).click();
    const importBtn = usageMain(p).getByRole('button', { name: /Import outside history for Codex \(System\)/i });
    await importBtn.waitFor();
    await importBtn.click();
    await usageMain(p).getByText(/Imported 2 · skipped/i).waitFor();
    await importBtn.click();
    await usageMain(p).getByText(/Imported 0 · skipped/i).waitFor();
    await usageMain(p).getByRole('button', { name: /Turn off outside history for Codex \(System\)/i }).click();
    await usageMain(p).getByRole('button', { name: /Remove imported history for Codex \(System\)/i }).click();
    await dialog(p).waitFor();
    await dialog(p).getByRole('button', { name: /Remove imported records/i }).click();
    await dialog(p).waitFor({ state: 'hidden' });
    const afterMbotsIds = (await readDb(p)).usageState.records
      .filter((r) => r.source === 'mbots')
      .map((r) => r.id)
      .sort();
    assert.deepEqual(afterMbotsIds, beforeMbotsIds, 'Local M Bots records must survive outside history removal');

    // Return to Team and verify Bramble's original unsent draft survived the entire Usage + Briefing round-trip.
    await enter(teamBtn(p));
    await composer(p, 'Bramble').waitFor();
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT);

    // -------------------------------------------------------------------------
    // 5. Schedules: All/Active/Paused pills, Red + New automation, Six Mini-Flow Starters & Prefilled Editor
    // -------------------------------------------------------------------------
    await enter(schedulesBtn(p));
    await schedulesMain(p).waitFor();
    const filterGroup = schedulesMain(p).getByRole('group', { name: 'Filter schedules' });
    await filterGroup.waitFor();
    await schedulesMain(p).getByRole('button', { name: 'New automation', exact: true }).waitFor();

    const expectedStarters = [
      { id: 'morning-cash-check', name: 'Morning cash & invoice check', trigger: 'click' },
      { id: 'daily-sales-followup', name: 'Daily sales pipeline digest', trigger: 'Enter' },
      { id: 'weekly-portal-check', name: 'Weekly supplier portal check', trigger: 'Space' },
      { id: 'friday-exec-recap', name: 'Weekly executive summary', trigger: 'click' },
      { id: 'support-inbox-triage', name: 'Support inbox triage', trigger: 'Enter' },
      { id: 'weekly-content-draft', name: 'Weekly content draft', trigger: 'Space' },
    ];
    assert.equal(await schedulesMain(p).locator('[data-starter-card]').count(), 6);
    await schedulesMain(p).evaluate((el) => {
      const s = el.querySelector('.mbots-scroll');
      if (s) s.scrollTop = 0;
    });
    await check('schedules');

    for (const starter of expectedStarters) {
      const card = schedulesMain(p).locator(`[data-starter-card="${starter.id}"]`);
      await card.waitFor();
      // Decorative flow diagram must be aria-hidden="true".
      assert.equal(await card.locator('[aria-hidden="true"]').first().count(), 1);
      if (starter.trigger === 'click') {
        await card.click();
      } else {
        await card.focus();
        await p.keyboard.press(starter.trigger);
      }
      const editor = p.getByRole('dialog', { name: /Schedule an automation/i });
      await editor.waitFor();
      assert.equal(await editor.getByLabel(/Automation name/i).inputValue(), starter.name);
      if (starter.id === 'support-inbox-triage') {
        await check('schedule-editor');
      }
      await p.keyboard.press('Escape');
      await editor.waitFor({ state: 'hidden' });
      assert.equal((await readDb(p)).automations.length, 0, 'Escape on starter must create nothing');
    }

    // Deliberately save Support inbox triage, test Active/Paused filter pills, then delete cleanly.
    await schedulesMain(p).locator('[data-starter-card="support-inbox-triage"]').click();
    const editor = p.getByRole('dialog', { name: /Schedule an automation/i });
    await editor.waitFor();
    await editor.getByRole('button', { name: /Save schedule/i }).click();
    await editor.waitFor({ state: 'hidden' });
    await filterGroup.getByRole('button', { name: /Active 1/i }).waitFor();
    await schedulesMain(p).getByRole('button', { name: 'Pause', exact: true }).first().click();
    await filterGroup.getByRole('button', { name: /Paused 1/i }).click();
    await schedulesMain(p).getByRole('button', { name: 'Resume', exact: true }).first().waitFor();
    await schedulesMain(p).getByRole('button', { name: 'Delete Support inbox triage', exact: true }).click();
    await schedulesMain(p).getByRole('button', { name: 'Delete', exact: true }).click();
    await filterGroup.getByRole('button', { name: /All 0/i }).waitFor();

    // -------------------------------------------------------------------------
    // 6. Connected Apps with Red + Add custom
    // -------------------------------------------------------------------------
    await enter(appsBtn(p));
    await appsMain(p).waitFor();
    await appsMain(p).getByRole('button', { name: /\+ Add custom/i }).waitFor();
    await check('apps');

    // -------------------------------------------------------------------------
    // 7. 125% Effective Viewport Check (880x576 = 1100x720 at 125% zoom) on Chat & Usage (Tokens + Limits)
    // -------------------------------------------------------------------------
    if (width === 1100) {
      const checkEffectiveZoomLayout = async (surfaceLabel) => {
        await paint(p);
        const zoomProblems = await p.evaluate((label) => {
          const probs = [];
          if (document.documentElement.scrollWidth > window.innerWidth + 2) {
            probs.push(
              `${label}: horizontal overflow (${document.documentElement.scrollWidth} > ${window.innerWidth})`,
            );
          }
          for (const btn of document.querySelectorAll('button')) {
            if (!btn.checkVisibility({ visibilityProperty: true }) || !btn.clientWidth) continue;
            const rect = btn.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const desc = (btn.getAttribute('aria-label') || btn.innerText || '').trim().slice(0, 48);
            if (rect.left < -2 || rect.right > window.innerWidth + 2) {
              probs.push(`${label}: button outside 880px viewport (${Math.round(rect.left)}..${Math.round(rect.right)}): ${desc}`);
            }
            const style = getComputedStyle(btn);
            if (btn.scrollWidth > btn.clientWidth + 2 && !['auto', 'scroll'].includes(style.overflowX)) {
              probs.push(`${label}: clipped button content (${btn.scrollWidth} > ${btn.clientWidth}): ${desc}`);
            }
            // Check horizontal clipping by ancestors that use overflow-x: hidden/clip.
            let anc = btn.parentElement;
            while (anc && anc !== document.documentElement) {
              const ancStyle = getComputedStyle(anc);
              if (ancStyle.overflowX === 'hidden' || ancStyle.overflowX === 'clip') {
                const ancRect = anc.getBoundingClientRect();
                if (ancRect.width > 0 && (rect.left < ancRect.left - 2 || rect.right > ancRect.right + 2)) {
                  probs.push(
                    `${label}: button clipped by ancestor (${Math.round(rect.left)}..${Math.round(rect.right)} vs ${Math.round(ancRect.left)}..${Math.round(ancRect.right)}): ${desc}`,
                  );
                  break;
                }
              }
              anc = anc.parentElement;
            }
          }
          return probs;
        }, surfaceLabel);
        assert.deepEqual(zoomProblems, [], `125% effective viewport (880x576) check failed on ${surfaceLabel}`);
        assert.deepEqual(errors, [], `125% effective viewport (880x576) produced page errors on ${surfaceLabel}`);
      };

      await p.setViewportSize({ width: 880, height: 576 });
      try {
        await enter(teamBtn(p));
        await composer(p, 'Bramble').waitFor();
        await checkEffectiveZoomLayout('Chat (Bramble)');

        await enter(usageBtn(p));
        await usageMain(p).waitFor();
        const tablist = usageMain(p).getByRole('tablist', { name: /Usage sections/i });
        await tablist.getByRole('tab', { name: 'Tokens', exact: true }).click();
        await usageMain(p).getByRole('figure', { name: /Daily usage trend/i }).waitFor();
        await checkEffectiveZoomLayout('Usage · Tokens');

        await tablist.getByRole('tab', { name: 'Limits', exact: true }).click();
        await usageMain(p).getByRole('heading', { name: 'Subscription limits' }).waitFor();
        await checkEffectiveZoomLayout('Usage · Limits');
      } finally {
        await p.setViewportSize({ width, height });
        await paint(p);
      }
    }
  } finally {
    await p.close();
  }
}

async function verifyGalleryHtml() {
  const galleryHtml = path.join(bucketDir, 'index.html');
  if (!existsSync(galleryHtml)) return;
  const requiredShots = [
    'chat-bramble',
    'chat-mochi',
    'picker',
    'hire',
    'profile',
    'usage-tokens',
    'usage-cost',
    'usage-ledger',
    'usage-limits',
    'usage-warning',
    'briefing',
    'schedules',
    'schedule-editor',
    'apps',
    'setup',
  ];
  const allPresent = requiredShots.every((s) =>
    ['dark', 'light'].every((t) =>
      [1100, 760].every((w) => existsSync(path.join(shots, `${s}-${t}-${w}.png`))),
    ),
  );
  if (!allPresent) return;

  for (const w of [320, 520, 760, 1100]) {
    const p = await offlinePage(w, 640, 'dark', path.resolve(bucketDir));
    try {
      await paint(p);
      const report = await p.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('#stage img'));
        const broken = imgs
          .filter((img) => !img.complete || img.naturalWidth === 0)
          .map((img) => img.id);
        const overflow = document.documentElement.scrollWidth > innerWidth + 1;
        return {
          total: imgs.length,
          broken,
          overflow,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth,
          caption: document.getElementById('caption')?.textContent?.trim() || '',
        };
      });
      assert.equal(report.total, requiredShots.length * 4, `Gallery image count mismatch at ${w}px`);
      assert.deepEqual(report.broken, [], `Broken gallery images at ${w}px: ${report.broken.join(', ')}`);
      assert.equal(
        report.overflow,
        false,
        `Gallery horizontal overflow at ${w}px (${report.scrollWidth} > ${report.innerWidth})`,
      );
      assert.ok(report.caption.length > 20, `Gallery caption missing at ${w}px`);
      // Keyboard ArrowRight changes scene & caption.
      const beforeCaption = report.caption;
      await p.locator('#stage').focus();
      await p.keyboard.press('ArrowRight');
      await paint(p);
      const afterCaption = await p.locator('#caption').textContent();
      assert.notEqual(afterCaption, beforeCaption, `Keyboard navigation did not advance gallery at ${w}px`);
    } finally {
      await p.close();
    }
  }
  console.log('B.07.5 gallery verified at 320, 520, 760, and 1100 px (all 60 images loaded, zero overflow).');
}

try {
  if (!fixture) {
    const chunkSizes = verifyBuildChunks();
    console.log('B.07.5 Vite chunk sizes (bytes):', JSON.stringify(chunkSizes));
    await verifyInitialLazyAssets();
  }
  for (const theme of ['dark', 'light']) {
    for (const [width, height] of [
      [1100, 720],
      [760, 520],
    ]) {
      await journey(theme, width, height);
    }
  }
  if (capture) {
    await verifyGalleryHtml();
  }
  console.log(`B.07.5 ${fixture ? 'no-provider' : 'walkthrough'} passed: ${checks} checks.`);
} finally {
  await closeBrowser();
}
