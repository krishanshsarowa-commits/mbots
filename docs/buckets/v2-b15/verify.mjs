// Offline desktop acceptance walkthrough for Bucket B.15:
// AI research, explainable lead scoring, multi-currency weighted forecasts and sales reports —
// inspect sources, correct an inaccurate risk input and watch suggested score recalculate,
// override the lead score without changing manual stage probability, survive reload,
// verify per-currency stage totals, Monthly/Quarterly expected close periods, separate
// actual won revenue, and inline drill-down tracing back to exact underlying deals,
// check light/dark at 1100x720, 760x520, and 880x576 (125% zoom + reduced motion),
// and verify zero startup CRM/Reports JS.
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
        problems.push('Technical jargon leaked into Reports / Lead Score UI');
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

async function seedB15Workspace(p) {
  await seed(p, 2, false, false);
  await p.evaluate(
    ({ dbKey, CRM_STORAGE_KEY, LIBRARY_STORAGE_KEY }) => {
      const db = JSON.parse(localStorage.getItem(dbKey));
      const now = Date.now();
      const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];
      const mochi = db.minions.find((m) => m.name === 'Mochi') || db.minions[1] || bramble;
      bramble.roleId = 'sales';
      if (mochi && mochi.id !== bramble.id) mochi.roleId = 'ops';
      localStorage.setItem(dbKey, JSON.stringify(db));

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
              byteSize: 84,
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
              snippet: 'Tier,Seats,Annual USD Enterprise 50 $36500',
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
              byteSize: 84,
              sha256: 'abc123v1',
              storageKind: 'managed_upload',
              relPath: '.library/versions/lib-price-sheet/v1/northstar-price-sheet.csv',
              snippet: 'Tier,Seats,Annual USD Enterprise 50 $36500',
              changeNote: 'Initial enterprise pricing',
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
            'lib-price-sheet:v1': btoa('Tier,Seats,Annual USD\nEnterprise,50,$36500\n'),
          },
        }),
      );

      const wonClosedAt = Date.UTC(2027, 1, 14, 15, 0, 0);
      const lostClosedAt = Date.UTC(2027, 1, 18, 12, 0, 0);

      localStorage.setItem(
        CRM_STORAGE_KEY,
        JSON.stringify({
          companies: [
            {
              id: 'co-northstar',
              name: 'Northstar Studio',
              domain: 'northstar.studio',
              industry: 'Design Systems',
              location: 'San Francisco, CA',
              summary: '50-seat product design team upgrading from pilot.',
              ownerMinionId: bramble.id,
              archived: false,
              createdAt: now - 200_000,
              updatedAt: now - 100_000,
            },
            {
              id: 'co-berlin',
              name: 'Berlin Retail GmbH',
              domain: 'berlinretail.de',
              industry: 'Retail Tech',
              location: 'Berlin, DE',
              summary: 'European multi-store rollout evaluation.',
              ownerMinionId: mochi.id,
              archived: false,
              createdAt: now - 180_000,
              updatedAt: now - 90_000,
            },
          ],
          contacts: [
            {
              id: 'ct-sarah',
              companyId: 'co-northstar',
              fullName: 'Sarah Chen',
              jobTitle: 'Founder',
              email: 'sarah@northstar.studio',
              phone: '+1 415 555 0191',
              preferredChannel: 'email',
              consentStatus: 'opted_in',
              notesSummary: 'Executive sponsor and final buyer.',
              ownerMinionId: bramble.id,
              archived: false,
              createdAt: now - 190_000,
              updatedAt: now - 95_000,
            },
          ],
          activities: [
            {
              id: 'act-file-1',
              companyId: 'co-northstar',
              contactId: 'ct-sarah',
              dealId: 'deal-northstar',
              kind: 'file',
              title: 'Northstar Price Sheet',
              body: 'Enterprise pricing sheet reviewed with Sarah.',
              direction: null,
              appId: null,
              appNameSnapshot: null,
              externalMessageId: null,
              externalThreadRef: null,
              senderRef: null,
              recipientRef: null,
              libraryItemId: 'lib-price-sheet',
              libraryTitleSnapshot: 'Northstar Price Sheet',
              libraryVersionNumber: 1,
              threadId: null,
              channelId: null,
              minionId: bramble.id,
              minionNameSnapshot: bramble.name,
              authorKind: 'owner',
              occurredAt: now - 60_000,
              createdAt: now - 60_000,
            },
            {
              id: 'act-call-1',
              companyId: 'co-northstar',
              contactId: 'ct-sarah',
              dealId: 'deal-northstar',
              kind: 'call',
              title: 'Security & onboarding review call',
              body: 'Confirmed SSO requirements and March rollout target.',
              direction: null,
              appId: null,
              appNameSnapshot: null,
              externalMessageId: null,
              externalThreadRef: null,
              senderRef: null,
              recipientRef: null,
              libraryItemId: null,
              libraryTitleSnapshot: null,
              libraryVersionNumber: null,
              threadId: null,
              channelId: null,
              minionId: bramble.id,
              minionNameSnapshot: bramble.name,
              authorKind: 'owner',
              occurredAt: now - 50_000,
              createdAt: now - 50_000,
            },
          ],
          stages: [
            {
              id: 'stage-lead',
              name: 'Lead',
              sortOrder: 0,
              outcome: 'open',
              defaultProbability: 10,
              isSystem: true,
              createdAt: now - 300_000,
              updatedAt: now - 300_000,
            },
            {
              id: 'stage-qualified',
              name: 'Qualified',
              sortOrder: 1,
              outcome: 'open',
              defaultProbability: 25,
              isSystem: false,
              createdAt: now - 300_000,
              updatedAt: now - 300_000,
            },
            {
              id: 'stage-proposal',
              name: 'Proposal',
              sortOrder: 2,
              outcome: 'open',
              defaultProbability: 50,
              isSystem: false,
              createdAt: now - 300_000,
              updatedAt: now - 300_000,
            },
            {
              id: 'stage-negotiation',
              name: 'Negotiation',
              sortOrder: 3,
              outcome: 'open',
              defaultProbability: 75,
              isSystem: false,
              createdAt: now - 300_000,
              updatedAt: now - 300_000,
            },
            {
              id: 'stage-won',
              name: 'Won',
              sortOrder: 4,
              outcome: 'won',
              defaultProbability: 100,
              isSystem: true,
              createdAt: now - 300_000,
              updatedAt: now - 300_000,
            },
            {
              id: 'stage-lost',
              name: 'Lost',
              sortOrder: 5,
              outcome: 'lost',
              defaultProbability: 0,
              isSystem: true,
              createdAt: now - 300_000,
              updatedAt: now - 300_000,
            },
          ],
          deals: [
            {
              id: 'deal-northstar',
              title: 'Northstar 50-Seat Expansion',
              companyId: 'co-northstar',
              primaryContactId: 'ct-sarah',
              stageId: 'stage-proposal',
              amountMinor: 3_650_000,
              currency: 'USD',
              manualProbability: 65,
              expectedCloseDate: '2027-03-31',
              closedAt: null,
              closeReason: '',
              ownerMinionId: bramble.id,
              ownerMinionNameSnapshot: bramble.name,
              ownerMinionRoleSnapshot: 'Sales',
              nextStep: 'Finalize enterprise security addendum',
              summary: '50-seat annual upgrade from pilot.',
              archived: false,
              createdAt: now - 150_000,
              updatedAt: now - 40_000,
            },
            {
              id: 'deal-addon',
              title: 'Northstar Unscheduled Add-on',
              companyId: 'co-northstar',
              primaryContactId: 'ct-sarah',
              stageId: 'stage-lead',
              amountMinor: 1_000_000,
              currency: 'USD',
              manualProbability: null,
              expectedCloseDate: null,
              closedAt: null,
              closeReason: '',
              ownerMinionId: bramble.id,
              ownerMinionNameSnapshot: bramble.name,
              ownerMinionRoleSnapshot: 'Sales',
              nextStep: 'Confirm team training scope',
              summary: 'Optional design-ops workshops.',
              archived: false,
              createdAt: now - 140_000,
              updatedAt: now - 45_000,
            },
            {
              id: 'deal-berlin',
              title: 'Berlin Retail Rollout',
              companyId: 'co-berlin',
              primaryContactId: null,
              stageId: 'stage-qualified',
              amountMinor: 850_000,
              currency: 'EUR',
              manualProbability: null,
              expectedCloseDate: '2027-04-15',
              closedAt: null,
              closeReason: '',
              ownerMinionId: mochi.id,
              ownerMinionNameSnapshot: mochi.name,
              ownerMinionRoleSnapshot: 'Operations',
              nextStep: 'Share EU data processing terms',
              summary: 'Initial 12-store deployment.',
              archived: false,
              createdAt: now - 130_000,
              updatedAt: now - 42_000,
            },
            {
              id: 'deal-won',
              title: 'Northstar Pilot Onboarding',
              companyId: 'co-northstar',
              primaryContactId: 'ct-sarah',
              stageId: 'stage-won',
              amountMinor: 1_200_000,
              currency: 'USD',
              manualProbability: null,
              expectedCloseDate: '2027-02-14',
              closedAt: wonClosedAt,
              closeReason: 'Signed annual order form',
              ownerMinionId: bramble.id,
              ownerMinionNameSnapshot: bramble.name,
              ownerMinionRoleSnapshot: 'Sales',
              nextStep: 'Completed',
              summary: 'Initial 10-seat pilot.',
              archived: false,
              createdAt: now - 250_000,
              updatedAt: now - 30_000,
            },
            {
              id: 'deal-lost',
              title: 'Legacy Migration Package',
              companyId: 'co-northstar',
              primaryContactId: 'ct-sarah',
              stageId: 'stage-lost',
              amountMinor: 500_000,
              currency: 'USD',
              manualProbability: null,
              expectedCloseDate: '2027-02-18',
              closedAt: lostClosedAt,
              closeReason: 'Handled internally',
              ownerMinionId: bramble.id,
              ownerMinionNameSnapshot: bramble.name,
              ownerMinionRoleSnapshot: 'Sales',
              nextStep: '',
              summary: 'Custom import assistance.',
              archived: false,
              createdAt: now - 240_000,
              updatedAt: now - 35_000,
            },
          ],
          followups: [],
          followupDecisions: [],
          followupDeliveries: [],
          researchNotes: [
            {
              id: 'rn-risk-budget',
              dealId: 'deal-northstar',
              companyId: 'co-northstar',
              contactId: 'ct-sarah',
              category: 'risk',
              factTitle: 'Budget timing delay risk',
              factSummary:
                'Early discovery note flagged possible Q2 finance freeze before CFO sign-off.',
              confidence: 'high',
              sourceKind: 'crm_activity',
              sourceLabel: 'Discovery call summary',
              sourceRef: 'company:co-northstar',
              sourceVersionNumber: null,
              authorKind: 'bot',
              authorName: bramble.name,
              minionId: bramble.id,
              verifiedByOwner: false,
              createdAt: now - 45_000,
              updatedAt: now - 45_000,
            },
          ],
          leadScores: {},
          scoreAuditEvents: [],
          dealsViewMode: 'board',
        }),
      );
    },
    { dbKey, CRM_STORAGE_KEY, LIBRARY_STORAGE_KEY },
  );
  await p.reload();
  await composer(p, 'Bramble').waitFor();
}

