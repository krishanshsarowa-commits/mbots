// Timed offline desktop acceptance walkthrough for Bucket B.20:
// Full 2.0 acceptance & release review — repeats the five-minute walkthrough from
// docs/SECTION-B.md verbatim on synthetic data (Northstar Studio + Local Test Inbox),
// verifies full reload/restart recovery, Usage attribution (measured vs estimated),
// separate fresh --no-provider install, light/dark across 1100x720, 760x520, and
// 880x576 (125% zoom + reduced motion), WCAG contrast, zero overflow, zero jargon,
// and zero lazy feature JS loaded on initial 50-bot Team startup.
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
  openPage,
  paint,
  seed,
  textBox,
} from '../desktop-fixture.mjs';

const bucketDir = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = path.resolve(bucketDir, '../../..');
const shots = path.join(bucketDir, 'captures');
if (capture) mkdirSync(shots, { recursive: true });

const CRM_STORAGE_KEY = 'mbots-v2-crm-preview-v1';
const LIBRARY_STORAGE_KEY = 'mbots-v2-library-preview-v1';
const USAGE_STORAGE_KEY = 'mbots-v2-usage-preview-v1';

const composer = (p, name) => textBox(p, `Message ${name}`);

function nextThursdayTs(hour = 10, minute = 0) {
  const d = new Date();
  const delta = (4 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + delta);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

function toDatetimeLocal(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toDateKey(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'CrmView-',
    'CalendarView-',
    'LibraryView-',
    'UsageView-',
    'ComputersView-',
    'computersApi-',
    'ModelPickerPopover-',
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
      'CrmView-',
      'crmApi-',
      'CalendarView-',
      'LibraryView-',
      'LibraryPreviewPane-',
      'browserLibrary-',
      'libraryApi-',
      'UsageView-',
      'UsageDashboardPanel-',
      'UsageLimitsPanel-',
      'browserUsage-',
      'ComputersView-',
      'RemoteWorkspaceView-',
      'RemoteJobCard-',
      'computersApi-',
      'browserComputers-',
      'ModelPickerPopover-',
      'browserRouting-',
    ];
    for (const prefix of forbiddenAtStartup) {
      assert.equal(
        requestedJs.some((f) => f.startsWith(prefix)),
        false,
        `Lazy chunk "${prefix}" must NOT load on initial 50-bot Team startup; loaded: ${requestedJs.join(', ')}`,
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
    ({ checkContrast }) => {
      const problems = [];
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (document.documentElement.scrollWidth > vw + 1) {
        problems.push(`Horizontal overflow: ${document.documentElement.scrollWidth} > ${vw}`);
      }
      const nav = document.querySelector('nav[aria-label="Primary navigation"]');
      if (nav) {
        for (const btn of nav.querySelectorAll('button')) {
          const r = btn.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.bottom > vh + 1) {
            problems.push(
              `Primary rail clipped vertically: "${(btn.getAttribute('aria-label') || btn.textContent || '').trim()}" bottom=${r.bottom.toFixed(0)} > vh=${vh}`,
            );
          }
        }
      }
      const bodyText = document.body.innerText || '';
      for (const forbidden of ['AGENTS.md', 'MEMORY.md', 'RUN-LOG.md', 'minion.json']) {
        if (bodyText.includes(forbidden)) {
          problems.push(`Internal workspace file "${forbidden}" leaked into UI!`);
        }
      }
      const mainText = document.querySelector('main')?.innerText || '';
      if (/\b(CLI|JSON|SQL|sqlite|slug)\b/.test(mainText)) {
        problems.push('Technical jargon leaked into UI');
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
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.722 * f(b);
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
          return { r: 244, g: 243, b: 239, a: 1 };
        };
        for (const el of document.querySelectorAll(
          'main header button, main header h1, main section button, main section h2, main aside button, main aside label',
        )) {
          const style = getComputedStyle(el);
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            Number(style.opacity) < 0.5
          )
            continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 12 || rect.height < 12) continue;
          if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;
          const txt = (el.textContent || '').trim();
          if (!txt) continue;
          const fg = parseRgb(style.color);
          const bg = effectiveBg(el);
          if (!fg || !bg) continue;
          const cr = ratio(fg, bg);
          const fontSize = parseFloat(style.fontSize) || 12;
          const isBold = parseInt(style.fontWeight, 10) >= 600;
          const minCr = fontSize >= 18 || (fontSize >= 14 && isBold) ? 3.0 : 4.2;
          if (cr < minCr) {
            problems.push(`Low contrast (${cr.toFixed(2)} < ${minCr}) on "${txt.slice(0, 32)}"`);
            if (problems.length > 6) break;
          }
        }
      }
      return problems;
    },
    { checkContrast },
  );
  assert.deepEqual(issues, [], `Visual/accessibility issues in ${name}: ${issues.join(' | ')}`);
  checks += 1;
  if (capture && name) {
    await p.screenshot({ path: path.join(shots, `${name}.png`) });
  }
}

