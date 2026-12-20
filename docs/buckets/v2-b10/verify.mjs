// Offline desktop acceptance walkthrough for Bucket B.10:
// Versions and Shared Company Knowledge — publish price sheet to Sales only, verify
// permitted answer cites file + version with clickable Sources used jump, verify denied
// read for unpermitted Finance/CFO bot with zero leak, verify execution-isolation block on
// unisolated local CLIs (Codex/Antigravity) + Auto filtering to isolated providers,
// replace file (v2), preview historical v1, non-destructive restore (v3 from v1 keeping v2),
// revoke all access (keeping isolation active) + audit log, honest ProvidersView isolation
// labels, and zero Library startup JS.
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

const libraryBtn = (p) => button(p, /Library — Open Library/i).first();
const teamBtn = (p) => button(p, /^Team$/i).first();
const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'LibraryView-',
    'LibraryPreviewPane-',
    'browserLibrary-',
    'libraryApi-',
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
      if (document.documentElement.scrollWidth > vw + 1) {
        problems.push(`Horizontal overflow: ${document.documentElement.scrollWidth} > ${vw}`);
      }
      const bodyText = document.body.innerText || '';
      for (const forbidden of ['AGENTS.md', 'MEMORY.md', 'RUN-LOG.md', 'minion.json']) {
        if (bodyText.includes(forbidden)) {
          problems.push(`Internal workspace file "${forbidden}" leaked into UI!`);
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
          return { r: 244, g: 243, b: 239, a: 1 };
        };
        for (const el of document.querySelectorAll(
          'main button, main th, main td, main h1, main h2, main h3, main p, main select, aside[data-testid="library-preview-pane"] button, aside[data-testid="library-preview-pane"] h2, aside[data-testid="library-preview-pane"] h3',
        )) {
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.5)
            continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 12 || rect.height < 12) continue;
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

