// Offline desktop acceptance walkthrough for Bucket MU.01:
// M Muse Simple Mode, 1-click Full M Bots <-> M Muse switcher, zero startup Muse JS on
// 50-bot Full Team load, direct live workspace summary (CRM + Library + Schedules),
// multi-bot M-world orchestration task cards, owner-approved Hire Bot & Create Schedule
// Proposal Cards, inline pending Connected App approval, and light/dark/compact/reduced-motion
// WCAG contrast & layout checks.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  button,
  capture,
  closeBrowser,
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

const noProvider = process.argv.includes('--no-provider');
const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'MuseWorkspace-',
    'ComputersView-',
    'PhoneAccessView-',
    'CrmView-',
    'CalendarView-',
    'LibraryView-',
    'UsageView-',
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
      'MuseWorkspace-',
      'museApi-',
      'browserMuse-',
      'museStore-',
      'ComputersView-',
      'PhoneAccessView-',
      'CrmView-',
      'CalendarView-',
      'LibraryView-',
      'UsageView-',
    ];
    for (const prefix of forbiddenAtStartup) {
      assert.equal(
        requestedJs.some((f) => f.startsWith(prefix)),
        false,
        `Lazy chunk "${prefix}" must NOT load on initial 50-bot Full Team startup; loaded: ${requestedJs.join(', ')}`,
      );
    }
    // Check zero primary rail clipping at compact 760x520 in Full mode with M Muse switcher
    await p.setViewportSize({ width: 760, height: 520 });
    await paint(p);
    await inspect(p, null, { checkContrast: false });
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
      if (/\b(CLI|JSON|SQL|sqlite|slug|MCP)\b/.test(mainText)) {
        problems.push('Technical jargon leaked into M Muse UI');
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
          'header button, main h1, main h2, main button, main p, aside button',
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
  assert.deepEqual(issues, [], `Visual/accessibility issues in ${name || 'check'}: ${issues.join(' | ')}`);
  checks += 1;
  if (capture && name) {
    await p.screenshot({ path: path.join(shots, `${name}.png`) });
  }
}

async function seedMuseWorkspaceFixtures(p) {
  await seed(p, 2, false, false);
  await p.evaluate(() => {
    const now = Date.now();
    localStorage.setItem(
      'mbots-v2-crm-preview-v1',
      JSON.stringify({
        stages: [{ id: 'stg-prop', name: 'Proposal', outcome: 'open', sortOrder: 1 }],
        deals: [
          {
            id: 'deal-northstar',
            title: 'Northstar Studio Renewal',
            amountMinor: 1850000,
            stageId: 'stg-prop',
            archived: false,
            updatedAt: now,
          },
        ],
        followups: [{ id: 'fu-1', status: 'scheduled' }],
      }),
    );
    localStorage.setItem(
      'mbots-v2-library-preview-v1',
      JSON.stringify({
        items: [
          {
            id: 'lib-q1',
            title: 'Q1 Pricing Deck',
            filename: 'q1-pricing.pdf',
            archived: false,
            updatedAt: now,
          },
        ],
      }),
    );
    const dbRaw = localStorage.getItem('mbots:browser-db:v2');
    if (dbRaw) {
      const db = JSON.parse(dbRaw);
      const firstMinion = db.minions?.[0];
      if (firstMinion) {
        db.actionApprovals = [
          {
            id: 'appr-mu01-gmail',
            threadId: null,
            channelId: null,
            messageId: null,
            minionId: firstMinion.id,
            minionName: firstMinion.name,
            minionRoleName: 'Sales Executive',
            minionCharacterId: firstMinion.characterId,
            minionPaletteId: firstMinion.paletteId,
            appId: 'app-gmail',
            appName: 'Gmail',
            appIconKey: 'mail',
            toolName: 'gmail_send_email',
            actionTitle: 'Send Q1 renewal proposal to Northstar Studio',
            riskLevel: 'send',
            summaryFields: [
              { label: 'To', value: 'ops@northstar.studio' },
              { label: 'Subject', value: 'Northstar Studio Q1 Renewal Proposal' },
            ],
            argumentsJson: '{"to":"ops@northstar.studio"}',
            status: 'pending',
            decisionNote: null,
            resultSummary: null,
            createdAt: now,
            decidedAt: null,
            completedAt: null,
          },
        ];
        localStorage.setItem('mbots:browser-db:v2', JSON.stringify(db));
      }
    }
  });
}

async function runNoProviderWalkthrough() {
  const p = await openPage(1100, 720, 'dark');
  try {
    await p.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('mbots:setting:theme', 'dark');
      localStorage.setItem('mbots:preview:no-provider', '1');
    });
    await p.reload();
    await p.getByTestId('empty-open-muse').waitFor();
    const emptyMain = p.getByRole('main');
    assert.ok(await emptyMain.getByRole('button', { name: /Hire a minion/i }).isVisible());
    assert.ok(await emptyMain.getByRole('button', { name: /Build my team with the Architect/i }).isVisible());
    await inspect(p, null);

    await p.getByTestId('empty-open-muse').click();
    await p.getByTestId('muse-workspace').waitFor();
    await inspect(p, '07-muse-empty-no-provider-dark-1100');

    // Ask for a live snapshot with 0 bots and no provider configured
    await p.getByTestId('muse-starter-snapshot').click();
    await p.getByTestId('muse-message-list').waitFor();
    await inspect(p, null);
  } finally {
    await p.close();
  }
}

