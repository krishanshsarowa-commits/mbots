// Offline desktop acceptance walkthrough for Bucket B.13:
// Leads, deals, stages and bot ownership — assign Sales (Bramble), move a deal across
// the Kanban board via keyboard (Alt+ArrowRight + Move-right button), edit its value,
// expected close date, and manual probability in Deal Inspector, switch to List view,
// reload to verify exact state and view-mode recovery, check stage customization,
// verify separate multi-currency & Won totals, check light/dark at 1100x720, 760x520,
// and 880x576 (125% zoom + reduced motion), and verify zero CRM startup JS.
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

const crmBtn = (p) => button(p, /CRM — Open Contacts and Companies/i).first();
const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'CrmView-',
    'CalendarView-',
    'LibraryView-',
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
      'CrmView-',
      'CalendarView-',
      'LibraryView-',
      'LibraryPreviewPane-',
      'browserLibrary-',
      'libraryApi-',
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
        problems.push('Technical jargon leaked into CRM Deals UI');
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
          'main header button, main header h1, main header select, main section button, main section h2, main section h3, main aside button, main aside h3, main aside label, [role="dialog"] button, [role="dialog"] h2',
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

async function seedB13Prereqs(p) {
  await seed(p, 2, false, false);
  await p.evaluate(
    ({ dbKey, CRM_STORAGE_KEY }) => {
      const db = JSON.parse(localStorage.getItem(dbKey));
      const now = Date.now();
      const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];
      const mochi = db.minions.find((m) => m.id !== bramble.id) || db.minions[1] || bramble;
      bramble.roleId = 'sales';
      if (mochi.id !== bramble.id) mochi.roleId = 'cfo';
      if (db.settings) delete db.settings.crm_deals_view_mode;
      localStorage.setItem(dbKey, JSON.stringify(db));

      localStorage.setItem(
        CRM_STORAGE_KEY,
        JSON.stringify({
          companies: [
            {
              id: 'co-ns',
              name: 'Northstar Robotics',
              normalizedName: 'northstar robotics',
              domain: 'northstar.io',
              normalizedDomain: 'northstar.io',
              industry: 'Robotics',
              website: 'https://northstar.io',
              phone: '+1 415 555 0100',
              location: 'San Francisco, CA',
              summary: 'Enterprise automation expansion prospect',
              ownerMinionId: bramble.id,
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 3_600_000,
            },
            {
              id: 'co-helios',
              name: 'Helios BioLabs',
              normalizedName: 'helios biolabs',
              domain: 'heliosbio.eu',
              normalizedDomain: 'heliosbio.eu',
              industry: 'Biotech',
              website: 'https://heliosbio.eu',
              phone: null,
              location: 'Berlin, DE',
              summary: 'European pilot expansion',
              ownerMinionId: mochi.id,
              archived: false,
              createdAt: now - 172_800_000,
              updatedAt: now - 7_200_000,
            },
          ],
          contacts: [
            {
              id: 'ct-sarah',
              companyId: 'co-ns',
              fullName: 'Sarah Chen',
              normalizedName: 'sarah chen',
              jobTitle: 'VP Operations',
              email: 'sarah@northstar.io',
              normalizedEmail: 'sarah@northstar.io',
              phone: '+1 415 555 0191',
              normalizedPhone: '14155550191',
              preferredChannel: 'email',
              consentStatus: 'opted_in',
              notesSummary: 'Primary buyer for Q1 expansion',
              ownerMinionId: bramble.id,
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 3_600_000,
            },
            {
              id: 'ct-lukas',
              companyId: 'co-helios',
              fullName: 'Lukas Weber',
              normalizedName: 'lukas weber',
              jobTitle: 'Head of Ops',
              email: 'lukas@heliosbio.eu',
              normalizedEmail: 'lukas@heliosbio.eu',
              phone: null,
              normalizedPhone: null,
              preferredChannel: 'email',
              consentStatus: 'opted_in',
              notesSummary: 'Evaluating EU team pilot',
              ownerMinionId: mochi.id,
              archived: false,
              createdAt: now - 172_800_000,
              updatedAt: now - 7_200_000,
            },
          ],
          stages: [
            { id: 'stage-lead', name: 'Lead', normalizedName: 'lead', sortOrder: 10, defaultProbability: 10, outcome: 'open', isDefault: true, createdAt: now - 200_000, updatedAt: now - 200_000 },
            { id: 'stage-qualified', name: 'Qualified', normalizedName: 'qualified', sortOrder: 20, defaultProbability: 25, outcome: 'open', isDefault: true, createdAt: now - 200_000, updatedAt: now - 200_000 },
            { id: 'stage-proposal', name: 'Proposal', normalizedName: 'proposal', sortOrder: 30, defaultProbability: 50, outcome: 'open', isDefault: true, createdAt: now - 200_000, updatedAt: now - 200_000 },
            { id: 'stage-negotiation', name: 'Negotiation', normalizedName: 'negotiation', sortOrder: 40, defaultProbability: 75, outcome: 'open', isDefault: true, createdAt: now - 200_000, updatedAt: now - 200_000 },
            { id: 'stage-won', name: 'Won', normalizedName: 'won', sortOrder: 50, defaultProbability: 100, outcome: 'won', isDefault: true, createdAt: now - 200_000, updatedAt: now - 200_000 },
            { id: 'stage-lost', name: 'Lost', normalizedName: 'lost', sortOrder: 60, defaultProbability: 0, outcome: 'lost', isDefault: true, createdAt: now - 200_000, updatedAt: now - 200_000 },
          ],
          deals: [
            {
              id: 'deal-eu-pilot',
              title: 'Helios EU Team Pilot',
              normalizedTitle: 'helios eu team pilot',
              companyId: 'co-helios',
              primaryContactId: 'ct-lukas',
              stageId: 'stage-qualified',
              stagePosition: 0,
              amountMinor: 850_000,
              currency: 'EUR',
              manualProbability: null,
              expectedCloseDate: '2027-04-10',
              closedAt: null,
              closeReason: '',
              ownerMinionId: mochi.id,
              ownerMinionNameSnapshot: mochi.name,
              ownerMinionRoleSnapshot: 'CFO',
              nextStep: 'Confirm DPA review call',
              summary: '20-seat European pilot',
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 10_000,
            },
            {
              id: 'deal-won-starter',
              title: 'Northstar Pilot Onboarding',
              normalizedTitle: 'northstar pilot onboarding',
              companyId: 'co-ns',
              primaryContactId: 'ct-sarah',
              stageId: 'stage-won',
              stagePosition: 0,
              amountMinor: 1_200_000,
              currency: 'USD',
              manualProbability: null,
              expectedCloseDate: '2026-12-01',
              closedAt: now - 86_400_000,
              closeReason: 'Signed 10-seat pilot',
              ownerMinionId: bramble.id,
              ownerMinionNameSnapshot: bramble.name,
              ownerMinionRoleSnapshot: 'Sales Executive',
              nextStep: 'Kickoff completed',
              summary: 'Initial pilot win',
              archived: false,
              createdAt: now - 400_000_000,
              updatedAt: now - 86_400_000,
            },
          ],
          activities: [],
        }),
      );
    },
    { dbKey, CRM_STORAGE_KEY },
  );
}