async function seedB10Workspace(p) {
  await seed(p, 3, false, false);
  await p.evaluate(({ dbKey, LIBRARY_STORAGE_KEY }) => {
    const db = JSON.parse(localStorage.getItem(dbKey));
    const now = Date.now();

    // Assign Bramble (Sales) & Mochi (CFO) to verified isolated OpenCode initially
    // (OpenCode & Codex are both ready in browser preview; OpenCode is isolated, Codex is unisolated)
    const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];
    const mochi = db.minions.find((m) => m.name === 'Mochi') || db.minions[1];
    bramble.roleId = 'sales';
    bramble.providerId = 'opencode';
    bramble.providerAccountId = 'sys-opencode';
    bramble.modelId = 'opencode/big-pickle';
    bramble.modelSelectionMode = 'fixed';

    mochi.roleId = 'cfo';
    mochi.providerId = 'opencode';
    mochi.providerAccountId = 'sys-opencode';
    mochi.modelId = 'opencode/big-pickle';
    mochi.modelSelectionMode = 'fixed';
    localStorage.setItem(dbKey, JSON.stringify(db));

    const toB64 = (text) => {
      const bytes = new TextEncoder().encode(text);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    };

    const priceSheetV1 = [
      'Tier,Monthly Price,Annual Price,Included Seats,Discount Cap',
      'Starter,$240/mo,$2400/yr,5,10%',
      'Growth,$680/mo,$6800/yr,20,15%',
      'Enterprise,$1200/mo,$12000/yr,50,20%',
    ].join('\n');

    const handbookMd = [
      '# Northstar Company Handbook',
      '',
      '## Operating Principles',
      '- Every customer commitment must match the active Library price sheet.',
      '- Cite the exact document title and version number on pricing or policy answers.',
    ].join('\n');

    const boardNotesMd = [
      '# Confidential Q4 Board Compensation Draft',
      '',
      'Owner-only planning memo. Never shared with bots.',
    ].join('\n');

    const libState = {
      folders: [
        {
          id: 'folder-pricing',
          name: 'Sales & Pricing',
          parentId: null,
          createdAt: now - 5 * 86_400_000,
          updatedAt: now - 3_600_000,
        },
        {
          id: 'folder-company',
          name: 'Company Playbooks',
          parentId: null,
          createdAt: now - 10 * 86_400_000,
          updatedAt: now - 7_200_000,
        },
      ],
      items: [
        {
          id: 'item-price-sheet',
          title: 'Northstar Price Sheet',
          filename: 'Northstar-Price-Sheet.csv',
          ext: 'csv',
          fileCategory: 'spreadsheet',
          mimeType: 'text/csv',
          byteSize: priceSheetV1.length,
          sha256: '1111111111111111111111111111111111111111111111111111111111111111',
          sourceKind: 'upload',
          storageKind: 'managed_upload',
          relPath: '.library/versions/item-price-sheet/v1/Northstar-Price-Sheet.csv',
          folderId: 'folder-pricing',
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
          snippet: 'Tier Monthly Price Annual Price Starter $240/mo Growth $680/mo Enterprise $1200/mo',
          missingOnDisk: false,
          currentVersion: 1,
          knowledgeScope: 'private',
          requiresIsolation: false,
          createdAt: now - 3_600_000,
          updatedAt: now - 3_600_000,
          modifiedAt: now - 3_600_000,
        },
        {
          id: 'item-handbook',
          title: 'Northstar Company Handbook',
          filename: 'Northstar-Company-Handbook.md',
          ext: 'md',
          fileCategory: 'document',
          mimeType: 'text/markdown',
          byteSize: handbookMd.length,
          sha256: '2222222222222222222222222222222222222222222222222222222222222222',
          sourceKind: 'upload',
          storageKind: 'managed_upload',
          relPath: '.library/versions/item-handbook/v1/Northstar-Company-Handbook.md',
          folderId: 'folder-company',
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
          snippet: 'Northstar Company Handbook Operating Principles cite exact document title and version',
          missingOnDisk: false,
          currentVersion: 1,
          knowledgeScope: 'team',
          requiresIsolation: false,
          createdAt: now - 7_200_000,
          updatedAt: now - 7_200_000,
          modifiedAt: now - 7_200_000,
        },
        {
          id: 'item-board-memo',
          title: 'Q4 Board Compensation Draft',
          filename: 'q4-board-comp-draft.md',
          ext: 'md',
          fileCategory: 'document',
          mimeType: 'text/markdown',
          byteSize: boardNotesMd.length,
          sha256: '3333333333333333333333333333333333333333333333333333333333333333',
          sourceKind: 'upload',
          storageKind: 'managed_upload',
          relPath: '.library/versions/item-board-memo/v1/q4-board-comp-draft.md',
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
          snippet: 'Confidential Q4 Board Compensation Draft Owner-only planning memo',
          missingOnDisk: false,
          currentVersion: 1,
          knowledgeScope: 'private',
          requiresIsolation: false,
          createdAt: now - 10_800_000,
          updatedAt: now - 10_800_000,
          modifiedAt: now - 10_800_000,
        },
      ],
      versions: [
        {
          id: 'ver-ps-1',
          itemId: 'item-price-sheet',
          versionNumber: 1,
          filename: 'Northstar-Price-Sheet.csv',
          ext: 'csv',
          fileCategory: 'spreadsheet',
          mimeType: 'text/csv',
          byteSize: priceSheetV1.length,
          sha256: '1111111111111111111111111111111111111111111111111111111111111111',
          storageKind: 'managed_upload',
          relPath: '.library/versions/item-price-sheet/v1/Northstar-Price-Sheet.csv',
          snippet: 'Tier Monthly Price Annual Price Starter $240/mo Growth $680/mo Enterprise $1200/mo',
          changeNote: 'Initial Q4 price sheet',
          restoredFromVersion: null,
          createdBy: 'Owner',
          createdAt: now - 3_600_000,
        },
        {
          id: 'ver-hb-1',
          itemId: 'item-handbook',
          versionNumber: 1,
          filename: 'Northstar-Company-Handbook.md',
          ext: 'md',
          fileCategory: 'document',
          mimeType: 'text/markdown',
          byteSize: handbookMd.length,
          sha256: '2222222222222222222222222222222222222222222222222222222222222222',
          storageKind: 'managed_upload',
          relPath: '.library/versions/item-handbook/v1/Northstar-Company-Handbook.md',
          snippet: 'Northstar Company Handbook Operating Principles',
          changeNote: 'Initial handbook',
          restoredFromVersion: null,
          createdBy: 'Owner',
          createdAt: now - 7_200_000,
        },
        {
          id: 'ver-bm-1',
          itemId: 'item-board-memo',
          versionNumber: 1,
          filename: 'q4-board-comp-draft.md',
          ext: 'md',
          fileCategory: 'document',
          mimeType: 'text/markdown',
          byteSize: boardNotesMd.length,
          sha256: '3333333333333333333333333333333333333333333333333333333333333333',
          storageKind: 'managed_upload',
          relPath: '.library/versions/item-board-memo/v1/q4-board-comp-draft.md',
          snippet: 'Confidential Q4 Board Compensation Draft',
          changeNote: 'Initial draft',
          restoredFromVersion: null,
          createdBy: 'Owner',
          createdAt: now - 10_800_000,
        },
      ],
      grants: [],
      events: [],
      payloadBase64ById: {
        'item-price-sheet': toB64(priceSheetV1),
        'item-price-sheet:v1': toB64(priceSheetV1),
        'item-handbook': toB64(handbookMd),
        'item-handbook:v1': toB64(handbookMd),
        'item-board-memo': toB64(boardNotesMd),
        'item-board-memo:v1': toB64(boardNotesMd),
      },
    };
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(libState));
  }, { dbKey, LIBRARY_STORAGE_KEY });
}

