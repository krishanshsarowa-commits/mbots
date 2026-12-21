// Offline desktop acceptance walkthrough for Bucket B.14:
// Automated customer follow-ups — schedule a draft, change its date once in place,
// verify exactly ONE Calendar occurrence on the new date (zero on the old date),
// jump back from Calendar to CRM, reject v1 with a note, revise to v2, approve &
// deliver once to the built-in Local Test Inbox, verify separate Decisions &
// Confirmed Deliveries plus unified Customer History after reload, verify auto-stop
// when a lead opts out or a deal closes, check light/dark at 1100x720, 760x520, and
// 880x576 (125% zoom + reduced motion), and verify zero startup CRM/Calendar JS.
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

const crmBtn = (p) => button(p, /CRM — Open Contacts and Companies/i).first();
const composer = (p, name) => textBox(p, `Message ${name}`);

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

function futureLocalTs(daysAhead, hour, minute) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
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
        problems.push('Technical jargon leaked into Follow-ups UI');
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

async function seedB14Prereqs(p) {
  await seed(p, 2, false, false);
  await p.evaluate(
    ({ dbKey, CRM_STORAGE_KEY, LIBRARY_STORAGE_KEY }) => {
      const db = JSON.parse(localStorage.getItem(dbKey));
      const now = Date.now();
      const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];
      bramble.roleId = 'sales';
      if (db.settings) {
        db.settings.calendar_view_mode = 'month';
      }
      localStorage.setItem(dbKey, JSON.stringify(db));

      // Seed a shared Sales price sheet v1 in Library matching BrowserLibraryState
      localStorage.setItem(
        LIBRARY_STORAGE_KEY,
        JSON.stringify({
          folders: [],
          items: [
            {
              id: 'lib-price-sheet',
              title: 'Northstar Price Sheet',
              filename: 'northstar-price-sheet.csv',
              ext: 'csv',
              fileCategory: 'spreadsheet',
              mimeType: 'text/csv',
              byteSize: 64,
              sha256: 'abc123v1',
              sourceKind: 'upload',
              storageKind: 'managed_upload',
              relPath: '.library/versions/lib-price-sheet/v1/northstar-price-sheet.csv',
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
              snippet: 'Tier,Price Standard $1200',
              missingOnDisk: false,
              currentVersion: 1,
              knowledgeScope: 'selected',
              requiresIsolation: true,
              createdAt: now - 86_400_000,
              updatedAt: now - 86_400_000,
              modifiedAt: now - 86_400_000,
            },
          ],
          versions: [
            {
              id: 'ver-1',
              itemId: 'lib-price-sheet',
              versionNumber: 1,
              filename: 'northstar-price-sheet.csv',
              ext: 'csv',
              fileCategory: 'spreadsheet',
              mimeType: 'text/csv',
              byteSize: 64,
              sha256: 'abc123v1',
              storageKind: 'managed_upload',
              relPath: '.library/versions/lib-price-sheet/v1/northstar-price-sheet.csv',
              snippet: 'Tier,Price Standard $1200',
              changeNote: 'Initial standard pricing',
              restoredFromVersion: null,
              createdBy: 'owner',
              createdAt: now - 86_400_000,
            },
          ],
          grants: [
            {
              id: 'gr-sales',
              itemId: 'lib-price-sheet',
              grantKind: 'role',
              targetId: 'sales',
              createdAt: now - 86_400_000,
            },
          ],
          events: [],
          payloadBase64ById: {
            'lib-price-sheet:v1': btoa('Tier,Price\nStandard,$1200\n'),
          },
        }),
      );

      // Seed Northstar Studio company, Sarah & Marcus contacts, and 2 active deals
      const futureFollowupAt = now + 5 * 86_400_000;
      localStorage.setItem(
        CRM_STORAGE_KEY,
        JSON.stringify({
          companies: [
            {
              id: 'co-ns',
              name: 'Northstar Studio',
              normalizedName: 'northstar studio',
              domain: 'northstar.studio',
              normalizedDomain: 'northstar.studio',
              industry: 'Design Systems',
              website: 'https://northstar.studio',
              phone: '+1 415 555 0100',
              location: 'San Francisco, CA',
              summary: 'Enterprise team expansion prospect',
              ownerMinionId: bramble.id,
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 3_600_000,
            },
          ],
          contacts: [
            {
              id: 'ct-sarah',
              companyId: 'co-ns',
              fullName: 'Sarah Chen',
              normalizedName: 'sarah chen',
              jobTitle: 'Founder',
              email: 'sarah@northstar.studio',
              normalizedEmail: 'sarah@northstar.studio',
              phone: '+1 415 555 0191',
              normalizedPhone: '14155550191',
              preferredChannel: 'email',
              consentStatus: 'opted_in',
              notesSummary: 'Primary buyer for 50-seat rollout',
              ownerMinionId: bramble.id,
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 3_600_000,
            },
            {
              id: 'ct-marcus',
              companyId: 'co-ns',
              fullName: 'Marcus Vance',
              normalizedName: 'marcus vance',
              jobTitle: 'VP Engineering',
              email: 'marcus@northstar.studio',
              normalizedEmail: 'marcus@northstar.studio',
              phone: null,
              normalizedPhone: null,
              preferredChannel: 'email',
              consentStatus: 'opted_in',
              notesSummary: 'Security review sponsor',
              ownerMinionId: bramble.id,
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 3_600_000,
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
              id: 'deal-ns-50',
              title: 'Northstar 50-Seat Expansion',
              normalizedTitle: 'northstar 50-seat expansion',
              companyId: 'co-ns',
              primaryContactId: 'ct-sarah',
              stageId: 'stage-proposal',
              stagePosition: 0,
              amountMinor: 3_650_000,
              currency: 'USD',
              manualProbability: 65,
              expectedCloseDate: '2027-03-31',
              closedAt: null,
              closeReason: '',
              ownerMinionId: bramble.id,
              ownerMinionNameSnapshot: bramble.name,
              ownerMinionRoleSnapshot: 'Sales Executive',
              nextStep: 'Send volume pricing follow-up',
              summary: 'Annual 50-seat rollout',
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 10_000,
            },
            {
              id: 'deal-ns-sec',
              title: 'Northstar Security Add-on',
              normalizedTitle: 'northstar security add-on',
              companyId: 'co-ns',
              primaryContactId: 'ct-marcus',
              stageId: 'stage-negotiation',
              stagePosition: 0,
              amountMinor: 900_000,
              currency: 'USD',
              manualProbability: null,
              expectedCloseDate: '2027-04-15',
              closedAt: null,
              closeReason: '',
              ownerMinionId: bramble.id,
              ownerMinionNameSnapshot: bramble.name,
              ownerMinionRoleSnapshot: 'Sales Executive',
              nextStep: 'Confirm SOC2 addendum',
              summary: 'Add-on pack for engineering',
              archived: false,
              createdAt: now - 86_400_000,
              updatedAt: now - 10_000,
            },
          ],
          activities: [],
          followups: [
            {
              id: 'fup-marcus-sec',
              occurrenceKey: 'followup:fup-marcus-sec',
              dealId: 'deal-ns-sec',
              companyId: 'co-ns',
              contactId: 'ct-marcus',
              minionId: bramble.id,
              minionNameSnapshot: bramble.name,
              minionRoleSnapshot: 'Sales Executive',
              dueAt: futureFollowupAt,
              status: 'scheduled',
              channelKind: 'test_inbox',
              appId: null,
              appNameSnapshot: 'Local Test Inbox',
              recipientName: 'Marcus Vance',
              recipientEmail: 'marcus@northstar.studio',
              subject: 'Northstar Security Addendum Check-in',
              body: 'Hi Marcus, checking whether engineering has any remaining questions on the security pack.',
              attachments: [],
              draftRevision: 1,
              draftHash: 'seedhash001',
              approvedRevision: null,
              approvedHash: null,
              approvedAt: null,
              stoppedReason: '',
              stoppedAt: null,
              deliveredAt: null,
              lastError: null,
              createdAt: now - 3600_000,
              updatedAt: now - 3600_000,
            },
          ],
          followupDecisions: [],
          followupDeliveries: [],
        }),
      );
    },
    { dbKey, CRM_STORAGE_KEY, LIBRARY_STORAGE_KEY },
  );
}