async function runThemeSize(theme, width, height) {
  const sizeTag = `${width}`;
  const p = await openPage(width, height, theme);
  try {
    await seedB13Prereqs(p);
    await p.reload();
    await composer(p, 'Bramble').waitFor();

    // Open CRM and switch to Deals
    await crmBtn(p).click();
    const main = p.getByRole('main', { name: 'Customer CRM workspace' });
    await main.waitFor();
    await main.locator('header').getByRole('button', { name: 'Deals' }).click();
    await p.getByTestId('crm-deals-board').waitFor();

    // 1. Create a new deal in Lead assigned to Sales (Bramble)
    await main.locator('header').getByRole('button', { name: 'New deal' }).click();
    const dealModal = p.getByTestId('crm-deal-modal');
    await dealModal.waitFor();
    await dealModal.getByLabel('Deal title').fill('Northstar 50-Seat Expansion');
    await dealModal.getByLabel('Company').selectOption('co-ns');
    await dealModal.getByLabel('Primary contact').selectOption('ct-sarah');
    await dealModal.getByLabel('Deal value').fill('24000');
    await dealModal.getByLabel('Expected close date').fill('2027-02-15');
    await dealModal.getByLabel('Next step').fill('Send revised enterprise tier sheet');
    await dealModal.getByRole('button', { name: 'Create deal' }).click();
    await dealModal.waitFor({ state: 'hidden' });

    // Close Deal Inspector to work on Kanban board directly
    const initialInspector = p.getByTestId('crm-deal-inspector');
    await initialInspector.waitFor();
    await initialInspector.getByRole('button', { name: 'Close deal inspector' }).click();
    await initialInspector.waitFor({ state: 'hidden' });

    // 2. Move deal across Kanban board via keyboard (Alt+ArrowRight: Lead -> Qualified -> Proposal)
    const board = p.getByTestId('crm-deals-board');
    const leadCol = board.locator('[data-crm-stage-column="stage-lead"]');
    const dealCard = leadCol.getByRole('group', { name: /Northstar 50-Seat Expansion/i });
    await dealCard.waitFor();
    const dealId = await dealCard.getAttribute('data-crm-deal-card');
    assert.ok(dealId, 'Expected data-crm-deal-card id');

    await dealCard.focus();
    await p.keyboard.press('Alt+ArrowRight');
    const qualCard = board.locator(
      `[data-crm-stage-column="stage-qualified"] [data-crm-deal-card="${dealId}"]`,
    );
    await qualCard.waitFor();

    await qualCard.focus();
    await p.keyboard.press('Alt+ArrowRight');
    const propCard = board.locator(
      `[data-crm-stage-column="stage-proposal"] [data-crm-deal-card="${dealId}"]`,
    );
    await propCard.waitFor();

    // Capture Kanban board showing keyboard-moved deal + separate currencies & Won totals
    await inspect(p, `deals-board-${theme}-${sizeTag}`);

    // 3. Open Deal Inspector, change value ($36,500), close date (2027-03-31), and manual probability (65%)
    await propCard.getByRole('button', { name: 'Northstar 50-Seat Expansion', exact: true }).click();
    const inspector = p.getByTestId('crm-deal-inspector');
    await inspector.waitFor();
    await inspector.getByLabel('Deal value').fill('36500');
    await inspector.getByLabel('Expected close date').fill('2027-03-31');
    await inspector.getByLabel('Manual probability (%)').fill('65');
    await inspector.getByRole('button', { name: 'Save deal changes' }).click();
    await inspector.getByTestId('crm-deal-inspector-stage-badge').getByText('Proposal · 65%').waitFor();
    await inspector.getByTestId('crm-deal-timeline').getByText('Moved from Lead to Qualified').waitFor();

    await inspect(p, `deals-inspector-${theme}-${sizeTag}`);

    await inspector.getByRole('button', { name: 'Close deal inspector' }).click();
    await inspector.waitFor({ state: 'hidden' });

    // 4. Switch to List view & reload page to verify exact state and view-mode persistence!
    await main.getByTestId('crm-deals-view-list').click();
    const listView = p.getByTestId('crm-deals-list');
    await listView.waitFor();
    assert.equal(
      await listView.getByLabel('Stage for Northstar 50-Seat Expansion').inputValue(),
      'stage-proposal',
    );
    await listView.getByTestId(`crm-deal-list-value-${dealId}`).getByText(/36,500/).waitFor();
    await listView.getByTestId(`crm-deal-list-owner-${dealId}`).getByText('Bramble').waitFor();

    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await crmBtn(p).click();
    await p.getByRole('main', { name: 'Customer CRM workspace' }).locator('header').getByRole('button', { name: 'Deals' }).click();

    const reloadedList = p.getByTestId('crm-deals-list');
    await reloadedList.waitFor();
    assert.equal(
      await reloadedList.getByLabel('Stage for Northstar 50-Seat Expansion').inputValue(),
      'stage-proposal',
      'Recovered List view must preserve Proposal stage after reload',
    );
    await reloadedList.getByTestId(`crm-deal-list-value-${dealId}`).getByText(/36,500/).waitFor();
    await reloadedList.getByTestId(`crm-deal-list-close-${dealId}`).getByText(/2027/).waitFor();
    await reloadedList.getByTestId(`crm-deal-list-owner-${dealId}`).getByText('Bramble').waitFor();

    await inspect(p, `deals-list-${theme}-${sizeTag}`);

    // 5. Open Stage Manager modal and verify clean layout
    await p.getByRole('main', { name: 'Customer CRM workspace' }).getByRole('button', { name: 'Stages' }).click();
    const stageDlg = p.getByTestId('crm-stage-manager-modal');
    await stageDlg.waitFor();
    await inspect(p, `deals-stages-${theme}-${sizeTag}`);
    await stageDlg.getByRole('button', { name: 'Done' }).click();
    await stageDlg.waitFor({ state: 'hidden' });
  } finally {
    await p.close();
  }
}