async function selectSidebarBot(p, name) {
  const sidebar = p.getByLabel('Team sidebar');
  await sidebar.getByRole('button', { name: new RegExp(`^${name}\\b`, 'i') }).first().click();
  await composer(p, name).waitFor();
}

async function goToTeam(p) {
  const closePreview = button(p, 'Close preview');
  if (await closePreview.isVisible().catch(() => false)) {
    await closePreview.click();
  }
  await teamBtn(p).click();
}

async function openPriceSheetPreview(p) {
  await libraryBtn(p).click();
  const pane = p.getByTestId('library-preview-pane');
  if (!(await pane.isVisible().catch(() => false))) {
    await p.locator('[data-library-item="item-price-sheet"]').click();
    await pane.waitFor();
  }
  return pane;
}

async function runThemeSize(theme, width, height) {
  const sizeTag = `${width}`;
  const p = await openPage(width, height, theme);
  try {
    await seedB10Workspace(p);
    await p.reload();
    await composer(p, 'Bramble').waitFor();

    // 1. Open Library, select Northstar Price Sheet, publish strictly to Sales Executive role
    const previewPane = await openPriceSheetPreview(p);
    await previewPane.getByRole('cell', { name: '$1200/mo' }).waitFor();

    const accessPanel = previewPane.getByTestId('library-access-panel');
    await accessPanel.getByRole('radio', { name: 'Selected' }).click();
    await accessPanel.locator('[data-grant-role="sales"]').click();
    await accessPanel.getByRole('button', { name: 'Save access' }).click();
    await previewPane.getByTestId('library-preview-access-badge').getByText('Sales Executive only').waitFor();
    await previewPane.getByTestId('library-isolation-status').waitFor();

    // Capture 01: Published to Sales only with execution isolation panel
    await inspect(p, `access-sales-only-${theme}-${sizeTag}`);

    // Verify Shared knowledge & Restricted rail filters
    if (width >= 1040) {
      const folderRail = p.getByLabel('Library folders and views');
      await folderRail.getByRole('button', { name: /^Restricted/i }).click();
      await p.locator('[data-library-item="item-price-sheet"]').waitFor();
      await p.locator('[data-library-item="item-handbook"]').waitFor({ state: 'hidden' });
      await folderRail.getByRole('button', { name: /^Shared knowledge/i }).click();
      await p.locator('[data-library-item="item-handbook"]').waitFor();
      await p.locator('[data-library-item="item-price-sheet"]').waitFor();
    }

    // 2. Ask permitted Sales bot (Bramble on OpenCode) -> cites Northstar Price Sheet & v1
    await goToTeam(p);
    await selectSidebarBot(p, 'Bramble');
    await composer(p, 'Bramble').fill('What is our Enterprise rate in the Northstar Price Sheet?');
    await button(p, 'Send message').click();
    const citeBarV1 = p.getByTestId('knowledge-citations').last();
    await citeBarV1.waitFor();
    await citeBarV1.getByText('Northstar Price Sheet').waitFor();
    await citeBarV1.getByText('v1').waitFor();
    await p.getByText(/\$1200\/mo/).first().waitFor();
    await inspect(p, `chat-permitted-v1-${theme}-${sizeTag}`);

    // Click citation pill to jump directly into Library
    await citeBarV1.getByRole('button', { name: /Northstar Price Sheet/i }).click();
    await p.getByTestId('library-preview-pane').getByRole('cell', { name: '$1200/mo' }).waitFor();

    // 3. Ask denied Finance/CFO bot (Mochi on OpenCode) -> Access denied, zero price leak
    await goToTeam(p);
    await selectSidebarBot(p, 'Mochi');
    await composer(p, 'Mochi').fill('Read the Northstar Price Sheet for me');
    await button(p, 'Send message').click();
    await p.getByText(/Access denied: I do not have permission/i).waitFor();
    await button(p, 'Send message').waitFor();
    assert.equal(await p.getByText(/\$1200\/mo/).count(), 0, 'Denied bot must never leak price sheet content');
    assert.equal(await p.getByTestId('knowledge-citations').count(), 0, 'Denied bot must not render citation chips');
    await inspect(p, `chat-denied-cfo-${theme}-${sizeTag}`);

    // 4. Switch Bramble to unisolated Codex via Model Picker -> blocked BEFORE execution!
    await selectSidebarBot(p, 'Bramble');
    await p.getByRole('button', { name: /AI account for Bramble/i }).click();
    const picker = p.getByRole('dialog', { name: /Choose AI account/i });
    await picker.waitFor();
    await picker.getByRole('button', { name: /^Codex/i }).first().click();
    await picker.getByText('Direct access').waitFor();
    await picker.getByRole('button', { name: 'Apply' }).click();
    await picker.waitFor({ state: 'hidden' });

    await composer(p, 'Bramble').fill('Check the Northstar Price Sheet');
    await button(p, 'Send message').click();
    const blockBanner = p.getByTestId('chat-isolation-blocked-banner');
    await blockBanner.waitFor();
    await blockBanner.getByText(/Protected knowledge blocked on Codex/i).waitFor();
    await inspect(p, `chat-blocked-codex-${theme}-${sizeTag}`);

    // Switch Bramble to Auto via Model Picker -> shows isolated knowledge note & clears banner
    await p.getByRole('button', { name: /AI account for Bramble/i }).click();
    const pickerAuto = p.getByRole('dialog', { name: /Choose AI account/i });
    await pickerAuto.waitFor();
    await pickerAuto.getByRole('button', { name: /^Auto$/i }).click();
    await pickerAuto.getByText(/Protected knowledge active/i).waitFor();
    await pickerAuto.getByRole('button', { name: 'Apply' }).click();
    await pickerAuto.waitFor({ state: 'hidden' });
    await blockBanner.waitFor({ state: 'hidden' });

    // 5. Replace Northstar Price Sheet with v2 ($1450/mo) and preview historical v1
    const paneReplace = await openPriceSheetPreview(p);
    await paneReplace.getByLabel(/Version change note/i).fill('Q1 enterprise rate increase');
    await paneReplace.getByTestId('library-replace-file-input').setInputFiles({
      name: 'Northstar-Price-Sheet-v2.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Tier,Monthly Price,Annual Price,Included Seats,Discount Cap\nStarter,$290/mo,$2900/yr,5,10%\nGrowth,$790/mo,$7900/yr,20,15%\nEnterprise,$1450/mo,$14500/yr,50,20%\n',
        'utf-8',
      ),
    });
    await paneReplace.getByRole('cell', { name: '$1450/mo' }).waitFor();
    await paneReplace.getByText('Versions (2)').waitFor();

    // Preview historical v1 -> banner + old $1200/mo rate
    await paneReplace.locator('[data-version-row="1"]').getByRole('button', { name: 'Preview' }).click();
    await paneReplace.getByTestId('library-historical-banner').waitFor();
    await paneReplace.getByRole('cell', { name: '$1200/mo' }).waitFor();
    await inspect(p, `historical-preview-v1-${theme}-${sizeTag}`);

    // Restore v1 directly from historical banner -> creates non-destructive v3 (restored from v1) while v2 stays!
    await paneReplace.getByTestId('library-historical-banner').getByRole('button', { name: /Restore v1/i }).click();
    await paneReplace.getByText('Versions (3)').waitFor();
    assert.equal(await paneReplace.locator('[data-version-row="2"]').count(), 1, 'v2 must stay intact after restoring v1');
    await paneReplace.getByTestId('library-preview-version-badge').getByText('v3').waitFor();
    await inspect(p, `version-restored-v3-${theme}-${sizeTag}`);

    // 6. Ask Bramble (on Auto -> isolated) -> cites v3 (from v1) & restored $1200/mo
    await goToTeam(p);
    await selectSidebarBot(p, 'Bramble');
    await composer(p, 'Bramble').fill('Confirm the restored Northstar Price Sheet rate');
    await button(p, 'Send message').click();
    const citeBarV3 = p.getByTestId('knowledge-citations').last();
    await citeBarV3.getByText('v3 (from v1)').waitFor();
    await inspect(p, `chat-restored-v3-${theme}-${sizeTag}`);

    // 7. Revoke all access in Library -> Protected · Owner only + inspect expanded audit log
    const paneRevoke = await openPriceSheetPreview(p);
    await paneRevoke.getByRole('button', { name: 'Revoke all access' }).click();
    await paneRevoke.getByTestId('library-preview-access-badge').getByText('Protected · Owner only').waitFor();
    const auditDetails = paneRevoke.getByTestId('library-audit-log');
    await auditDetails.locator('summary').click();
    await auditDetails.getByText('denied').first().waitFor();
    await auditDetails.getByText('blocked').first().waitFor();
    await inspect(p, `revoked-audit-${theme}-${sizeTag}`);

    // Verify Sales bot is now denied after revocation
    await goToTeam(p);
    await selectSidebarBot(p, 'Bramble');
    await composer(p, 'Bramble').fill('Read the Northstar Price Sheet again');
    await button(p, 'Send message').click();
    await p.getByText(/Access denied: I do not have permission/i).waitFor();

    // 8. Inspect AI Providers honest execution isolation status
    await button(p, /Settings — Open profile and theme menu/i).click();
    await p.getByRole('menuitem', { name: /AI Providers/i }).click();
    await p.getByText('Isolated knowledge').first().waitFor();
    await p.getByText('Blocked on restricted files').first().waitFor();
    await inspect(p, `providers-isolation-${theme}-${sizeTag}`);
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
        await p.reload();
        await libraryBtn(p).click();
        await p.getByText('Your team Library is ready').waitFor();
        await inspect(p, `library-empty-${theme}-${w}`);
      } finally {
        await p.close();
      }
    }
  }
}

