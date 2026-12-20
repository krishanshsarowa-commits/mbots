// Offline acceptance walkthrough for B.07 Usage dashboard, budgets and alerts.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  button,
  capture,
  closeBrowser,
  dbKey,
  errors,
  fixture,
  openPage,
  paint,
  seed,
  textBox,
} from '../desktop-fixture.mjs';

const shots = fileURLToPath(new URL('captures/', import.meta.url));
if (capture) mkdirSync(shots, { recursive: true });

const ANCHOR_MS = Date.parse('2026-12-15T11:59:59.999Z');
const PRIVACY_SENTINEL = 'PRIVATE_PROMPT_SENTINEL_B07_NEVER_LEAK';
const RAW_FINGERPRINT = 'sha256:' + 'a'.repeat(64);
const DRAFT_TEXT = 'Hold this Q4 partner proposal while reviewing usage & briefing.';

const usageBtn = (p) => button(p, /Usage — Open Usage and History/i).first();
const briefingBtn = (p) => button(p, /Briefing — Open Morning Briefing/i).first();
const teamBtn = (p) => button(p, /^Team$/).first();
const usageMain = (p) => p.getByRole('main', { name: 'Usage' });
const briefingMain = (p) => p.getByRole('main', { name: /Morning Business Briefing/i });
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
              ? reject(new Error('Focus landed on ' + (document.activeElement?.outerHTML || 'null').slice(0, 140)))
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

let checks = 0;
async function inspect(p, name) {
  await p.mouse.move(0, 0);
  const toast = button(p, 'Dismiss notification');
  while (await toast.count()) await toast.first().click();
  await paint(p);
  const issues = await p.evaluate(({ sentinel, rawFp }) => {
    const problems = [];
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      problems.push('Check motion preference');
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
    const main = document.querySelector('main[aria-label="Usage"]');
    if (main) {
      const text = main.innerText || '';
      if (text.includes(sentinel)) problems.push('Privacy sentinel leaked in Usage');
      if (text.includes(rawFp)) problems.push('Raw vendor fingerprint leaked in Usage');
      if (/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|mbots\.db/.test(text)) {
        problems.push('Internal filename leaked in Usage');
      }
      const statusRegions = main.querySelectorAll('[role="status"]');
      if (statusRegions.length > 1) {
        problems.push(`Duplicate status regions (${statusRegions.length})`);
      }
    }
    for (const el of document.querySelectorAll(
      'main,nav,aside,[role=dialog],button,[role=radiogroup],article,[role=region]',
    )) {
      if (!el.checkVisibility({ visibilityProperty: true }) || !el.clientWidth) continue;
      const label =
        el.getAttribute('aria-label') || el.title || el.innerText || el.getAttribute('aria-labelledby');
      if (el.matches('button') && !label?.trim()) problems.push('Unnamed button');
      if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'auto') {
        problems.push('Clipped ' + (label || el.tagName).slice(0, 55));
      }
      if (el.matches('main,nav,[role=dialog]')) {
        const r = el.getBoundingClientRect();
        if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) {
          problems.push(el.tagName + ' outside viewport');
        }
      }
    }
    return problems;
  }, { sentinel: PRIVACY_SENTINEL, rawFp: RAW_FINGERPRINT });
  if (name && capture) {
    await p.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
  }
  assert.deepEqual(issues, [], name);
  assert.deepEqual(errors, []);
  checks++;
}

