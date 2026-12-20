// Offline desktop acceptance walkthrough for Bucket B.12:
// Contacts, companies and communication history — create a company with two contacts,
// link notes, permitted B.04 Gmail messages, B.09/B.10 Library files, and Team chat
// conversations to the exact person, confirm strict person isolation & company roll-up,
// verify live duplicate detection (blocking exact email duplicates) + non-destructive merge
// preserving strictest opt-out consent, verify complete history persists after page reload,
// verify 8-item primary rail vertical fit at 760x520 & 880x576, and zero CRM startup JS.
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

const LIBRARY_STORAGE_KEY = 'mbots-v2-library-preview-v1';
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
      // Verify every primary navigation rail button (8 top items + Settings) fits vertically inside vh!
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
        problems.push('Technical jargon leaked into CRM main UI');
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
          'main header button, main header h1, main header select, main section button, main section h2, main section h3, main section h4, [role="dialog"] button, [role="dialog"] h2',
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
          if (rect.bottom < 0 || rect.top > vh) continue;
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

async function seedB12Prereqs(p) {
  await seed(p, 2, false, false);
  await p.evaluate(
    ({ dbKey, LIBRARY_STORAGE_KEY, CRM_STORAGE_KEY }) => {
      localStorage.removeItem(CRM_STORAGE_KEY);
      const db = JSON.parse(localStorage.getItem(dbKey));
      const now = Date.now();
      const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];

      // Connected Gmail app + confirmed B.04 approval sent to sarah@northstar.io
      db.connectedApps = [
        {
          id: 'app-gmail-1',
          kind: 'composio',
          slug: 'gmail',
          name: 'Gmail',
          category: 'email',
          iconKey: 'gmail',
          status: 'connected',
          configJson: '{}',
          tools: [],
          lastTestedAt: now - 30_000,
          lastError: null,
          createdAt: now - 86_400_000,
          updatedAt: now - 30_000,
        },
      ];
      db.actionApprovals = [
        {
          id: 'ap-gmail-sarah',
          threadId: null,
          channelId: null,
          messageId: null,
          minionId: bramble.id,
          minionName: bramble.name,
          minionRoleName: 'Sales Executive',
          minionCharacterId: bramble.characterId,
          minionPaletteId: bramble.paletteId,
          appId: 'app-gmail-1',
          appName: 'Gmail',
          appIconKey: 'gmail',
          toolName: 'gmail_send_email',
          actionTitle: 'Send Q1 Expansion Quote',
          riskLevel: 'send',
          summaryFields: [
            { label: 'To', value: 'sarah@northstar.io' },
            { label: 'Subject', value: 'Re: Q1 Expansion Quote' },
            { label: 'Message', value: 'Sharing our updated 50-seat enterprise pricing proposal.' },
          ],
          status: 'completed',
          decisionNote: null,
          resultSummary: 'Email delivered to sarah@northstar.io',
          createdAt: now - 3_600_000,
          decidedAt: now - 3_550_000,
          completedAt: now - 3_500_000,
        },
      ];
      localStorage.setItem(dbKey, JSON.stringify(db));

      const csv = 'Tier,Monthly,Seats\nEnterprise,$1200/mo,50\n';
      const bytes = new TextEncoder().encode(csv);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const b64 = btoa(bin);

      localStorage.setItem(
        LIBRARY_STORAGE_KEY,
        JSON.stringify({
          folders: [],
          items: [
            {
              id: 'item-northstar-price',
              title: 'Northstar Price Sheet',
              filename: 'Northstar-Price-Sheet.csv',
              ext: 'csv',
              fileCategory: 'spreadsheet',
              mimeType: 'text/csv',
              byteSize: csv.length,
              sha256: '1111111111111111111111111111111111111111111111111111111111111111',
              sourceKind: 'upload',
              storageKind: 'managed_upload',
              relPath: '.library/versions/item-northstar-price/v1/Northstar-Price-Sheet.csv',
              folderId: null,
              minionId: null,
              minionNameSnapshot: null,
              minionRoleSnapshot: null,
              minionArchived: false,
              threadId: null,
              messageId: null,
              channelId: null,
              automationId: null,
              automationNameSnapshot: null,
              automationRunId: null,
              workflowId: null,
              workflowNameSnapshot: null,
              snippet: 'Enterprise $1200/mo 50 seats',
              missingOnDisk: false,
              currentVersion: 1,
              knowledgeScope: 'team',
              requiresIsolation: false,
              createdAt: now - 7_200_000,
              updatedAt: now - 7_200_000,
              modifiedAt: now - 7_200_000,
            },
          ],
          versions: [
            {
              id: 'ver-ns-1',
              itemId: 'item-northstar-price',
              versionNumber: 1,
              filename: 'Northstar-Price-Sheet.csv',
              ext: 'csv',
              fileCategory: 'spreadsheet',
              mimeType: 'text/csv',
              byteSize: csv.length,
              sha256: '1111111111111111111111111111111111111111111111111111111111111111',
              storageKind: 'managed_upload',
              relPath: '.library/versions/item-northstar-price/v1/Northstar-Price-Sheet.csv',
              snippet: 'Enterprise $1200/mo 50 seats',
              changeNote: 'Initial price sheet',
              restoredFromVersion: null,
              createdBy: 'Owner',
              createdAt: now - 7_200_000,
            },
          ],
          grants: [],
          events: [],
          payloadBase64ById: {
            'item-northstar-price': b64,
            'item-northstar-price:v1': b64,
          },
        }),
      );
    },
    { dbKey, LIBRARY_STORAGE_KEY, CRM_STORAGE_KEY },
  );
}

