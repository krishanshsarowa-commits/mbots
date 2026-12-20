// Offline acceptance walkthrough for B.06 Usage records & optional provider history.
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

const usageBtn = (p) => button(p, /Usage — Open Usage and History/i).first();
const workspace = (p) => p.getByRole('main', { name: 'Usage' });
const dialog = (p) => p.getByRole('dialog').last();
const composer = (p, name) => textBox(p, `Message ${name}`);
const readDb = (p) => p.evaluate((key) => JSON.parse(localStorage.getItem(key)), dbKey);
const draft = 'Keep this Q4 budget draft while auditing usage.';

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
            : performance.now() - start > 1300
              ? reject(new Error('Focus landed on ' + document.activeElement.outerHTML.slice(0, 140)))
              : requestAnimationFrame(check);
        check();
      }),
  );
}

let checks = 0;
async function inspect(p, name) {
  await p.mouse.move(0, 0);
  const toast = button(p, 'Dismiss notification');
  while (await toast.count()) await toast.first().click();
  await paint(p);
  const issues = await p.evaluate(() => {
    const problems = [];
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      problems.push('Check motion preference');
    }
    if (
      document.documentElement.scrollWidth > innerWidth + 1 ||
      document.documentElement.scrollHeight > innerHeight + 1
    ) {
      problems.push('Page overflow');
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
  });
  if (name && capture) {
    await p.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
  }
  assert.deepEqual(issues, [], name);
  assert.deepEqual(errors, []);
  checks++;
}