async function seedB07Fixture(p) {
  await p.evaluate(
    ({ key, anchorMs, sentinel, rawFp }) => {
      const db = JSON.parse(localStorage.getItem(key));
      const sales = db.minions.find((m) => m.name === 'Bramble');
      const ops = db.minions.find((m) => m.name === 'Mochi');
      if (!sales || !ops) throw new Error('Seeded bots missing');

      // Put the privacy sentinel inside an unrelated chat message so we prove Usage never surfaces chat content.
      db.messagesByThreadId['main-0'] = [
        {
          id: 'msg-sentinel',
          role: 'user',
          content: sentinel,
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
        minionId: sales.id,
        minionNameSnapshot: sales.name,
        threadId: 'main-0',
        channelId: null,
        automationRunId: null,
        externalSessionId: null,
        dedupKey: null,
        uncachedInputTokens: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 50,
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

      // Reconciled numeric fixture including measured, partial (+ inferred session), unknown, failover, overlap, remote computer, and outside-window rows:
      // 24h: M Bots 2, Imported 0 | 300 tok (1m, 1u) | $3.00 est, $0.80 rep
      // 7d:  M Bots 4, Imported 0, 1 overlap excluded | 750 tok (2m, 1p, 1u), 3 sessions (1 inferred) | $6.00 est, $0.80 rep
      // 30d: M Bots 4, Imported 1 (1 session), 1 overlap excluded | 1,150 tok | $6.00 est, $4.80 rep
      // 90d: M Bots 5, Imported 1 (1 session), 1 overlap excluded | 1,650 tok | $11.00 est, $4.80 rep
      db.usageState = {
        records: [
          baseRec({
            id: 'r-24h-measured',
            startedAt: Date.parse('2026-12-15T09:00:00.000Z'),
            externalSessionId: 'sess-24h',
            uncachedInputTokens: 100,
            cacheReadTokens: 150,
            outputTokens: 50,
            estimatedCostUsd: 3.0,
            reportedCostUsd: 0.8,
          }),
          baseRec({
            id: 'r-24h-unknown',
            startedAt: Date.parse('2026-12-14T18:00:00.000Z'),
            attemptKind: 'schedule_failover',
            attemptNumber: 2,
            externalSessionId: 'sess-24h',
            uncachedInputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            outputTokens: null,
            reasoningTokens: null,
            usageCoverage: 'unknown',
          }),
          baseRec({
            id: 'r-7d-partial',
            startedAt: Date.parse('2026-12-11T10:00:00.000Z'),
            externalSessionId: null, // inferred session!
            uncachedInputTokens: 150,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            outputTokens: null,
            reasoningTokens: null,
            usageCoverage: 'partial',
          }),
          baseRec({
            id: 'r-7d-claude',
            startedAt: Date.parse('2026-12-10T10:00:00.000Z'),
            providerId: 'claude',
            accountId: 'sys-claude',
            accountNameSnapshot: 'Claude (System)',
            modelId: 'claude-sonnet-4',
            minionId: ops.id,
            minionNameSnapshot: ops.name,
            externalSessionId: 'sess-overlap',
            uncachedInputTokens: 200,
            outputTokens: 100,
            estimatedCostUsd: 3.0,
          }),
          baseRec({
            id: 'r-7d-overlap',
            source: 'imported',
            startedAt: Date.parse('2026-12-10T10:01:00.000Z'),
            providerId: 'claude',
            accountId: 'sys-claude',
            accountNameSnapshot: 'Claude (System)',
            modelId: 'claude-sonnet-4',
            attemptKind: 'outside_cli',
            minionId: null,
            minionNameSnapshot: null,
            externalSessionId: 'sess-overlap',
            uncachedInputTokens: 900,
            outputTokens: 99,
            estimatedCostUsd: 99.0,
            reportedCostUsd: 50.0,
          }),
          baseRec({
            id: 'r-30d-opencode',
            source: 'imported',
            computerId: 'macbook-pro',
            startedAt: Date.parse('2026-11-25T10:00:00.000Z'),
            providerId: 'opencode',
            accountId: 'sys-opencode',
            accountNameSnapshot: 'OpenCode (System)',
            modelId: null,
            attemptKind: 'outside_cli',
            minionId: null,
            minionNameSnapshot: null,
            externalSessionId: 'sess-oc-1',
            uncachedInputTokens: 200,
            outputTokens: 100,
            reasoningTokens: 100,
            reportedCostUsd: 4.0,
          }),
          baseRec({
            id: 'r-90d-codex',
            startedAt: Date.parse('2026-10-01T10:00:00.000Z'),
            externalSessionId: 'sess-90d',
            uncachedInputTokens: 300,
            outputTokens: 200,
            estimatedCostUsd: 5.0,
          }),
          baseRec({
            id: 'r-outside-90d',
            startedAt: Date.parse('2026-09-10T10:00:00.000Z'),
            uncachedInputTokens: 9000,
            outputTokens: 100,
            estimatedCostUsd: 500.0,
          }),
          baseRec({
            id: 'r-exclusive-end',
            startedAt: anchorMs + 1,
            uncachedInputTokens: 8000,
            outputTokens: 100,
            estimatedCostUsd: 777.0,
          }),
        ],
        consentByAccountId: {},
        quotaByAccountId: {
          'sys-codex': [
            {
              id: 'q-local-old',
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
              id: 'q-remote-new',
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
              id: 'q-expired',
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
  await textBox(p, 'Message Bramble').waitFor();
  await paint(p);
}

async function scrollUsageTo(p, locator) {
  await locator.scrollIntoViewIfNeeded();
  await paint(p);
}

async function ensureSectionOpen(p, btnRegex) {
  const btn = usageMain(p).getByRole('button', { name: btnRegex }).first();
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await btn.click();
  }
}

async function openUsageTab(p, tabName) {
  const tabs = usageMain(p).getByRole('tablist', { name: /Usage sections/i });
  await tabs.getByRole('tab', { name: tabName, exact: true }).click();
}

async function ledgerRowCount(p) {
  await ensureSectionOpen(p, /Activity ledger/i);
  const region = usageMain(p).getByRole('region', { name: 'Activity ledger' });
  await region.getByText('Loading usage records…').waitFor({ state: 'hidden' });
  return region.locator('article').count();
}

async function journey(theme, width, height) {
  const p = await openPage(width, height, theme);
  await installFixedClock(p);
  p.setDefaultTimeout(12000);
  const check = (name) => inspect(p, name && [name, theme, width].join('-'));
  try {
    if (fixture) {
      await p.reload();
      await enter(usageBtn(p));
      await usageMain(p).waitFor();
      await usageMain(p).getByRole('figure', { name: /Daily usage trend/i }).waitFor();
      await ensureSectionOpen(p, /Activity ledger/i);
      await usageMain(p).getByText('No usage records yet').waitFor();
      await check('setup');

      // 1. Verify recoverable inline validation on invalid budget input (on Limits tab).
      await openUsageTab(p, 'Limits');
      await usageMain(p).getByRole('button', { name: /Add budget/i }).click();
      await dialog(p).waitFor();
      await dialog(p).getByLabel(/Budget limit \(USD\)/i).fill('0');
      await dialog(p).getByRole('button', { name: /Save budget/i }).click();
      await dialog(p).getByRole('alert').waitFor();
      await dialog(p).getByRole('button', { name: /Cancel/i }).click();
      await dialog(p).waitFor({ state: 'hidden' });

      // 2. Verify a genuine recoverable read failure + Retry recovery!
      await openUsageTab(p, 'Tokens');
      await p.evaluate(() => {
        window.isTauri = true;
        window.__TAURI_INTERNALS__ = {
          invoke: async () => {
            throw new Error('Usage database temporarily busy.');
          },
        };
      });
      await usageMain(p).getByRole('button', { name: 'Past 24h', exact: true }).click();
      const alertBox = usageMain(p).getByRole('alert');
      await alertBox.waitFor();
      assert.match(await alertBox.innerText(), /Usage database temporarily busy/i);
      await p.evaluate(() => {
        delete window.isTauri;
        delete window.__TAURI_INTERNALS__;
      });
      await alertBox.getByRole('button', { name: /^Retry$/i }).click();
      await alertBox.waitFor({ state: 'hidden' });
      await check();
      return;
    }

    await seed(p, 50, true, true);
    await seedB07Fixture(p);

    // Leave an unsent draft in Bramble's composer before opening Usage.
    await composer(p, 'Bramble').fill(DRAFT_TEXT);
    await enter(usageBtn(p));
    await usageMain(p).waitFor();
    await usageMain(p).getByRole('figure', { name: /Daily usage trend/i }).waitFor();

    // 1. Assert exact reconciled values including partial coverage + inferred session across ALL FOUR ranges.
    const totals = usageMain(p).getByRole('region', { name: 'Usage totals' });
    await totals.getByText('M Bots 4 · Imported 0', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();
    const text7d = await usageMain(p).innerText();
    assert.ok(text7d.includes('750'), `Expected 750 tokens in 7d: ${text7d}`);
    assert.ok(text7d.includes('2 measured, 1 partial, 1 unknown'), `Expected partial/unknown disclosure in 7d: ${text7d}`);
    assert.ok(text7d.includes('3 sessions (1 inferred)'), `Expected inferred session disclosure in 7d: ${text7d}`);
    assert.ok(text7d.includes('1 overlap excluded'), `Expected overlap disclosure in 7d: ${text7d}`);
    await openUsageTab(p, 'Cost');
    const cost7d = await totals.innerText();
    assert.ok(cost7d.includes('$6.00'), `Expected $6.00 est in 7d: ${cost7d}`);
    assert.ok(cost7d.includes('$0.80'), `Expected $0.80 rep in 7d: ${cost7d}`);
    await openUsageTab(p, 'Tokens');
    await usageMain(p).evaluate((el) => {
      const s = el.querySelector('.mbots-scroll');
      if (s) s.scrollTop = 0;
    });
    await check('overview');

    await usageMain(p).getByRole('button', { name: 'Past 24h', exact: true }).click();
    await totals.getByText('M Bots 2 · Imported 0').waitFor();
    assert.ok((await totals.innerText()).includes('300'));
    await openUsageTab(p, 'Cost');
    const cost24h = await totals.innerText();
    assert.ok(cost24h.includes('$3.00'));
    assert.ok(cost24h.includes('$0.80'));
    await openUsageTab(p, 'Tokens');

    await usageMain(p).getByRole('button', { name: '30 days', exact: true }).click();
    await totals.getByText('M Bots 4 · Imported 1 (1 session)', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();
    assert.ok((await totals.innerText()).includes('1,150'));
    await openUsageTab(p, 'Cost');
    const cost30d = await totals.innerText();
    assert.ok(cost30d.includes('$6.00'));
    assert.ok(cost30d.includes('$4.80'));
    await openUsageTab(p, 'Tokens');

    await usageMain(p).getByRole('button', { name: '90 days', exact: true }).click();
    await totals.getByText('M Bots 5 · Imported 1 (1 session)', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();
    assert.ok((await totals.innerText()).includes('1,650'));
    assert.equal(await ledgerRowCount(p), 6);

    // 2. Switch to Cost tab on 90 days -> verify separate Estimated/Reported USD & zero overflow.
    await openUsageTab(p, 'Cost');
    const cost90d = await totals.innerText();
    assert.ok(cost90d.includes('$11.00'));
    assert.ok(cost90d.includes('$4.80'));
    await usageMain(p).getByText('Estimated USD').first().waitFor();
    await usageMain(p).getByText('Reported USD').first().waitFor();
    await scrollUsageTo(p, usageMain(p).getByRole('figure', { name: /Daily usage trend/i }));
    await check('cost');

    // Keyboard chart navigation + HTML Daily values table + Coverage column + Escape clears active day without leaving Usage.
    const trendFig = usageMain(p).getByRole('figure', { name: /Daily usage trend/i });
    const listbox = trendFig.getByRole('listbox', { name: /Inspect daily usage/i });
    await listbox.focus();
    await p.keyboard.press('End');
    await p.keyboard.press('Enter');
    await usageMain(p).getByRole('button', { name: /Remove day:/i }).waitFor();
    await p.keyboard.press('Escape');
    await usageMain(p).getByRole('button', { name: /Remove day:/i }).waitFor({ state: 'hidden' });
    assert.ok(await usageMain(p).isVisible(), 'Escape on active day must keep Usage open');

    // Open equivalent HTML daily values table, verify Coverage column + click a day row button.
    const tableSummary = trendFig.locator('summary', { hasText: /Daily values table/i });
    await tableSummary.click();
    await trendFig.getByRole('columnheader', { name: 'Coverage', exact: true }).waitFor();
    const tableText = await trendFig.locator('table').innerText();
    assert.ok(tableText.includes('0m/1p/0u'), `Expected partial coverage cell in HTML table: ${tableText}`);
    const firstActiveDayRow = trendFig.locator('tbody tr', { hasNotText: 'No activity' }).first();
    await firstActiveDayRow.locator('button').click();
    await usageMain(p).getByRole('button', { name: /Remove day:/i }).waitFor();
    assert.ok((await ledgerRowCount(p)) >= 1);
    await usageMain(p).getByRole('button', { name: /Remove day:/i }).click();
    await tableSummary.click();

    // 3. Test Escape inside an open filter dropdown closes ONLY the dropdown and restores focus to its trigger.
    const providerTrigger = usageMain(p).getByRole('button', { name: /^Filter by Providers/ });
    await providerTrigger.click();
    const providerMenu = usageMain(p).getByRole('region', { name: 'Providers filter options' });
    await providerMenu.waitFor();
    await p.keyboard.press('Escape');
    await providerMenu.waitFor({ state: 'hidden' });
    assert.ok(await usageMain(p).isVisible(), 'Escape on open filter dropdown must keep Usage open');
    await focusCheck(providerTrigger);

    // Combine all 6 filters on 90 days (OpenCode + OpenCode (System) + Unknown model + Outside/no bot + macbook-pro + Outside imported).
    await ensureSectionOpen(p, /^More filters$/i);
    const pickFilter = async (label, optionRegex) => {
      const btn = usageMain(p).getByRole('button', { name: new RegExp(`^Filter by ${label}`) });
      await btn.click();
      const region = usageMain(p).getByRole('region', { name: `${label} filter options` });
      await region.getByLabel(optionRegex).click();
      await region.getByRole('button', { name: 'Done', exact: true }).click();
    };
    await pickFilter('Providers', /OpenCode/i);
    await pickFilter('Account', /OpenCode \(System\)/i);
    await pickFilter('Model', /Unknown model/i);
    await pickFilter('Bot', /Outside \/ no bot/i);
    await pickFilter('All environments', /macbook-pro/i);
    await pickFilter('Source', /Outside imported/i);
    assert.ok((await totals.innerText()).includes('$4.00'));
    await openUsageTab(p, 'Tokens');
    await totals.getByText('M Bots 0 · Imported 1 (1 session)', { exact: true }).waitFor();
    assert.ok((await totals.innerText()).includes('400'));
    assert.equal(await ledgerRowCount(p), 1);

    await usageMain(p).getByRole('button', { name: 'Clear all filters', exact: true }).click();
    await totals.getByText('M Bots 5 · Imported 1 (1 session)', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();

    // 4. Drill down into ALL FOUR breakdown tabs (Model, Day, Account, Bot) and verify ledger row counts reconcile!
    const breakdown = usageMain(p).getByRole('region', { name: 'Usage breakdown' });

    // 4a. Model drill-down
    await breakdown.getByRole('tab', { name: 'Model', exact: true }).click();
    await breakdown.getByRole('button', { name: /gpt-5/i }).first().click();
    await usageMain(p).getByRole('button', { name: /Remove Model: gpt-5/i }).waitFor();
    await totals.getByText('M Bots 4 · Imported 0').waitFor();
    assert.equal(await ledgerRowCount(p), 4);
    await usageMain(p).getByRole('button', { name: 'Clear all filters', exact: true }).click();
    await totals.getByText('M Bots 5 · Imported 1 (1 session)', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();

    // 4b. Day drill-down
    await breakdown.getByRole('tab', { name: 'Day', exact: true }).click();
    const firstDayBtn = breakdown.locator('button').filter({ hasText: /(Oct|Nov|Dec)/ }).first();
    await firstDayBtn.waitFor();
    const dayBtnText = await firstDayBtn.innerText();
    const expectedDayAttempts = Number(dayBtnText.match(/(\d+)\s+attempts?/)?.[1] ?? 0);
    assert.ok(expectedDayAttempts > 0, `Expected positive day attempts in: ${dayBtnText}`);
    await firstDayBtn.click();
    await usageMain(p).getByRole('button', { name: /Remove day:/i }).waitFor();
    assert.equal(await ledgerRowCount(p), expectedDayAttempts);
    await usageMain(p).getByRole('button', { name: 'Clear all filters', exact: true }).click();
    await totals.getByText('M Bots 5 · Imported 1 (1 session)', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();

    // 4c. Account drill-down (verifies composite Account + Provider + Computer drill-down!)
    await breakdown.getByRole('tab', { name: 'Account', exact: true }).click();
    await breakdown.getByRole('button', { name: /OpenCode \(System\)/i }).first().click();
    await usageMain(p).getByRole('button', { name: /Remove Account: OpenCode \(System\)/i }).waitFor();
    await usageMain(p).getByRole('button', { name: /Remove Provider: OpenCode/i }).waitFor();
    await usageMain(p).getByRole('button', { name: /Remove Environment: macbook-pro/i }).waitFor();
    await totals.getByText('M Bots 0 · Imported 1 (1 session)', { exact: true }).waitFor();
    assert.equal(await ledgerRowCount(p), 1);
    await usageMain(p).getByRole('button', { name: 'Clear all filters', exact: true }).click();
    await totals.getByText('M Bots 5 · Imported 1 (1 session)', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();

    // 4d. Bot drill-down (capture filtered scene)
    await breakdown.getByRole('tab', { name: 'Bot', exact: true }).click();
    await breakdown.getByRole('button', { name: /Bramble/i }).first().click();
    await usageMain(p).getByRole('button', { name: /Remove Bot: Bramble/i }).waitFor();
    await totals.getByText('M Bots 4 · Imported 0').waitFor();
    assert.equal(await ledgerRowCount(p), 4);
    await check('filtered');
    await usageMain(p).getByRole('button', { name: 'Clear all filters', exact: true }).click();
    await usageMain(p).getByRole('button', { name: '7 days', exact: true }).click();

    // 5. Open Limits tab -> Shared subscription limits (verified collapse + expired + Antigravity error + zero raw fingerprint).
    await openUsageTab(p, 'Limits');
    const limitsSection = usageMain(p).getByRole('region', { name: 'Subscription limits' });
    await limitsSection.getByText(/Shared subscription across 2 accounts/i).first().waitFor();
    await limitsSection.getByText(/62% used/i).waitFor();
    await limitsSection.getByText(/Limit window reset has elapsed/i).waitFor();
    await limitsSection.getByText(/Sign in to Antigravity/i).waitFor();
    await scrollUsageTo(p, limitsSection);
    await check('limits');

    // 6. Genuine below -> above threshold crossing budget sequence:
    // Step 6a: Open Create modal, capture full editor, save warn-only monthly budget BELOW threshold ($20.00 @ 80% = $16.00 > $6.00 used) -> 0 warnings!
    const addBudgetBtn = usageMain(p).getByRole('button', { name: /Add budget/i });
    await addBudgetBtn.click();
    await dialog(p).waitFor();
    await dialog(p).getByLabel(/Budget limit \(USD\)/i).fill('20.00');
    await dialog(p).getByLabel(/Warn at \(%\)/i).fill('80');
    await check('budget');
    await dialog(p).getByRole('button', { name: /Save budget/i }).click();
    await dialog(p).waitFor({ state: 'hidden' });
    await usageMain(p).getByRole('region', { name: /Budgets and warnings/i }).getByText(/\$6\.00/).waitFor();
    assert.equal(await usageMain(p).getByRole('status').count(), 0, 'Budget below threshold must not trigger warning');

    // Step 6b: Edit saved budget -> test inline validation -> lower limit to $7.50 @ 80% ($6.00) -> crosses cleanly!
    await usageMain(p).getByRole('button', { name: /Edit budget for/i }).first().click();
    await dialog(p).waitFor();
    await dialog(p).getByLabel(/Budget limit \(USD\)/i).fill('0');
    await dialog(p).getByRole('button', { name: /Save changes/i }).click();
    await dialog(p).getByRole('alert').waitFor();
    await dialog(p).getByLabel(/Budget limit \(USD\)/i).fill('7.50');
    await dialog(p).getByLabel(/Warn at \(%\)/i).fill('80');
    await dialog(p).getByRole('button', { name: /Save changes/i }).click();
    await dialog(p).waitFor({ state: 'hidden' });

    // 7. Single status warning banner appears in Usage (no duplicates).
    const statusBanner = usageMain(p).getByRole('status');
    await statusBanner.waitFor();
    assert.match(await statusBanner.innerText(), /1 budget warning/i);
    await usageMain(p).evaluate((el) => {
      const s = el.querySelector('.mbots-scroll');
      if (s) s.scrollTop = 0;
    });
    await check('warning');

    // 8. Morning Briefing shows lazy UsageWarningLink after pending approvals and before digest without disturbing approvals.
    await enter(briefingBtn(p));
    await briefingMain(p).waitFor();
    const reviewInUsage = briefingMain(p).getByRole('button', { name: /Review in Usage/i });
    await reviewInUsage.waitFor();
    assert.ok((await briefingMain(p).innerText()).includes('Waiting for your approval (2)'));
    await scrollUsageTo(p, reviewInUsage);
    await check('briefing');

    // Click Review in Usage -> dismiss warning -> Escape returns to Briefing with focus on heading!
    await reviewInUsage.click();
    await usageMain(p).waitFor();
    await usageMain(p).getByRole('status').getByRole('button', { name: /Dismiss warning/i }).click();
    await usageMain(p).getByRole('status').waitFor({ state: 'hidden' });
    await p.keyboard.press('Escape');
    await briefingMain(p).waitFor();
    await briefingMain(p).getByRole('button', { name: /Review in Usage/i }).waitFor({ state: 'hidden' });
    await focusCheck(briefingMain(p).locator('[data-briefing-heading="true"]'));
    await check();

    // 9. Return to Team BEFORE reloading -> assert original unsent draft survived the entire Usage + Briefing journey untouched!
    await enter(teamBtn(p));
    await composer(p, 'Bramble').waitFor();
    assert.equal(
      await composer(p, 'Bramble').inputValue(),
      DRAFT_TEXT,
      'Unsent Team draft must survive Usage + Briefing journey without refilling',
    );
    // Also verify Escape from Usage back to Team preserves draft and restores focus to Usage rail button.
    await enter(usageBtn(p));
    await usageMain(p).waitFor();
    await p.keyboard.press('Escape');
    await usageMain(p).waitFor({ state: 'hidden' });
    await focusCheck(usageBtn(p));
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT);

    // 10. Reload -> dismissed warning stays dismissed (0 open alerts, 1 stored alert marker).
    await p.reload();
    await textBox(p, 'Message Bramble').waitFor();
    const dbAfterReload = await readDb(p);
    assert.equal(dbAfterReload.usageState.budgetAlerts.length, 1);
    assert.ok(dbAfterReload.usageState.budgetAlerts[0].acknowledgedAt !== null);

    // 11. Return to Usage -> import Codex outside history twice (zero duplicates, zero warnings), then remove & verify EVERY original M Bots record ID is preserved across all date ranges!
    const dbBeforeImport = await readDb(p);
    const beforeMbotsIds = dbBeforeImport.usageState.records
      .filter((r) => r.source === 'mbots')
      .map((r) => r.id)
      .sort();
    assert.ok(beforeMbotsIds.length >= 7, 'Expected M Bots records across 24h/7d/30d/90d/outside-90d');

    await enter(usageBtn(p));
    await usageMain(p).waitFor();
    await openUsageTab(p, 'Tokens');
    await ensureSectionOpen(p, /Outside history/i);
    await usageMain(p).getByRole('button', { name: /Allow outside history for Codex \(System\)/i }).click();
    const importBtn = usageMain(p).getByRole('button', { name: /Import outside history for Codex \(System\)/i });
    await importBtn.waitFor();
    const beforeImportRows = await ledgerRowCount(p);
    await importBtn.click();
    await usageMain(p).getByText(/Imported 2 · skipped/i).waitFor();
    const afterImportRows = await ledgerRowCount(p);
    assert.equal(afterImportRows, beforeImportRows + 2, 'Imported rows must appear in Usage ledger');
    await importBtn.click();
    await usageMain(p).getByText(/Imported 0 · skipped/i).waitFor();
    assert.equal(await ledgerRowCount(p), afterImportRows, 'Second import must add zero duplicate rows');
    assert.equal(await usageMain(p).getByRole('status').count(), 0);

    await usageMain(p).getByRole('button', { name: /Turn off outside history for Codex \(System\)/i }).click();
    const removeBtn = usageMain(p).getByRole('button', { name: /Remove imported history for Codex \(System\)/i });
    await removeBtn.waitFor();
    await removeBtn.click();
    await dialog(p).waitFor();
    await dialog(p).getByRole('button', { name: /Remove imported records/i }).click();
    await dialog(p).waitFor({ state: 'hidden' });
    await totals.getByText('M Bots 4 · Imported 0', { exact: true }).waitFor();
    await totals.getByText(/1 overlap excluded/).waitFor();
    assert.equal(
      await ledgerRowCount(p),
      beforeImportRows,
      'Removing imported history must remove those imported records from ledger',
    );
    const dbAfterRemove = await readDb(p);
    assert.equal(
      dbAfterRemove.usageState.records.filter(
        (r) => r.source === 'imported' && r.accountId === 'sys-codex',
      ).length,
      0,
      'No imported sys-codex records may remain after removal',
    );
    const afterMbotsIds = dbAfterRemove.usageState.records
      .filter((r) => r.source === 'mbots')
      .map((r) => r.id)
      .sort();
    assert.deepEqual(
      afterMbotsIds,
      beforeMbotsIds,
      'Removing imported history must preserve every original M Bots record ID across all date ranges',
    );

    // 12. True usage-driven threshold crossing & next-period warning rollover (on Limits tab):
    // Create a daily measured-token budget above today's usage (limit 1,000 @ 80% = 800; today has 300 -> 0 warnings).
    await openUsageTab(p, 'Limits');
    await usageMain(p).getByRole('button', { name: /Add budget/i }).click();
    await dialog(p).waitFor();
    await dialog(p).getByLabel(/Budget measurement/i).selectOption('tokens');
    await dialog(p).getByLabel(/Budget period/i).selectOption('day');
    await dialog(p).getByLabel(/Token limit/i).fill('1000');
    await dialog(p).getByLabel(/Warn at \(%\)/i).fill('80');
    await dialog(p).getByRole('button', { name: /Save budget/i }).click();
    await dialog(p).waitFor({ state: 'hidden' });
    assert.equal(
      await usageMain(p).getByRole('status').count(),
      0,
      'Daily token budget above today usage must start with 0 warnings',
    );

    // Send a real simulated chat turn to Bramble (+2,100 measured tokens) -> crosses 800 purely via new usage!
    await enter(teamBtn(p));
    await composer(p, 'Bramble').waitFor();
    const beforeTurnRecords = (await readDb(p)).usageState.records.length;
    await composer(p, 'Bramble').fill('Summarize today pipeline highlights.');
    await button(p, 'Send message').click();
    await p.waitForFunction(
      ({ key, prevCount }) =>
        (JSON.parse(localStorage.getItem(key) || '{}').usageState?.records?.length ?? 0) > prevCount,
      { key: dbKey, prevCount: beforeTurnRecords },
    );

    await enter(usageBtn(p));
    await usageMain(p).waitFor();
    const usageDrivenBanner = usageMain(p).getByRole('status');
    await usageDrivenBanner.waitFor();
    assert.match(await usageDrivenBanner.innerText(), /1 budget warning/i);
    await usageDrivenBanner.getByRole('button', { name: /Dismiss warning/i }).click();
    await usageDrivenBanner.waitFor({ state: 'hidden' });

    // Advance clock into the next local calendar day (2026-12-16) and send another chat turn -> fresh next-period warning fires!
    await p.evaluate((nextMs) => window.__setFixedClockMs?.(nextMs), Date.parse('2026-12-16T12:00:00.000Z'));
    await enter(teamBtn(p));
    await composer(p, 'Bramble').waitFor();
    const beforeNextDayRecords = (await readDb(p)).usageState.records.length;
    await composer(p, 'Bramble').fill('Prepare tomorrow morning briefing.');
    await button(p, 'Send message').click();
    await p.waitForFunction(
      ({ key, prevCount }) =>
        (JSON.parse(localStorage.getItem(key) || '{}').usageState?.records?.length ?? 0) > prevCount,
      { key: dbKey, prevCount: beforeNextDayRecords },
    );

    await enter(usageBtn(p));
    await usageMain(p).waitFor();
    const nextPeriodBanner = usageMain(p).getByRole('status');
    await nextPeriodBanner.waitFor();
    assert.match(await nextPeriodBanner.innerText(), /1 budget warning/i);
    const dbNextPeriod = await readDb(p);
    const openNextDayAlerts = dbNextPeriod.usageState.budgetAlerts.filter(
      (a) => a.acknowledgedAt === null && a.periodKey === 'day:2026-12-16',
    );
    const dismissedPrevDayAlerts = dbNextPeriod.usageState.budgetAlerts.filter(
      (a) => a.acknowledgedAt !== null && a.periodKey === 'day:2026-12-15',
    );
    assert.equal(openNextDayAlerts.length, 1, 'Fresh warning must fire on next calendar period');
    assert.equal(dismissedPrevDayAlerts.length, 1, 'Previous period dismissal must stay recorded');
    await check();
  } finally {
    await p.close();
  }
}

try {
  for (const theme of ['dark', 'light']) {
    for (const [width, height] of [
      [1100, 720],
      [760, 520],
    ]) {
      await journey(theme, width, height);
    }
  }
  console.log(`B.07 ${fixture ? 'no-provider' : 'walkthrough'} passed: ${checks} checks.`);
} finally {
  await closeBrowser();
}