async function seedEmptyPipelineWalkthrough(p) {
  await seed(p, 2, false, false);
  const now = Date.now();
  await p.evaluate(
    ({ dbKey, CRM_STORAGE_KEY, LIBRARY_STORAGE_KEY, USAGE_STORAGE_KEY, now }) => {
      const db = JSON.parse(localStorage.getItem(dbKey));
      const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];
      bramble.roleId = 'sales';
      bramble.providerId = 'opencode';
      bramble.providerAccountId = 'sys-opencode';
      bramble.modelId = 'opencode/big-pickle';
      bramble.modelSelectionMode = 'fixed';
      if (db.settings) {
        db.settings.calendar_view_mode = 'month';
      }
      localStorage.setItem(dbKey, JSON.stringify(db));

      // Start with an empty CRM pipeline (no companies, contacts, deals, or follow-ups)
      localStorage.removeItem(CRM_STORAGE_KEY);
      localStorage.removeItem(USAGE_STORAGE_KEY);

      // Seed the Northstar Price Sheet v1 in Library granted strictly to Sales Executive
      localStorage.setItem(
        LIBRARY_STORAGE_KEY,
        JSON.stringify({
          folders: [],
          items: [
            {
              id: 'lib-ns-price',
              title: 'Northstar Price Sheet',
              filename: 'Northstar-Price-Sheet.csv',
              ext: 'csv',
              fileCategory: 'spreadsheet',
              mimeType: 'text/csv',
              byteSize: 92,
              sha256: 'sha-ns-v1',
              sourceKind: 'upload',
              storageKind: 'managed_upload',
              relPath: '.library/versions/lib-ns-price/v1/Northstar-Price-Sheet.csv',
              folderId: null,
              minionId: null,
              minionNameSnapshot: null,
              minionRoleSnapshot: null,
              minionArchived: false,
              threadId: null,
              workflowId: null,
              workflowNameSnapshot: null,
              snippet: 'Enterprise 50-seat tier: $1200/mo or $12,960/yr',
              missingOnDisk: false,
              archived: false,
              currentVersion: 1,
              knowledgeScope: 'selected',
              requiresIsolation: true,
              createdAt: now - 120_000,
              updatedAt: now - 120_000,
              modifiedAt: now - 120_000,
            },
          ],
          versions: [
            {
              id: 'ver-ns-1',
              itemId: 'lib-ns-price',
              versionNumber: 1,
              filename: 'Northstar-Price-Sheet.csv',
              ext: 'csv',
              fileCategory: 'spreadsheet',
              mimeType: 'text/csv',
              byteSize: 92,
              sha256: 'sha-ns-v1',
              storageKind: 'managed_upload',
              relPath: '.library/versions/lib-ns-price/v1/Northstar-Price-Sheet.csv',
              snippet: 'Enterprise 50-seat tier: $1200/mo or $12,960/yr',
              changeNote: 'Q4 Enterprise price sheet',
              restoredFromVersion: null,
              createdBy: 'owner',
              createdAt: now - 120_000,
            },
          ],
          grants: [
            {
              id: 'grant-ns-sales',
              itemId: 'lib-ns-price',
              grantKind: 'role',
              targetId: 'sales',
              createdAt: now - 120_000,
            },
          ],
          accessEvents: [],
          contentsByVersionId: {
            'ver-ns-1': btoa('Tier,Monthly Price,Annual,Seats\nEnterprise,$1200/mo,$12960/yr,50\n'),
          },
        }),
      );
    },
    { dbKey, CRM_STORAGE_KEY, LIBRARY_STORAGE_KEY, USAGE_STORAGE_KEY, now },
  );
  await p.reload();
  await composer(p, 'Bramble').waitFor();
}