async function journey(theme, width, height) {
  const p = await openPage(width, height, theme);
  p.setDefaultTimeout(10000);
  const check = (name) => inspect(p, name && [name, theme, width].join('-'));
  try {
    if (fixture) {
      await p.reload();
      await enter(usageBtn(p));
      await workspace(p).waitFor();
      await enter(button(workspace(p), /Activity ledger/i));
      await workspace(p).getByText('No usage records yet').waitFor();
      await check('setup');
      return;
    }

    await seed(p, 50);
    // Make Cobalt manage Bramble & Mochi, and configure Mochi backup account for schedule failover.
    await p.evaluate((key) => {
      const db = JSON.parse(localStorage.getItem(key));
      const ceo = db.minions.find((m) => m.name === 'Cobalt');
      const sales = db.minions.find((m) => m.name === 'Bramble');
      const cfo = db.minions.find((m) => m.name === 'Mochi');
      if (ceo && sales) sales.managerId = ceo.id;
      if (ceo && cfo) {
        cfo.managerId = ceo.id;
        cfo.backupProviderAccountId = 'sys-opencode';
        cfo.backupProviderId = 'opencode';
      }
      const now = Date.now();
      db.automations = [
        {
          id: 'auto-b06-cash',
          minionId: cfo.id,
          name: 'Overnight cash backup digest',
          prompt: 'Check overdue invoices and cash position using backup failover if needed.',
          workflowId: null,
          scheduleKind: 'daily',
          scheduleTime: '08:00',
          scheduleDays: [],
          intervalHours: 24,
          enabled: true,
          catchUpMissed: true,
          deliveryMode: 'briefing_only',
          finishCheck: {
            requireNonEmpty: true,
            requiredTerms: [],
            checkInstructions: '',
            maxRetries: 1,
          },
          nextRunAt: now + 3600_000,
          lastRunAt: null,
          lastStatus: null,
          createdAt: now,
          updatedAt: now,
        },
      ];
      localStorage.setItem(key, JSON.stringify(db));
    }, dbKey);
    await p.reload();

    // 1. Run a real delegating chat via Cobalt (records chat + delegation + synthesis).
    await p.locator('button[data-minion-item="true"]', { hasText: 'Cobalt' }).first().click();
    await composer(p, 'Cobalt').fill('PRIVATE_LAUNCH_NOTE_99 prepare Q4 expansion check');
    await enter(button(p, 'Send message'));
    await p.waitForFunction(
      (key) => {
        const db = JSON.parse(localStorage.getItem(key));
        const recs = db.usageState?.records ?? [];
        return recs.some((r) => r.attemptKind === 'delegation_synthesis');
      },
      dbKey,
    );

    // 2. Run the backup-failover schedule from Schedules.
    await enter(button(p, /Schedules — Open Automations/i).first());
    await button(p, /Run now/i).first().click();
    await p.waitForFunction(
      (key) => {
        const db = JSON.parse(localStorage.getItem(key));
        const recs = db.usageState?.records ?? [];
        return recs.some((r) => r.attemptKind === 'schedule_failover');
      },
      dbKey,
    );

    // Return to Team, leave an unsent draft on Cobalt, and jump to Usage via keyboard.
    await enter(button(p, /^Team$/).first());
    await composer(p, 'Cobalt').waitFor();
    await composer(p, 'Cobalt').fill(draft);

    await enter(usageBtn(p));
    await workspace(p).waitFor();
    await enter(button(workspace(p), /Activity ledger/i));
    await workspace(p).getByText('Backup failover', { exact: true }).waitFor();
    assert.ok(!(await workspace(p).innerText()).includes('PRIVATE_LAUNCH_NOTE_99'));
    await check('overview');

    // 3. Expand Outside history disclosure, enable for Codex (System), and import overlapping history TWICE.
    await enter(button(workspace(p), /Outside history/i));
    await enter(button(p, /Allow outside history for Codex \(System\)/i));
    const importBtn = button(p, /Import outside history for Codex \(System\)/i);
    await importBtn.waitFor();
    await enter(importBtn);
    await workspace(p)
      .getByText(/Imported 2 · skipped \d+ already in M Bots · skipped 0 duplicates/i)
      .waitFor();
    await enter(importBtn);
    await workspace(p)
      .getByText(/Imported 0 · skipped \d+ already in M Bots · skipped 2 duplicates/i)
      .waitFor();

    // Check Antigravity honest status & quota check on Limits tab.
    await enter(button(p, /Check quota for Antigravity \(System\)/i));
    const usageTabs = workspace(p).getByRole('tablist', { name: /Usage sections/i });
    await usageTabs.getByRole('tab', { name: 'Limits' }).click();
    await workspace(p).getByText(/Sign in to Antigravity/i).waitFor();
    await usageTabs.getByRole('tab', { name: 'Tokens' }).click();
    await workspace(p).evaluate((el) => {
      const scroller = el.querySelector('.mbots-scroll');
      if (scroller) scroller.scrollTop = 0;
    });
    await check('reconciled');
    await workspace(p).getByRole('region', { name: /Activity ledger/i }).scrollIntoViewIfNeeded();
    await check('ledger');

    // Verify source filter via top toolbar More filters -> Source dropdown (Outside imported vs Clear all).
    await enter(button(workspace(p), /^More filters$/i));
    await button(workspace(p), /^Filter by Source/i).click();
    const srcMenu = workspace(p).getByRole('region', { name: 'Source filter options' });
    await srcMenu.getByLabel(/Outside imported/i).click();
    await srcMenu.getByRole('button', { name: 'Done', exact: true }).click();
    assert.equal(
      (await readDb(p)).usageState.records.filter((r) => r.source === 'imported').length,
      2,
    );
    await button(workspace(p), 'Clear all filters').click();
    await enter(button(workspace(p), /^More filters$/i));

    // 4. Disable access and open Remove imported confirmation modal.
    await enter(button(p, /Turn off outside history for Codex \(System\)/i));
    const removeBtn = button(p, /Remove imported history for Codex \(System\)/i);
    await removeBtn.waitFor();
    await enter(removeBtn);
    await dialog(p).waitFor();
    assert.match(await dialog(p).innerText(), /2 imported outside records/i);
    assert.match(await dialog(p).innerText(), /remain untouched/i);
    await check('remove');

    // Confirm removal and verify all M Bots records survive intact.
    await enter(button(dialog(p), /Remove imported records/i));
    await dialog(p).waitFor({ state: 'hidden' });
    const afterDb = await readDb(p);
    assert.equal(afterDb.usageState.records.filter((r) => r.source === 'imported').length, 0);
    assert.ok(afterDb.usageState.records.filter((r) => r.source === 'mbots').length >= 5);
    await workspace(p).evaluate((el) => {
      const scroller = el.querySelector('.mbots-scroll');
      if (scroller) scroller.scrollTop = 0;
    });
    await check('cleaned');

    // 5. Escape returns cleanly to Cobalt's chat with focus & unsent draft intact.
    await p.keyboard.press('Escape');
    await workspace(p).waitFor({ state: 'hidden' });
    await focusCheck(usageBtn(p));
    assert.equal(await composer(p, 'Cobalt').inputValue(), draft);
    await check();
  } catch (err) {
    console.error(
      (await p.locator('body').ariaSnapshot())
        .split('\n')
        .filter((l) => !l.includes('Teammate'))
        .slice(-45)
        .join('\n'),
    );
    throw err;
  } finally {
    await p.context().close();
  }
}

try {
  for (const [w, h] of [
    [760, 520],
    [1100, 720],
  ]) {
    for (const theme of ['dark', 'light']) {
      await journey(theme, w, h);
      console.log(w, theme, checks + ' cumulative surface checks');
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await closeBrowser();
}
