// Offline desktop acceptance walkthrough for Bucket B.09:
// Library for uploads and bot outputs — search, folders, file type, bot, recent activity,
// workflow/schedule filters, persisted Grid/List switch, safe built-in previews (Markdown,
// RFC-4180 CSV table, full original-color PNG, isolated SVG <img>, binary PDF fallback),
// originating chat navigation with draft preservation, archived bot deliverable preservation,
// hard internal-file exclusions, and zero Library startup JS.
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
const DRAFT_TEXT = 'Keep my Q4 client follow-up draft intact while checking Library.';

const libraryBtn = (p) => button(p, /Library — Open Library/i).first();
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
          problems.push(`Internal workspace file "${forbidden}" leaked into Library UI!`);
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
          'main button, main th, main td, main h1, main h2, main h3, main p, main select',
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

async function seedRichLibrary(p) {
  await seed(p, 3, false, false);
  await p.evaluate(({ dbKey, LIBRARY_STORAGE_KEY }) => {
    const db = JSON.parse(localStorage.getItem(dbKey));
    const now = Date.now();
    const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];
    const mochi = db.minions.find((m) => m.name === 'Mochi') || db.minions[1];
    const brambleThread = (db.threadsByMinionId[bramble.id] || [])[0];
    const mochiThread = (db.threadsByMinionId[mochi.id] || [])[0];

    // Seed a Show Me workflow & schedule
    const wfId = 'wf-proposal-prep';
    const autoId = 'auto-weekly-proposal';
    db.browserWorkflows = [
      {
        id: wfId,
        minionId: bramble.id,
        name: 'Account Expansion Prep',
        description: 'Gather renewal metrics from CRM',
        startUrl: 'https://crm.example.com',
        steps: [
          {
            id: 'step-1',
            kind: 'navigate',
            label: 'Open CRM renewals',
            url: 'https://crm.example.com/renewals',
            sensitive: false,
          },
        ],
        lastRunAt: now - 3_600_000,
        createdAt: now - 86_400_000,
        updatedAt: now - 3_600_000,
      },
    ];
    db.automations = [
      {
        id: autoId,
        minionId: bramble.id,
        name: 'Weekly Proposal Digest',
        prompt: 'Draft expansion proposals for top renewals.',
        workflowId: wfId,
        scheduleKind: 'weekly',
        scheduleTime: '09:00',
        scheduleDays: [1],
        intervalHours: 24,
        enabled: true,
        catchUpMissed: false,
        deliveryMode: 'briefing_and_chat',
        finishCheck: {
          requireNonEmpty: true,
          requiredTerms: ['ARR'],
          checkInstructions: '',
          maxRetries: 1,
        },
        nextRunAt: now + 86_400_000,
        lastRunAt: now - 3_600_000,
        lastStatus: 'completed',
        createdAt: now - 86_400_000,
        updatedAt: now - 3_600_000,
      },
    ];
    localStorage.setItem(dbKey, JSON.stringify(db));

    // Generate a genuine vivid multi-color PNG banner via offscreen canvas (full original color!)
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 480, 240);
    grad.addColorStop(0, '#0f766e');
    grad.addColorStop(0.5, '#2563eb');
    grad.addColorStop(1, '#d71921');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 480, 240);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(110, 120, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText('Q4 LAUNCH VISUAL', 190, 114);
    ctx.font = '16px monospace';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText('FULL ORIGINAL COLOR PREVIEW', 190, 146);
    const pngBase64 = canvas.toDataURL('image/png').split(',')[1];

    const toB64 = (text) => {
      const bytes = new TextEncoder().encode(text);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    };

    const proposalMd = [
      '# Acme Q4 Expansion Proposal',
      '',
      'Prepared by **Bramble (Sales)** from the *Account Expansion Prep* workflow.',
      '',
      '## Commercial Summary',
      '- **Current ARR:** $210,000 across 140 seats',
      '- **Proposed Expansion:** +$148,000 (EMEA & North America rollout)',
      '- **Target Signature Date:** December 28',
      '',
      '## Next Steps',
      '1. Confirm regional volume discount with Finance (Mochi).',
      '2. Share redlined MSA before executive review.',
    ].join('\n');

    const csvText = [
      'Region,"Account Segment",Current ARR,Expansion ARR,Owner,Status',
      'EMEA,"Enterprise Renewal",120000,68000,Bramble,Ready',
      'North America,"Multi-Year Expansion",90000,80000,Bramble,In Review',
      'APAC,"Pilot Upgrade",45000,32000,Mochi,Forecast',
      'UK & Ireland,"Partner Co-Sell",62000,24000,Cobalt,Qualified',
    ].join('\n');

    const svgText =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 90"><rect width="220" height="90" rx="14" fill="#141414"/><circle cx="34" cy="45" r="14" fill="#d71921"/><text x="64" y="52" fill="#f7f7f5" font-family="monospace" font-size="18" font-weight="bold">M BOTS · SVG</text></svg>';

    const archivedMd = [
      '# Q3 Launch Messaging Brief',
      '',
      'Authored by **Opal (Marketing)** prior to team restructuring.',
      '',
      '- Primary angle: Local-first AI teammates that keep every deliverable in your own folder.',
      '- Proof point: Zero cloud lock-in and instant offline recall.',
    ].join('\n');

    const libState = {
      folders: [
        {
          id: 'folder-deals',
          name: 'Q4 Deals',
          parentId: null,
          createdAt: now - 10 * 86_400_000,
          updatedAt: now - 3_600_000,
        },
        {
          id: 'folder-brand',
          name: 'Brand Assets',
          parentId: null,
          createdAt: now - 9 * 86_400_000,
          updatedAt: now - 7_200_000,
        },
        {
          id: 'folder-archive',
          name: 'Q3 Campaigns',
          parentId: null,
          createdAt: now - 40 * 86_400_000,
          updatedAt: now - 35 * 86_400_000,
        },
      ],
      items: [
        {
          id: 'item-proposal',
          title: 'Acme Q4 Expansion Proposal',
          filename: 'acme-q4-expansion-proposal.md',
          ext: 'md',
          fileCategory: 'document',
          mimeType: 'text/markdown',
          byteSize: proposalMd.length,
          sha256: 'a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890',
          sourceKind: 'bot_output',
          storageKind: 'minion_workspace',
          relPath: `${bramble.folder}/deliverables/acme-q4-expansion-proposal.md`,
          folderId: 'folder-deals',
          minionId: bramble.id,
          minionNameSnapshot: bramble.name,
          minionRoleSnapshot: 'Sales',
          minionArchived: false,
          threadId: brambleThread ? brambleThread.id : null,
          messageId: 'msg-b09-1',
          channelId: null,
          automationId: autoId,
          automationNameSnapshot: 'Weekly Proposal Digest',
          automationRunId: 'run-b09-1',
          workflowId: wfId,
          workflowNameSnapshot: 'Account Expansion Prep',
          snippet: 'Commercial Summary Current ARR $210,000 Proposed Expansion +$148,000 across EMEA and North America.',
          missingOnDisk: false,
          createdAt: now - 1_800_000,
          updatedAt: now - 1_800_000,
          modifiedAt: now - 1_800_000,
        },
        {
          id: 'item-sheet',
          title: 'Q4 Revenue Pipeline Sheet',
          filename: 'q4-revenue-pipeline.csv',
          ext: 'csv',
          fileCategory: 'spreadsheet',
          mimeType: 'text/csv',
          byteSize: csvText.length,
          sha256: 'b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1',
          sourceKind: 'upload',
          storageKind: 'managed_upload',
          relPath: '.library/uploads/item-sheet/q4-revenue-pipeline.csv',
          folderId: 'folder-deals',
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
          snippet: 'Region Account Segment Current ARR Expansion ARR EMEA Enterprise Renewal 120000 68000 Bramble',
          missingOnDisk: false,
          createdAt: now - 3_600_000,
          updatedAt: now - 3_600_000,
          modifiedAt: now - 3_600_000,
        },
        {
          id: 'item-banner',
          title: 'Q4 Launch Visual Banner',
          filename: 'q4-launch-visual.png',
          ext: 'png',
          fileCategory: 'image',
          mimeType: 'image/png',
          byteSize: Math.round((pngBase64.length * 3) / 4),
          sha256: 'c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2',
          sourceKind: 'upload',
          storageKind: 'managed_upload',
          relPath: '.library/uploads/item-banner/q4-launch-visual.png',
          folderId: 'folder-brand',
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
          snippet: '',
          missingOnDisk: false,
          createdAt: now - 7_200_000,
          updatedAt: now - 7_200_000,
          modifiedAt: now - 7_200_000,
        },
        {
          id: 'item-svg',
          title: 'Brand Header Mark',
          filename: 'brand-header-mark.svg',
          ext: 'svg',
          fileCategory: 'image',
          mimeType: 'image/svg+xml',
          byteSize: svgText.length,
          sha256: 'd4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3',
          sourceKind: 'upload',
          storageKind: 'managed_upload',
          relPath: '.library/uploads/item-svg/brand-header-mark.svg',
          folderId: 'folder-brand',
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
          snippet: '',
          missingOnDisk: false,
          createdAt: now - 10_800_000,
          updatedAt: now - 10_800_000,
          modifiedAt: now - 10_800_000,
        },
        {
          id: 'item-pdf',
          title: 'Signed Enterprise MSA',
          filename: 'signed-enterprise-msa.pdf',
          ext: 'pdf',
          fileCategory: 'document',
          mimeType: 'application/pdf',
          byteSize: 245_760,
          sha256: 'e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4',
          sourceKind: 'upload',
          storageKind: 'managed_upload',
          relPath: '.library/uploads/item-pdf/signed-enterprise-msa.pdf',
          folderId: 'folder-deals',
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
          snippet: '',
          missingOnDisk: false,
          createdAt: now - 3 * 86_400_000,
          updatedAt: now - 3 * 86_400_000,
          modifiedAt: now - 3 * 86_400_000,
        },
        {
          id: 'item-archived',
          title: 'Q3 Launch Messaging Brief',
          filename: 'q3-launch-messaging.md',
          ext: 'md',
          fileCategory: 'document',
          mimeType: 'text/markdown',
          byteSize: archivedMd.length,
          sha256: 'f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5',
          sourceKind: 'bot_output',
          storageKind: 'archived_workspace',
          relPath: '.let-go/opal-20261115-093000/deliverables/q3-launch-messaging.md',
          folderId: 'folder-archive',
          minionId: null,
          minionNameSnapshot: 'Opal',
          minionRoleSnapshot: 'Marketing',
          minionArchived: true,
          threadId: 'deleted-opal-thread',
          messageId: 'msg-opal-1',
          channelId: null,
          automationId: null,
          automationNameSnapshot: null,
          automationRunId: null,
          workflowId: null,
          workflowNameSnapshot: null,
          snippet: 'Authored by Opal Marketing prior to team restructuring. Local-first AI teammates.',
          missingOnDisk: false,
          createdAt: now - 38 * 86_400_000,
          updatedAt: now - 38 * 86_400_000,
          modifiedAt: now - 38 * 86_400_000,
        },
        {
          id: 'item-cashflow',
          title: 'Cashflow Variance Model',
          filename: 'cashflow-variance.json',
          ext: 'json',
          fileCategory: 'code',
          mimeType: 'application/json',
          byteSize: 184,
          sha256: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
          sourceKind: 'bot_output',
          storageKind: 'minion_workspace',
          relPath: `${mochi.folder}/deliverables/cashflow-variance.json`,
          folderId: null,
          minionId: mochi.id,
          minionNameSnapshot: mochi.name,
          minionRoleSnapshot: 'CFO',
          minionArchived: false,
          threadId: mochiThread ? mochiThread.id : null,
          messageId: null,
          channelId: null,
          automationId: null,
          automationNameSnapshot: null,
          automationRunId: null,
          workflowId: null,
          workflowNameSnapshot: null,
          snippet: '{"quarter":"Q4","grossMarginPct":64.2,"runwayMonths":26}',
          missingOnDisk: false,
          createdAt: now - 12 * 86_400_000,
          updatedAt: now - 12 * 86_400_000,
          modifiedAt: now - 12 * 86_400_000,
        },
      ],
      payloadBase64ById: {
        'item-proposal': toB64(proposalMd),
        'item-sheet': toB64(csvText),
        'item-banner': pngBase64,
        'item-svg': toB64(svgText),
        'item-pdf': toB64('%PDF-1.4 sample'),
        'item-archived': toB64(archivedMd),
        'item-cashflow': toB64('{\n  "quarter": "Q4",\n  "grossMarginPct": 64.2,\n  "runwayMonths": 26\n}\n'),
      },
    };
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(libState));
  }, { dbKey, LIBRARY_STORAGE_KEY });
}