async function runB15Walkthrough({ theme, width, height, reducedMotion = false, tag }) {
  const p = await openPage(width, height, theme);
  try {
    if (reducedMotion) {
      await p.emulateMedia({ reducedMotion: 'reduce' });
    }
    await seedB15Workspace(p);

    // 1. Open CRM -> Deals -> inspect Northstar 50-Seat Expansion
    await crmBtn(p).click();
    await button(p, /^Deals$/i).click();
    await button(p, /^Northstar 50-Seat Expansion$/i).first().click();

    const intel = p.getByTestId('crm-deal-intelligence');
    await intel.waitFor();
    await intel.getByTestId('crm-refresh-research').click();
    await intel.getByText(/Northstar Price Sheet/i).first().waitFor();

    // Inspect source provenance on the risk note
    await intel.getByTestId('crm-inspect-source-rn-risk-budget').click();
    await intel.getByTestId('crm-source-details-rn-risk-budget').waitFor();

    const initialScore = Number(
      (await intel.getByTestId('crm-lead-score-value').innerText()).trim(),
    );
    assert.ok(Number.isFinite(initialScore), 'Initial suggested score must be numeric');

    // Verify stage probability card strictly shows 65% manual & $23,725 weighted
    const stageCardText = await intel.getByTestId('crm-stage-prob-card').innerText();
    assert.match(stageCardText, /65%/);
    assert.match(stageCardText, /Manual/i);
    assert.match(stageCardText, /\$23,725/);

    // Scroll Deal Intelligence cleanly to top of inspector for crisp capture
    await intel.scrollIntoViewIfNeeded();
    await paint(p);
    await inspect(p, tag ? `reports-research-${tag}` : '');

    // 2. Correct the inaccurate risk input -> verified budget signal
    await intel.getByTestId('crm-correct-research-rn-risk-budget').click();
    const editForm = intel.getByTestId('crm-edit-research-form');
    await editForm.waitFor();
    await editForm.getByLabel('Research category').selectOption('budget_signal');
    await editForm.getByLabel('Research confidence').selectOption('high');
    await editForm.getByLabel('Fact title').fill('Q1 budget confirmed by CFO');
    await editForm
      .getByLabel('Fact summary')
      .fill('CFO signed off on Q1 software budget for all 50 seats.');
    await editForm.getByLabel('Correction note').fill('Confirmed on sponsor call');
    await editForm.getByTestId('crm-save-research-correction').click();

    await intel.getByText('Q1 budget confirmed by CFO').waitFor();
    const scoreAfterFix = Number(
      (await intel.getByTestId('crm-lead-score-value').innerText()).trim(),
    );
    assert.ok(
      scoreAfterFix > initialScore,
      `Expected score after correcting risk to increase (${scoreAfterFix} > ${initialScore})`,
    );

    // 3. Override suggested lead score to 92 while stage probability stays 65% manual!
    await intel.getByTestId('crm-open-score-override').click();
    const overrideForm = intel.getByTestId('crm-score-override-form');
    await overrideForm.getByLabel('Override lead score').fill('92');
    await overrideForm.getByLabel('Override score reason').fill('Founder committed on Q1 rollout');
    await overrideForm.getByTestId('crm-save-score-override').click();

    await intel.getByTestId('crm-lead-score-override-badge').waitFor();
    assert.equal((await intel.getByTestId('crm-lead-score-value').innerText()).trim(), '92');
    const stageAfterOverride = await intel.getByTestId('crm-stage-prob-card').innerText();
    assert.match(stageAfterOverride, /65%/);
    assert.match(stageAfterOverride, /\$23,725/);

    // 4. Reload and confirm corrected input + override 92 + 65% stage probability survive restart
    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await crmBtn(p).click();
    await button(p, /^Deals$/i).click();
    await button(p, /^Northstar 50-Seat Expansion$/i).first().click();

    const reloadedIntel = p.getByTestId('crm-deal-intelligence');
    await reloadedIntel.waitFor();
    await reloadedIntel.getByText('Q1 budget confirmed by CFO').waitFor();
    assert.equal(
      (await reloadedIntel.getByTestId('crm-lead-score-value').innerText()).trim(),
      '92',
    );
    assert.match(await reloadedIntel.getByTestId('crm-stage-prob-card').innerText(), /65%/);

    await reloadedIntel.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await paint(p);
    await inspect(p, tag ? `reports-override-${tag}` : '');

    // 5. Switch to Reports tab -> verify separate USD & EUR forecasts and separate Actual Won
    await p.getByTestId('crm-tab-reports').click();
    const usdCard = p.getByTestId('crm-currency-report-USD');
    const eurCard = p.getByTestId('crm-currency-report-EUR');
    await usdCard.waitFor();
    await eurCard.waitFor();

    assert.match(await usdCard.getByTestId('crm-report-open-kpi-USD').innerText(), /\$46,500/);
    assert.match(await usdCard.getByTestId('crm-report-weighted-kpi-USD').innerText(), /\$24,725/);
    assert.match(await usdCard.getByTestId('crm-report-won-kpi-USD').innerText(), /\$12,000/);
    assert.match(await usdCard.getByTestId('crm-report-lost-kpi-USD').innerText(), /50%/);

    assert.match(await eurCard.getByTestId('crm-report-open-kpi-EUR').innerText(), /€8,500/);
    assert.match(await eurCard.getByTestId('crm-report-weighted-kpi-EUR').innerText(), /€2,125/);

    await p.getByTestId('crm-report-granularity-quarter').click();
    await usdCard.getByTestId('crm-report-period-row-USD-2027-Q1').waitFor();
    await paint(p);
    await inspect(p, tag ? `reports-overview-${tag}` : '');

    // 6. Trace Proposal stage row -> exact $36,500 × 65% = $23,725 arithmetic + separate Lead Score 92
    await usdCard.getByTestId('crm-report-stage-row-USD-stage-proposal').click();
    const tracePanel = p.getByTestId('crm-report-trace-panel');
    await tracePanel.waitFor();
    const traceText = await tracePanel.innerText();
    assert.match(traceText, /Northstar 50-Seat Expansion/);
    assert.match(traceText, /\$36,500 × 65% =/);
    assert.match(traceText, /\$23,725/);
    assert.match(traceText, /Lead score 92\/100 \(overridden\)/);
    assert.match(
      await tracePanel.getByTestId('crm-report-trace-footer').innerText(),
      /Gross \$36,500 · Weighted \$23,725/,
    );
    await tracePanel.scrollIntoViewIfNeeded();
    await paint(p);
    await inspect(p, tag ? `reports-trace-${tag}` : '');

    // Trace Unscheduled bucket & EUR Q2 & Separate Actual Won -> Inspect deal jump
    await usdCard.getByTestId('crm-report-period-row-USD-unscheduled').click();
    assert.match(await tracePanel.innerText(), /Northstar Unscheduled Add-on/);
    assert.match(await tracePanel.innerText(), /\$10,000 × 10% =/);

    await eurCard.getByTestId('crm-report-period-row-EUR-2027-Q2').click();
    assert.match(await tracePanel.innerText(), /Berlin Retail Rollout/);
    assert.match(await tracePanel.innerText(), /€8,500 × 25% =/);

    await usdCard.getByTestId('crm-report-won-kpi-USD').click();
    const wonTraceText = await tracePanel.innerText();
    assert.match(wonTraceText, /Northstar Pilot Onboarding/);
    assert.match(wonTraceText, /\$12,000/);
    assert.ok(!wonTraceText.includes('Northstar 50-Seat Expansion'));

    // Jump straight from trace panel into Deal Inspector
    await tracePanel.getByTestId('crm-trace-inspect-deal-won').click();
    await p.getByTestId('crm-deal-inspector').waitFor();
    assert.equal(await p.getByLabel('Deal title').inputValue(), 'Northstar Pilot Onboarding');
  } finally {
    await p.close();
  }
}