async function runThemeSize(theme, width, height) {
  const sizeTag = `${width}`;
  const p = await openPage(width, height, theme);
  try {
    await seedB12Prereqs(p);
    await p.reload();
    await composer(p, 'Bramble').waitFor();

    // 1. Open CRM from primary rail and create Northstar Robotics
    await crmBtn(p).click();
    const main = p.getByRole('main', { name: 'Customer CRM workspace' });
    await main.waitFor();

    await main.locator('header').getByRole('button', { name: 'New company' }).click();
    const coModal = p.getByTestId('crm-company-modal');
    await coModal.waitFor();
    await coModal.getByLabel('Company name').fill('Northstar Robotics');
    await coModal.getByLabel('Website domain').fill('https://www.northstar.io/');
    await coModal.getByLabel('Industry').fill('Robotics');
    await coModal.getByLabel('Location').fill('San Francisco, CA');
    await coModal.getByRole('button', { name: 'Create company' }).click();
    await coModal.waitFor({ state: 'hidden' });

    const coCard = p.getByTestId('crm-company-card');
    await coCard.waitFor();

    // 2. Add Sarah Chen directly under Northstar Robotics
    await coCard.getByRole('button', { name: 'Add contact' }).click();
    const ctModal1 = p.getByTestId('crm-contact-modal');
    await ctModal1.waitFor();
    await ctModal1.getByLabel('Full name').fill('Sarah Chen');
    await ctModal1.getByLabel('Role / title').fill('VP Operations');
    await ctModal1.getByLabel('Email').fill('sarah@northstar.io');
    await ctModal1.getByLabel('Outreach consent').selectOption('opted_in');
    await ctModal1.getByRole('button', { name: 'Add contact' }).click();
    await ctModal1.waitFor({ state: 'hidden' });
    await p.getByTestId('crm-contact-card').getByText('Sarah Chen').waitFor();

    // 3. Link all four history types to Sarah Chen
    // (a) Call Note
    await main.getByRole('button', { name: 'Add note' }).click();
    const noteBox = p.getByTestId('crm-note-composer');
    await noteBox.getByRole('button', { name: 'call' }).click();
    await noteBox.getByLabel('Note title').fill('Q1 Expansion Call');
    await noteBox.getByLabel('Note details').fill('Sarah requested 50-seat enterprise pricing by Friday.');
    await noteBox.getByRole('button', { name: 'Save note' }).click();
    await p.getByTestId('crm-history-timeline').getByText('Q1 Expansion Call').waitFor();

    // (b) Permitted Gmail message (from connected Gmail app)
    await main.getByRole('button', { name: 'Link message', exact: true }).click();
    const msgBox = p.getByTestId('crm-message-linker');
    await msgBox.getByText('Re: Q1 Expansion Quote').waitFor();
    await msgBox.getByRole('button', { name: 'Link', exact: true }).click();
    await p.getByTestId('crm-history-timeline').getByText('Re: Q1 Expansion Quote').waitFor();

    // (c) Library file (Northstar Price Sheet)
    await main.getByRole('button', { name: 'Link file' }).click();
    const fileBox = p.getByTestId('crm-file-linker');
    await fileBox.getByLabel('Choose Library file to link').waitFor();
    await fileBox.getByRole('button', { name: 'Link file' }).click();
    await p.getByTestId('crm-history-timeline').getByText(/Northstar Price Sheet/).waitFor();

    // (d) Team chat conversation
    await main.getByRole('button', { name: 'Link chat' }).click();
    const chatBox = p.getByTestId('crm-conversation-linker');
    await chatBox.getByLabel('Choose conversation to link').waitFor();
    await chatBox.getByRole('button', { name: 'Link conversation' }).click();
    await p.getByTestId('crm-history-timeline').getByText(/Bramble ·/).waitFor();
    await p.getByTestId('crm-history-timeline').getByText('Communication history (4)').waitFor();

    await inspect(p, `crm-contact-history-${theme}-${sizeTag}`);

    // 4. Return to Northstar Robotics & add Contact #2: Marcus Rivera
    await p.getByTestId('crm-contact-card').getByRole('button', { name: 'Northstar Robotics' }).click();
    await coCard.waitFor();
    await coCard.getByRole('button', { name: 'Add contact' }).click();
    const ctModal2 = p.getByTestId('crm-contact-modal');
    await ctModal2.waitFor();
    await ctModal2.getByLabel('Full name').fill('Marcus Rivera');
    await ctModal2.getByLabel('Role / title').fill('Procurement Lead');
    await ctModal2.getByLabel('Email').fill('marcus@northstar.io');
    await ctModal2.getByRole('button', { name: 'Add contact' }).click();
    await ctModal2.waitFor({ state: 'hidden' });
    await p.getByTestId('crm-contact-card').getByText('Marcus Rivera').waitFor();

    // Verify Marcus does NOT see Sarah's personal history
    assert.equal(
      await p.getByTestId('crm-history-timeline').getByText('Q1 Expansion Call').count(),
      0,
      'Marcus must not inherit Sarah personal notes',
    );
    await main.getByRole('button', { name: 'Add note' }).click();
    const mNote = p.getByTestId('crm-note-composer');
    await mNote.getByLabel('Note title').fill('SOC2 Security Review');
    await mNote.getByLabel('Note details').fill('Marcus confirmed legal review starts Monday.');
    await mNote.getByRole('button', { name: 'Save note' }).click();
    await p.getByTestId('crm-history-timeline').getByText('SOC2 Security Review').waitFor();

    // Jump back to Northstar Robotics company overview (2 people, 5 combined attributed items)
    await p.getByTestId('crm-contact-card').getByRole('button', { name: 'Northstar Robotics' }).click();
    await coCard.getByText('People at Northstar Robotics (2)').waitFor();
    await p.getByTestId('crm-history-timeline').getByText('Communication history (5)').waitFor();
    await inspect(p, `crm-company-overview-${theme}-${sizeTag}`);

    // 5. Check duplicate guard: exact email duplicate warning disables submit!
    await main.locator('header').getByRole('button', { name: 'New contact' }).click();
    const dupModal = p.getByTestId('crm-contact-modal');
    await dupModal.waitFor();
    await dupModal.getByLabel('Full name').fill('Sarah Duplicate');
    await dupModal.getByLabel('Email').fill('SARAH@northstar.io');
    await dupModal.getByTestId('crm-duplicate-warning').waitFor();
    assert.equal(
      await dupModal.getByRole('button', { name: 'Add contact' }).isDisabled(),
      true,
      'Exact email duplicate must disable creation',
    );
    await inspect(p, `crm-duplicate-guard-${theme}-${sizeTag}`);

    // Clear email -> create soft duplicate with opted_out consent & merge into Sarah Chen!
    await dupModal.getByLabel('Full name').fill('Sarah Chen');
    await dupModal.getByLabel('Email').fill('');
    await dupModal.getByLabel('Outreach consent').selectOption('opted_out');
    await dupModal.getByRole('button', { name: 'Add contact' }).click();
    await dupModal.waitFor({ state: 'hidden' });

    // Add a note on the duplicate and merge into primary sarah@northstar.io
    await main.getByRole('button', { name: 'Add note' }).click();
    const dupNote = p.getByTestId('crm-note-composer');
    await dupNote.getByLabel('Note title').fill('Duplicate Contact Note');
    await dupNote.getByLabel('Note details').fill('Preserved across non-destructive merge.');
    await dupNote.getByRole('button', { name: 'Save note' }).click();
    await p.getByTestId('crm-history-timeline').getByText('Duplicate Contact Note').waitFor();

    await p.getByTestId('crm-contact-card').getByRole('button', { name: 'Merge' }).click();
    const mergeDlg = p.getByTestId('crm-merge-modal');
    await mergeDlg.waitFor();
    // Pick Sarah Chen (sarah@northstar.io) as surviving target
    const sarahOptValue = await mergeDlg.evaluate(() => {
      const sel = document.getElementById('crm-merge-target');
      const opt = Array.from(sel.options).find((o) => o.text.includes('sarah@northstar.io'));
      return opt ? opt.value : '';
    });
    assert.ok(sarahOptValue, 'Surviving Sarah Chen option must exist in merge modal');
    await mergeDlg.locator('#crm-merge-target').selectOption(sarahOptValue);
    await mergeDlg.getByRole('button', { name: 'Merge records' }).click();
    await mergeDlg.waitFor({ state: 'hidden' });

    // Surviving Sarah Chen now has sarah@northstar.io, Opted out consent, and all 5 items!
    await p.getByTestId('crm-contact-card').getByText('sarah@northstar.io').waitFor();
    await p.getByTestId('crm-contact-consent-badge').getByText('Opted out').waitFor();
    await p.getByTestId('crm-history-timeline').getByText('Communication history (5)').waitFor();
    await inspect(p, `crm-merged-history-${theme}-${sizeTag}`);

    // 6. Full page reload -> confirm all records & history survive restart cleanly!
    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await crmBtn(p).click();
    const reloadedDir = p.getByTestId('crm-directory-list');
    await reloadedDir.getByText('Sarah Chen').waitFor();
    await reloadedDir.getByText('Marcus Rivera').waitFor();
    await reloadedDir.getByText('Sarah Chen').click();
    await p.getByTestId('crm-history-timeline').getByText('Communication history (5)').waitFor();
    await p.getByTestId('crm-contact-consent-badge').getByText('Opted out').waitFor();

    // Verify Open in Library deep jump works cleanly
    await p.getByTestId('crm-history-timeline').getByRole('button', { name: 'Open in Library' }).click();
    await p.getByTestId('library-preview-pane').waitFor();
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
        await p.getByText('No contacts yet').waitFor();
        await inspect(p, `crm-empty-${theme}-${w}`);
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
    await seedB12Prereqs(p);
    await p.reload();
    await crmBtn(p).click();
    await p.getByRole('main', { name: 'Customer CRM workspace' }).waitFor();
    await inspect(p, null);
  } finally {
    await p.close();
  }
}

try {
  if (fixture) {
    await runNoProviderScenario();
    assert.deepEqual(errors, [], `Console/page errors in --no-provider: ${errors.join(' | ')}`);
    console.log(`B.12 --no-provider offline verification passed (${checks} layout/contrast checks).`);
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
      `B.12 offline verification passed (${checks} checks). Index gzip=${chunkSizes.index.gzipBytes} B, CrmView gzip=${chunkSizes.CrmView.gzipBytes} B.`,
    );
  }
} finally {
  await closeBrowser();
}