async function runZoomAndReducedMotionCheck() {
  // 125% zoom viewport (880 x 576) + reduced motion
  const p = await openPage(880, 576, 'dark');
  try {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await seedB10Workspace(p);
    await p.reload();
    await libraryBtn(p).click();
    await p.locator('[data-library-item="item-price-sheet"]').click();
    const pane = p.getByTestId('library-preview-pane');
    await pane.waitFor();
    await pane.getByTestId('library-access-panel').getByRole('radio', { name: 'Selected' }).click();
    await pane.getByTestId('library-isolation-status').waitFor();
    await inspect(p, null);
  } finally {
    await p.close();
  }
}

try {
  if (fixture) {
    await runNoProviderScenario();
    assert.deepEqual(errors, [], `Console/page errors in --no-provider: ${errors.join(' | ')}`);
    console.log(`B.10 --no-provider offline verification passed (${checks} layout/contrast checks).`);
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
      `B.10 offline verification passed (${checks} checks). Index gzip=${chunkSizes.index.gzipBytes} B, LibraryView gzip=${chunkSizes.LibraryView.gzipBytes} B, LibraryPreviewPane gzip=${chunkSizes.LibraryPreviewPane.gzipBytes} B, browserLibrary gzip=${chunkSizes.browserLibrary.gzipBytes} B, libraryApi gzip=${chunkSizes.libraryApi.gzipBytes} B.`,
    );
  }
} finally {
  await closeBrowser();
}