async function runNoProviderEmptyWalkthrough() {
  for (const [theme, w, h, tag] of [
    ['dark', 1100, 720, 'dark'],
    ['light', 1100, 720, 'light'],
    ['dark', 760, 520, 'dark-narrow'],
    ['light', 760, 520, 'light-narrow'],
  ]) {
    const p = await openPage(w, h, theme);
    try {
      await seed(p, 1, false, true);
      await p.evaluate((k) => localStorage.removeItem(k), CRM_STORAGE_KEY);
      await p.reload();
      await crmBtn(p).click();
      await p.getByTestId('crm-tab-reports').click();
      const empty = p.getByTestId('crm-reports-empty');
      await empty.waitFor();
      assert.match(await empty.innerText(), /No pipeline or revenue figures yet/i);
      await inspect(p, `reports-empty-${tag}`);
    } finally {
      await p.close();
    }
  }
}

try {
  const chunks = verifyBuildChunks();
  await verifyInitialLazyAssets();

  if (fixture) {
    await runNoProviderEmptyWalkthrough();
    assert.equal(errors.length, 0, `Unexpected errors: ${errors.join(' | ')}`);
    console.log(
      `PASS v2-b15 (--no-provider) — ${checks} checks, 0 console/page errors.`,
    );
  } else {
    await runB15Walkthrough({ theme: 'dark', width: 1100, height: 720, tag: 'dark' });
    await runB15Walkthrough({ theme: 'light', width: 1100, height: 720, tag: 'light' });
    await runB15Walkthrough({ theme: 'dark', width: 760, height: 520, tag: 'dark-narrow' });
    await runB15Walkthrough({ theme: 'light', width: 760, height: 520, tag: 'light-narrow' });
    await runB15Walkthrough({
      theme: 'dark',
      width: 880,
      height: 576,
      reducedMotion: true,
      tag: '',
    });

    assert.equal(errors.length, 0, `Unexpected errors: ${errors.join(' | ')}`);
    console.log(
      `PASS v2-b15 — ${checks} checks across dark/light/narrow/zoom/reduced-motion, 0 console/page errors. Entry gzip=${chunks.index.gzipBytes}B, CrmView gzip=${chunks.CrmView.gzipBytes}B`,
    );
  }
} finally {
  await closeBrowser();
}