async function runThemeSize(theme, width, height) {
  const sizeTag = `${width}`;
  const p = await openPage(width, height, theme);
  try {
    await seedRichLibrary(p);
    await p.reload();
    await composer(p, 'Bramble').waitFor();

    // Enter unsent draft in Bramble's chat before opening Library
    await composer(p, 'Bramble').fill(DRAFT_TEXT);
    await libraryBtn(p).click();
    await p.getByTestId('library-grid').waitFor();
    await p.getByText('Acme Q4 Expansion Proposal').waitFor();

    // 01: Library Grid View
    await inspect(p, `library-grid-${theme}-${sizeTag}`);

    // 02: Switch to List View and verify persistence across reload
    await button(p, 'List view').click();
    await p.getByTestId('library-list').waitFor();
    await inspect(p, `library-list-${theme}-${sizeTag}`);
    const savedMode = await p.evaluate(() => localStorage.getItem('mbots:setting:library_view_mode'));
    assert.equal(savedMode, 'list', 'List view preference must persist in settings');

    // Switch back to Grid for filtering walkthrough
    await button(p, 'Grid view').click();
    await p.getByTestId('library-grid').waitFor();

    // 03: Multi-facet filtering (Q4 Deals folder + Last 7 days + workflow filter)
    await p.getByLabel('Library folders and views').getByRole('button', { name: /^Q4 Deals/i }).click();
    await p.getByLabel('Filter by recent activity').selectOption('7d');
    await p.getByLabel('Filter by workflow or schedule').selectOption('workflow:wf-proposal-prep');
    await p.getByText('Q3 Launch Messaging Brief').waitFor({ state: 'hidden' });
    await p.getByText('Q4 Revenue Pipeline Sheet').waitFor({ state: 'hidden' });
    await p.getByText('Acme Q4 Expansion Proposal').waitFor();
    await inspect(p, `library-filters-${theme}-${sizeTag}`);

    // Reset filters
    await p.getByRole('button', { name: 'Clear filters' }).click();
    await p.getByText('Q4 Revenue Pipeline Sheet').waitFor();

    // 04: Markdown preview + provenance + originating chat check
    await p.locator('[data-library-item="item-proposal"]').click();
    const previewPane = p.getByTestId('library-preview-pane');
    await previewPane.waitFor();
    await previewPane.getByRole('heading', { name: 'Commercial Summary' }).waitFor();
    await inspect(p, `preview-markdown-${theme}-${sizeTag}`);
    await button(p, 'Close preview').click();

    // 05: CSV RFC-4180 table preview
    await p.locator('[data-library-item="item-sheet"]').click();
    await previewPane.waitFor();
    await previewPane.getByRole('cell', { name: 'Enterprise Renewal' }).waitFor();
    await inspect(p, `preview-csv-${theme}-${sizeTag}`);
    await button(p, 'Close preview').click();

    // 06: Full original-color PNG image preview (verify natural color + no grayscale filter)
    await p.locator('[data-library-item="item-banner"]').click();
    await previewPane.waitFor();
    const img = previewPane.getByTestId('library-image-preview');
    await img.waitFor();
    const imgFilter = await img.evaluate((el) => getComputedStyle(el).filter);
    assert.equal(imgFilter, 'none', 'Image preview must render in full original color without filter');
    await inspect(p, `preview-image-${theme}-${sizeTag}`);
    await button(p, 'Close preview').click();

    // Verify SVG isolation & PDF honest fallback
    await p.locator('[data-library-item="item-svg"]').click();
    await previewPane.waitFor();
    await previewPane.getByTestId('library-svg-preview').waitFor();
    await button(p, 'Close preview').click();
    await p.locator('[data-library-item="item-pdf"]').click();
    await previewPane.waitFor();
    await previewPane.getByText(/Built-in preview isn’t available for PDF documents/i).waitFor();

    // Close preview before switching view
    await button(p, 'Close preview').click();

    // 07: Archived bot work — find Opal's deliverable, preview, and test calm notice on Open originating chat
    await p.getByLabel('Library folders and views').getByRole('button', { name: /^Archived bots/i }).click();
    await p.getByText('Q3 Launch Messaging Brief').waitFor();
    await p.locator('[data-library-item="item-archived"]').click();
    const archPane = p.getByTestId('library-preview-pane');
    await archPane.waitFor();
    await archPane.getByText(/Local-first AI teammates/i).waitFor();
    await archPane.getByRole('button', { name: /Open originating chat/i }).click();
    await archPane.getByText(/was archived when it was let go/i).waitFor();
    await inspect(p, `archived-bot-${theme}-${sizeTag}`);

    // Navigate back to proposal & test Open originating chat preserves draft!
    await button(p, 'Close preview').click();
    await p.getByLabel('Library folders and views').getByRole('button', { name: /^All files/i }).click();
    await p.locator('[data-library-item="item-proposal"]').click();
    await p.getByRole('button', { name: /Open originating chat/i }).click();
    await composer(p, 'Bramble').waitFor();
    assert.equal(await composer(p, 'Bramble').inputValue(), DRAFT_TEXT);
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

async function runZoom125Check() {
  const p = await openPage(880, 576, 'dark');
  try {
    await seedRichLibrary(p);
    await p.reload();
    await libraryBtn(p).click();
    await p.getByTestId('library-grid').waitFor();
    await inspect(p, null);
    await p.locator('[data-library-item="item-sheet"]').click();
    await p.getByTestId('library-preview-pane').getByRole('cell', { name: 'Enterprise Renewal' }).waitFor();
    await inspect(p, null);
  } finally {
    await p.close();
  }
}

try {
  if (fixture) {
    await runNoProviderScenario();
    assert.deepEqual(errors, [], `Console/page errors in --no-provider: ${errors.join(' | ')}`);
    console.log(`B.09 --no-provider offline verification passed (${checks} layout/contrast checks).`);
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
    await runZoom125Check();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `B.09 offline verification passed (${checks} checks). Index gzip=${chunkSizes.index.gzipBytes} B, LibraryView gzip=${chunkSizes.LibraryView.gzipBytes} B, LibraryPreviewPane gzip=${chunkSizes.LibraryPreviewPane.gzipBytes} B, browserLibrary gzip=${chunkSizes.browserLibrary.gzipBytes} B.`,
    );
  }
} finally {
  await closeBrowser();
}