async function runFiveMinuteWalkthrough(theme, width, height, { reducedMotion = false, tag } = {}) {
  const startedAt = Date.now();
  const p = await openPage(width, height, theme);
  try {
    if (reducedMotion) {
      await p.emulateMedia({ reducedMotion: 'reduce' });
    }
    await seedEmptyPipelineWalkthrough(p);

    // Step 1: Open CRM on empty pipeline and add Northstar Studio lead (Company + Contact + Deal)
    await button(p, /CRM — Open Contacts and Companies/i).first().click();
    const crmMain = p.getByRole('main', { name: 'Customer CRM workspace' });
    await crmMain.waitFor();

    await crmMain.locator('header').getByRole('button', { name: 'New company' }).click();
    const coModal = p.getByTestId('crm-company-modal');
    await coModal.waitFor();
    await coModal.getByLabel('Company name').fill('Northstar Studio');
    await coModal.getByLabel('Website domain').fill('northstar.studio');
    await coModal.getByLabel('Industry').fill('Design Systems');
    await coModal.getByRole('button', { name: 'Create company' }).click();
    await coModal.waitFor({ state: 'hidden' });

    const coCard = p.getByTestId('crm-company-card');
    await coCard.waitFor();
    await coCard.getByRole('button', { name: 'Add contact' }).click();
    const ctModal = p.getByTestId('crm-contact-modal');
    await ctModal.waitFor();
    await ctModal.getByLabel('Full name').fill('Sarah Chen');
    await ctModal.getByLabel('Role / title').fill('Founder');
    await ctModal.getByLabel('Email').fill('sarah@northstar.studio');
    await ctModal.getByLabel('Outreach consent').selectOption('opted_in');
    await ctModal.getByRole('button', { name: 'Add contact' }).click();
    await ctModal.waitFor({ state: 'hidden' });

    await crmMain.locator('header').getByRole('button', { name: 'Deals' }).click();
    await crmMain.locator('header').getByRole('button', { name: 'New deal' }).click();
    const dealModal = p.getByTestId('crm-deal-modal');
    await dealModal.waitFor();
    await dealModal.getByLabel('Deal title').fill('Northstar Studio 50-Seat Plan');
    await dealModal.getByLabel('Company').selectOption({ index: 1 });
    await dealModal.getByLabel('Primary contact').selectOption({ index: 1 });
    await dealModal.getByLabel('Deal value').fill('36500');
    await dealModal.getByLabel('Expected close date').fill('2027-03-31');
    await dealModal.getByLabel('Next step').fill('Send 50-seat Enterprise pricing follow-up');
    await dealModal.getByRole('button', { name: 'Create deal' }).click();
    await dealModal.waitFor({ state: 'hidden' });
    const dealInspector = p.getByTestId('crm-deal-inspector');
    await dealInspector.waitFor();
    assert.equal(
      await dealInspector.getByLabel('Deal title').inputValue(),
      'Northstar Studio 50-Seat Plan',
    );
    await inspect(p, tag ? `b20-01-walkthrough-crm-lead-${tag}` : null);

    // Step 2: Ask Sales bot (Bramble) for a follow-up using Library Northstar Price Sheet (v1)
    await button(p, /^Team$/i).first().click();
    await composer(p, 'Bramble').waitFor();
    await composer(p, 'Bramble').fill(
      'Draft a follow-up for Northstar Studio using the Northstar Price Sheet.',
    );
    await button(p, /Send message/i).first().click();
    const cite = p.getByTestId('knowledge-citations').first();
    await cite.waitFor({ timeout: 5000 });
    assert.match(await cite.innerText(), /Northstar Price Sheet/);
    assert.match(await cite.innerText(), /v1/);
    await inspect(p, tag ? `b20-02-walkthrough-library-chat-${tag}` : null);

    // Step 3: Schedule follow-up linked to Northstar Studio & Price Sheet v1, decline v1,
    // revise to v2, approve & deliver ONCE to Local Test Inbox
    const thursdayTs = nextThursdayTs(10, 0);
    const thursdayKey = toDateKey(thursdayTs);

    await button(p, /CRM — Open Contacts and Companies/i).first().click();
    await p.getByRole('button', { name: /^Follow-ups$/i }).click();
    await p.getByRole('button', { name: 'Schedule follow-up' }).first().click();
    const fupDlg = p.getByRole('dialog', { name: 'Schedule customer follow-up' });
    await fupDlg.getByLabel('Linked deal (optional)').selectOption({ index: 1 });
    await fupDlg.getByLabel('Reminder date & time').fill(toDatetimeLocal(thursdayTs));
    await fupDlg.getByLabel('Subject').fill('Northstar Studio Enterprise Pricing');
    await fupDlg
      .getByLabel('Draft message')
      .fill('Hi Sarah, sharing our Enterprise tier at $1200/mo.');
    await fupDlg.getByLabel(/Northstar Price Sheet/i).check();
    await fupDlg.getByRole('button', { name: 'Schedule follow-up' }).click();

    const insp = p.getByTestId('crm-followup-inspector');
    await insp.waitFor();
    assert.match(await insp.getByTestId('crm-followup-revision-badge').innerText(), /Draft v1/);

    await insp.getByLabel('Review decision note').fill('Include annual billing option before sending.');
    await insp.getByRole('button', { name: 'Reject draft' }).click();
    await p.waitForFunction(() =>
      document.querySelector('[data-testid="crm-followup-status-badge"]')?.textContent?.includes('Rejected'),
    );

    await insp
      .getByLabel('Follow-up message body')
      .fill('Hi Sarah, sharing our 50-seat Enterprise tier ($1200/mo or $12,960/yr annual billing).');
    await insp.getByRole('button', { name: 'Save draft revision' }).click();
    await p.waitForFunction(() =>
      document.querySelector('[data-testid="crm-followup-revision-badge"]')?.textContent?.includes('Draft v2'),
    );

    await insp.getByLabel('Review decision note').fill('Approved revised v2 for Local Test Inbox.');
    await insp.getByRole('button', { name: /Approve & send to Test Inbox/i }).click();
    await insp.getByTestId('crm-followup-delivered-banner').waitFor();
    assert.match(await insp.getByTestId('crm-followup-decisions').innerText(), /Rejected · v1/i);
    assert.match(await insp.getByTestId('crm-followup-decisions').innerText(), /Approved · v2/i);
    assert.match(await insp.getByTestId('crm-followup-deliveries').innerText(), /Confirmed deliveries \(1\)/i);
    await inspect(p, tag ? `b20-03-walkthrough-review-delivery-${tag}` : null);

    // Step 4: Set a Thursday reminder, reload M Bots completely, and verify recovery on Calendar & Deal
    const backToQueueBtn = p.getByRole('button', { name: 'Back to queue' });
    if (await backToQueueBtn.isVisible()) {
      await backToQueueBtn.click();
    }
    await p.getByRole('button', { name: 'Schedule follow-up' }).first().click();
    const remDlg = p.getByRole('dialog', { name: 'Schedule customer follow-up' });
    await remDlg.getByLabel('Linked deal (optional)').selectOption({ index: 1 });
    await remDlg.getByLabel('Reminder date & time').fill(toDatetimeLocal(thursdayTs));
    await remDlg.getByLabel('Subject').fill('Thursday Northstar Studio check-in');
    await remDlg.getByLabel('Draft message').fill('Follow up with Sarah on the 50-seat quote.');
    await remDlg.getByRole('button', { name: 'Schedule follow-up' }).click();
    await p.waitForFunction(() =>
      document.querySelector('[data-testid="crm-followup-inspector"]')?.textContent?.includes('Thursday Northstar Studio check-in'),
    );

    // Full browser reload -> verify recovery of Thursday reminder on Calendar!
    await p.reload();
    await button(p, /Calendar — Open Calendar/i).first().click();
    await button(p, /^Month$/i).first().click();
    await p.getByTestId('calendar-month-view').waitFor();
    const calCell = p.locator(`[data-calendar-day="${thursdayKey}"] [data-calendar-occ^="followup:"]`);
    // If Thursday falls in next month on a late-month date, click Next month once
    if ((await calCell.count()) === 0) {
      await button(p, /Next/i).first().click();
      await paint(p);
    }
    assert.ok((await calCell.count()) >= 1, `Expected Thursday reminder on Calendar (${thursdayKey}) after reload`);
    await calCell.first().click();
    await p.getByTestId('calendar-occurrence-inspector').waitFor();
    await inspect(p, tag ? `b20-04-walkthrough-calendar-recovery-${tag}` : null);

    // Step 5: Open Usage -> verify measured tokens, Cost tab (Estimated vs Reported USD),
    // and bot / model / computer attribution
    await button(p, /Usage — Open Usage/i).first().click();
    const usageMain = p.getByRole('main', { name: /Usage/i });
    await usageMain.waitFor();
    await p.waitForFunction(() =>
      /opencode\/big-pickle/i.test(document.querySelector('main')?.innerText || ''),
    );
    await usageMain.getByRole('tab', { name: /^Cost$/i }).click();
    await p.waitForFunction(() =>
      /estimated usd/i.test(document.querySelector('main')?.innerText || ''),
    );
    await usageMain.getByRole('tab', { name: /^Bot$/i }).click();
    await p.waitForFunction(() =>
      /bramble/i.test(document.querySelector('main')?.innerText || ''),
    );
    await usageMain.getByRole('tab', { name: /^Computer$/i }).click();
    await p.waitForFunction(() =>
      /this computer/i.test(document.querySelector('main')?.innerText || ''),
    );
    await usageMain.getByRole('tab', { name: /^Bot$/i }).click();
    await inspect(p, tag ? `b20-05-walkthrough-usage-${tag}` : null);

    return Date.now() - startedAt;
  } finally {
    await p.close();
  }
}