async function runFullWalkthrough() {
  const chunkSizes = verifyBuildChunks();
  await verifyInitialLazyAssets();

  const p = await openPage(1100, 720, 'dark');
  try {
    await seedMuseWorkspaceFixtures(p);
    await p.reload();
    await p.getByTestId('switch-to-muse-rail').waitFor();
    await inspect(p, null);

    // 1. Open M Muse in 1 click from Full M Bots rail
    await p.getByTestId('switch-to-muse-rail').click();
    await p.getByTestId('muse-workspace').waitFor();
    await p.getByTestId('muse-pending-approvals').waitFor();
    await inspect(p, '01-muse-home-dark-1100');

    // 2. Direct live workspace summary
    await p.getByTestId('muse-starter-snapshot').click();
    await p.getByTestId('muse-message-list').waitFor();
    const listText = await p.getByTestId('muse-message-list').innerText();
    assert.match(listText, /Northstar Studio Renewal/i);
    assert.match(listText, /Q1 Pricing Deck/i);
    await inspect(p, null);

    // 3. Multi-bot M-world orchestration task card
    await p.getByTestId('muse-composer-input').fill(
      'Coordinate Bramble and Penny to review Northstar Studio pricing.',
    );
    await p.getByTestId('muse-send-button').click();
    await p.getByTestId('muse-task-card').first().waitFor();
    const cardText = await p.getByTestId('muse-task-card').first().innerText();
    assert.match(cardText, /Delegated to Bramble/i);
    await inspect(p, '02-muse-orchestrated-dark-1100');

    // 4. Hire specialist bot proposal card -> capture -> approve
    await p.getByTestId('muse-composer-input').fill(
      'Hire a new Marketing bot to draft our weekly customer updates.',
    );
    await p.getByTestId('muse-send-button').click();
    await p.getByTestId('muse-proposal-card').last().waitFor();
    await inspect(p, '03-muse-hire-proposal-dark-1100');

    await p.getByTestId('muse-approve-proposal').last().click();
    await p.waitForFunction(() => {
      const cards = document.querySelectorAll('[data-testid="muse-proposal-card"]');
      const last = cards[cards.length - 1];
      return last?.getAttribute('data-proposal-status') === 'approved';
    });

    // 5. Create schedule proposal -> approve
    await p.getByTestId('muse-composer-input').fill(
      'Schedule a weekday 9:00 AM pipeline digest for my team.',
    );
    await p.getByTestId('muse-send-button').click();
    await p.getByTestId('muse-approve-proposal').last().click();
    await p.waitForFunction(() => {
      const cards = document.querySelectorAll('[data-testid="muse-proposal-card"]');
      const last = cards[cards.length - 1];
      return last?.getAttribute('data-proposal-status') === 'approved';
    });

    // 6. Switch to light theme & open Team & Activity drawer
    await button(p, /Switch to light theme/i).click();
    await p.getByTestId('muse-toggle-activity').click();
    await p.getByTestId('muse-activity-drawer').waitFor();
    const drawerText = await p.getByTestId('muse-activity-drawer').innerText();
    assert.match(drawerText, /Clover/i);
    await inspect(p, '04-muse-approved-drawer-light-1100');

    // 7. Compact 760x520 light check (close drawer & sidebar to verify compact flow)
    await p.getByTestId('muse-toggle-activity').click();
    await button(p, /Hide conversations/i).click();
    await p.setViewportSize({ width: 760, height: 520 });
    await paint(p);
    await inspect(p, '05-muse-compact-light-760');

    // 8. 880x576 dark reduced-motion check
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await button(p, /Switch to dark theme/i).click();
    await p.setViewportSize({ width: 880, height: 576 });
    await paint(p);
    await inspect(p, '06-muse-reduced-motion-dark-880');

    // 9. Switch back to Full M Bots in 1 click -> confirm Clover exists & rail fits cleanly
    await p.getByTestId('switch-to-full-mode').click();
    await p.getByTestId('switch-to-muse-rail').waitFor();
    await p.getByText('Clover').first().waitFor();
    await p.setViewportSize({ width: 760, height: 520 });
    await paint(p);
    await inspect(p, null, { checkContrast: false });
  } finally {
    await p.close();
  }

  return chunkSizes;
}

try {
  if (noProvider || fixture) {
    await runNoProviderWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(`MU.01 (--no-provider) PASSED (${checks} checks).`);
  } else {
    const sizes = await runFullWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `MU.01 PASSED (${checks} checks). Entry JS: ${sizes.index.gzipBytes} B gzip; MuseWorkspace: ${sizes.MuseWorkspace.gzipBytes} B gzip.`,
    );
  }
} finally {
  await closeBrowser();
}