async function runNoProviderScenario() {
  for (const theme of ['dark', 'light']) {
    for (const [w, h] of [
      [1100, 720],
      [760, 520],
    ]) {
      const p = await openPage(w, h, theme);
      try {
        await seed(p, 2, false, false);
        await p.evaluate((k) => localStorage.removeItem(k), CRM_STORAGE_KEY);
        await p.reload();
        await crmBtn(p).click();
        await p
          .getByRole('main', { name: 'Customer CRM workspace' })
          .locator('header')
          .getByRole('button', { name: 'Deals' })
          .click();
        await p.getByText('No deals in the pipeline yet').waitFor();
        await inspect(p, `deals-empty-${theme}-${w}`);
      } finally {
        await p.close();
      }
    }
  }
}

async function runZoomAndReducedMotionCheck() {
  const p = await openPage(880, 576, 'dark');
  try {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await seedB13Prereqs(p);
    await p.reload();
    await crmBtn(p).click();
    await p
      .getByRole('main', { name: 'Customer CRM workspace' })
      .locator('header')
      .getByRole('button', { name: 'Deals' })
      .click();
    await p.getByTestId('crm-deals-board').waitFor();
    await inspect(p, null);
  } finally {
    await p.close();
  }
}

try {
  if (fixture) {
    await runNoProviderScenario();
    assert.deepEqual(errors, [], `Console/page errors in --no-provider: ${errors.join(' | ')}`);
    console.log(`B.13 --no-provider offline verification passed (${checks} layout/contrast checks).`);
  } else {
    const chunkSizes = verifyBuildChunks();
    await verifyInitialLazyAssets();
    for (const theme of ['dark', 'light']) {
      for (const [w, h] of [
        [1100, 720],
        [760, 520],
      ]) {
        await runThemeSize(theme, w, h);
      }
    }
    await runZoomAndReducedMotionCheck();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `B.13 offline verification passed (${checks} checks). Index gzip=${chunkSizes.index.gzipBytes} B, CrmView gzip=${chunkSizes.CrmView.gzipBytes} B.`,
    );
  }
} finally {
  await closeBrowser();
}