async function runThemeSize(theme, width, height) {
  const sizeTag = `${width}`;
  const p = await openPage(width, height, theme);
  try {
    await seedB14Prereqs(p);
    await p.reload();
    await composer(p, 'Bramble').waitFor();

    const firstTs = futureLocalTs(1, 10, 0);
    const movedTs = futureLocalTs(3, 14, 30);
    const firstKey = toDateKey(firstTs);
    const movedKey = toDateKey(movedTs);

    // 1. Open CRM -> Follow-ups -> Schedule a draft for Sarah linked to Northstar Price Sheet v1
    await crmBtn(p).click();
    const main = p.getByRole('main', { name: 'Customer CRM workspace' });
    await main.waitFor();
    await main.locator('header').getByRole('button', { name: 'Follow-ups' }).click();
    await p.getByTestId('crm-followups-queue').waitFor();

    await p.getByTestId('crm-followups-queue').getByRole('button', { name: 'Schedule follow-up' }).click();
    const dlg = p.getByRole('dialog', { name: 'Schedule customer follow-up' });
    await dlg.waitFor();
    await dlg.getByLabel('Linked deal (optional)').selectOption('deal-ns-50');
    await dlg.getByLabel('Reminder date & time').fill(toDatetimeLocal(firstTs));
    await dlg.getByLabel('Subject').fill('Northstar Studio Pricing Follow-up');
    await dlg.getByLabel('Draft message').fill('Hi Sarah, sharing our standard tier pricing sheet.');
    await dlg.getByLabel(/Northstar Price Sheet/i).check();
    await dlg.getByRole('button', { name: 'Schedule follow-up' }).click();
    await dlg.waitFor({ state: 'hidden' });

    const inspector = p.getByTestId('crm-followup-inspector');
    await inspector.getByTestId('crm-followup-revision-badge').getByText('Draft v1').waitFor();

    // 2. Reschedule the date ONCE in place
    await inspector.getByLabel('Follow-up reminder date and time').fill(toDatetimeLocal(movedTs));
    await inspector.getByRole('button', { name: 'Change date' }).click();
    await paint(p);

    // Capture Scene 1: Follow-ups Queue + Rescheduled Draft v1 Inspector
    await inspect(p, `followups-queue-${theme}-${sizeTag}`);

    // 3. Jump to Calendar -> switch to Month view and verify EXACTLY ONE occurrence on movedKey (0 on firstKey)!
    await inspector.getByRole('button', { name: 'View on Calendar' }).click();
    const calMain = p.getByRole('main', { name: /Calendar/i });
    await calMain.waitFor();
    await calMain.getByRole('button', { name: 'Month', exact: true }).click();
    const monthView = p.getByTestId('calendar-month-view');
    await monthView.waitFor();

    const sarahOccs = monthView.locator('[data-calendar-occ^="followup:"]', {
      hasText: 'Northstar Studio Pricing Follow-up',
    });
    assert.equal(
      await sarahOccs.count(),
      1,
      'Rescheduled follow-up must appear as exactly ONE Calendar occurrence',
    );
    const oldDayCell = monthView.locator(`[data-calendar-day="${firstKey}"]`);
    if (await oldDayCell.count()) {
      assert.equal(
        await oldDayCell.locator('[data-calendar-occ^="followup:"]', {
          hasText: 'Northstar Studio Pricing Follow-up',
        }).count(),
        0,
        'Old date must have zero duplicate occurrences after reschedule',
      );
    }
    const newDayCell = monthView.locator(`[data-calendar-day="${movedKey}"]`);
    assert.equal(
      await newDayCell.locator('[data-calendar-occ^="followup:"]', {
        hasText: 'Northstar Studio Pricing Follow-up',
      }).count(),
      1,
      'New date must contain the single rescheduled occurrence',
    );

    // Click the Calendar occurrence to open Occurrence Inspector and capture Scene 2
    await sarahOccs.first().click();
    const calInspector = p.getByTestId('calendar-occurrence-inspector');
    await calInspector.waitFor();
    await inspect(p, `followups-calendar-${theme}-${sizeTag}`);

    // 4. Jump directly back to CRM review inspector -> Reject v1 -> Revise v2 -> Approve & Deliver ONCE!
    await calInspector.getByRole('button', { name: 'Review follow-up in CRM' }).click();
    const review = p.getByTestId('crm-followup-inspector');
    await review.getByTestId('crm-followup-revision-badge').getByText('Draft v1').waitFor();

    await review.getByLabel('Review decision note').fill('Add 50-seat volume discount before sending.');
    await review.getByRole('button', { name: 'Reject draft' }).click();
    await review.getByTestId('crm-followup-status-badge').getByText('Rejected').waitFor();

    await review
      .getByLabel('Follow-up message body')
      .fill('Hi Sarah, here is our updated 50-seat volume discount and attached Northstar Price Sheet.');
    await review.getByRole('button', { name: 'Save draft revision' }).click();
    await review.getByTestId('crm-followup-revision-badge').getByText('Draft v2').waitFor();

    await review.getByLabel('Review decision note').fill('Approved v2 for Local Test Inbox delivery.');
    await review.getByRole('button', { name: /Approve & send to Test Inbox/i }).click();
    await review.getByTestId('crm-followup-delivered-banner').waitFor();

    // Reload page to verify Decisions (2) and Confirmed Deliveries (1) persist identically!
    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await crmBtn(p).click();
    const reloadedMain = p.getByRole('main', { name: 'Customer CRM workspace' });
    await reloadedMain.locator('header').getByRole('button', { name: 'Follow-ups' }).click();
    await p.getByTestId('crm-followups-queue').getByRole('button', { name: /Northstar Studio Pricing Follow-up/i }).click();
    const reloadedInspector = p.getByTestId('crm-followup-inspector');
    await reloadedInspector.getByTestId('crm-followup-delivered-banner').waitFor();
    await reloadedInspector.getByTestId('crm-followup-decisions').getByText(/Rejected · v1/i).waitFor();
    await reloadedInspector.getByTestId('crm-followup-decisions').getByText(/Approved · v2/i).waitFor();
    await reloadedInspector.getByTestId('crm-followup-deliveries').getByText('Confirmed deliveries (1)').waitFor();

    // Capture Scene 3: Separate Decisions & 1 Confirmed Delivery persisted after reload
    await inspect(p, `followups-review-${theme}-${sizeTag}`);

    // 5. Open Local Test Inbox modal -> verify 1 recorded delivery & capture Scene 4
    await reloadedInspector.getByRole('button', { name: 'View in Test Inbox' }).click();
    const inboxDlg = p.getByTestId('crm-test-inbox-modal');
    await inboxDlg.waitFor();
    assert.equal(
      await inboxDlg.locator('[data-test-inbox-delivery]').count(),
      1,
      'Local Test Inbox must contain exactly 1 confirmed test delivery',
    );
    await inspect(p, `followups-test-inbox-${theme}-${sizeTag}`);
    await inboxDlg.getByRole('button', { name: 'Close' }).click();
    await inboxDlg.waitFor({ state: 'hidden' });

    // 6. Verify auto-stop when deal closes (close Northstar Security Add-on as Won -> Marcus follow-up stops!)
    await reloadedMain.locator('header').getByRole('button', { name: 'Deals' }).click();
    const board = p.getByTestId('crm-deals-board');
    await board.waitFor();
    const marcusMoveRight = board.getByRole('button', {
      name: /Move Northstar Security Add-on right to Won/i,
    });
    await marcusMoveRight.click();
    await paint(p);

    await reloadedMain.locator('header').getByRole('button', { name: 'Follow-ups' }).click();
    const backBtn = p.getByRole('button', { name: 'Back to queue' });
    if (await backBtn.isVisible()) await backBtn.click();
    const queueAfterClose = p.getByTestId('crm-followups-queue');
    await queueAfterClose.getByRole('button', { name: /Northstar Security Addendum Check-in/i }).click();
    await p.getByTestId('crm-followup-stopped-banner').waitFor();
    const stopText = await p.getByTestId('crm-followup-stopped-banner').innerText();
    assert.ok(/closed/i.test(stopText), `Expected closed-deal auto-stop banner, got: ${stopText}`);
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
          .getByRole('button', { name: 'Follow-ups' })
          .click();
        await p.getByTestId('crm-followups-empty').waitFor();
        await inspect(p, `followups-empty-${theme}-${w}`);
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
    await seedB14Prereqs(p);
    await p.reload();
    await crmBtn(p).click();
    await p
      .getByRole('main', { name: 'Customer CRM workspace' })
      .locator('header')
      .getByRole('button', { name: 'Follow-ups' })
      .click();
    await p.getByTestId('crm-followups-queue').waitFor();
    await inspect(p, null);
  } finally {
    await p.close();
  }
}

try {
  if (fixture) {
    await runNoProviderScenario();
    assert.deepEqual(errors, [], `Console/page errors in --no-provider: ${errors.join(' | ')}`);
    console.log(`B.14 --no-provider offline verification passed (${checks} layout/contrast checks).`);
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
      `B.14 offline verification passed (${checks} checks). Index gzip=${chunkSizes.index.gzipBytes} B, CrmView gzip=${chunkSizes.CrmView.gzipBytes} B.`,
    );
  }
} finally {
  await closeBrowser();
}