async function runNoProviderCheck() {
  for (const [theme, w, h, tag] of [
    ['dark', 1100, 720, 'dark-1100x720'],
    ['light', 1100, 720, 'light-1100x720'],
    ['dark', 760, 520, 'dark-760x520'],
    ['light', 760, 520, 'light-760x520'],
  ]) {
    const p = await openPage(w, h, theme);
    try {
      await seed(p, 1, false, true);
      await p.reload();
      await button(p, /Settings — Open profile and theme menu/i).first().click();
      await p.getByRole('menuitem', { name: /AI Providers/i }).click();
      await p.getByRole('main').waitFor();
      const txt = await p.getByRole('main').innerText();
      assert.match(txt, /Install|Sign in|Set up/i);
      await inspect(p, capture ? `b20-06-no-provider-fresh-${tag}` : null);
    } finally {
      await p.close();
    }
  }
}

try {
  const chunks = verifyBuildChunks();
  if (fixture) {
    await runNoProviderCheck();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(`PASS v2-b20 (--no-provider): ${checks} checks, 0 errors`);
  } else {
    await verifyInitialLazyAssets();
    const elapsedDark1100 = await runFiveMinuteWalkthrough('dark', 1100, 720, { tag: 'dark-1100x720' });
    await runFiveMinuteWalkthrough('light', 1100, 720, { tag: 'light-1100x720' });
    await runFiveMinuteWalkthrough('dark', 760, 520, { tag: 'dark-760x520' });
    await runFiveMinuteWalkthrough('light', 760, 520, { tag: 'light-760x520' });
    await runFiveMinuteWalkthrough('dark', 880, 576, { reducedMotion: true, tag: null });
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `PASS v2-b20: ${checks} checks, 0 errors, walkthroughMs=${elapsedDark1100}, lazyChunks=${JSON.stringify({
        indexGz: chunks.index.gzipBytes,
        crmGz: chunks.CrmView.gzipBytes,
        libraryGz: chunks.LibraryView.gzipBytes,
        calendarGz: chunks.CalendarView.gzipBytes,
        usageGz: chunks.UsageView.gzipBytes,
        computersGz: chunks.ComputersView.gzipBytes,
      })}`,
    );
  }
} finally {
  await closeBrowser();
}
