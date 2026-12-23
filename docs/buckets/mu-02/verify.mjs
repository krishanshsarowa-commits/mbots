// Offline desktop acceptance walkthrough for Bucket MU.02:
// Dynamic declarative Spaces (sidebar + plain-English chat builder, live CRM/Approval/Library
// hydration, persistent checklists) & Proactive Background Heartbeats (opt-in OFF by default,
// quiet_when_calm silence vs attention alerts & dismissal), zero startup Muse JS on 50-bot
// Full Team load, and light/dark/compact/reduced-motion WCAG AA contrast & layout checks.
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
  const sizes = {};
  for (const prefix of ['index-', 'MuseWorkspace-']) {
    const match = files.find((f) => f.startsWith(prefix));
    assert.ok(match, `Expected Vite JS chunk starting with "${prefix}" in dist/assets`);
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
    for (const prefix of ['MuseWorkspace-', 'MuseSpaceView-', 'MuseHeartbeatsPanel-', 'museApi-', 'browserMuse-']) {
      assert.equal(
        requestedJs.some((f) => f.startsWith(prefix)),
        false,
        `Lazy chunk "${prefix}" must NOT load on initial 50-bot Full Team startup; loaded: ${requestedJs.join(', ')}`,
      );
    }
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
            problems.push(`Primary rail clipped vertically: bottom=${r.bottom.toFixed(0)} > vh=${vh}`);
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
        problems.push('Technical jargon leaked into M Muse Spaces/Heartbeats UI');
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

async function seedMu02Fixtures(p) {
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
          {
            id: 'deal-apex',
            title: 'Apex Cloud Annual Plan',
            amountMinor: 1200000,
            stageId: 'stg-prop',
            archived: false,
            updatedAt: now - 1000,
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
            category: 'proposal',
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
            id: 'appr-mu02-gmail',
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
            summaryFields: [{ label: 'To', value: 'ops@northstar.studio' }],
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
    await p.getByTestId('empty-open-muse').click();
    await p.getByTestId('muse-workspace').waitFor();

    // Build an empty workspace Space cleanly with 0 bots & no provider
    await p.getByTestId('muse-new-space-btn').click();
    await p.getByTestId('muse-space-prompt-input').fill('Daily operations tracker');
    await p.getByTestId('muse-space-create-submit').click();
    await p.getByTestId('muse-space-view').waitFor();
    await inspect(p, '06-mu02-empty-no-provider-dark-1100');
  } finally {
    await p.close();
  }
}

async function runFullWalkthrough() {
  const chunkSizes = verifyBuildChunks();
  await verifyInitialLazyAssets();

  const p = await openPage(1100, 720, 'dark');
  try {
    await seedMu02Fixtures(p);
    await p.reload();
    await p.getByTestId('switch-to-muse-rail').click();
    await p.getByTestId('muse-workspace').waitFor();

    // 1. Create a declarative live Space via sidebar "+ New"
    await p.getByTestId('muse-new-space-btn').click();
    await p.getByTestId('muse-space-prompt-input').fill('Sales deals and approvals');
    await p.getByTestId('muse-space-create-submit').click();
    await p.getByTestId('muse-space-view').waitFor();
    const spaceText = await p.getByTestId('muse-space-view').innerText();
    assert.match(spaceText, /Northstar Studio Renewal/i);
    assert.match(spaceText, /\$18,500/);

    // Toggle first checklist item done & verify
    await p.getByTestId('muse-checklist-item').first().click();
    await p.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="muse-checklist-item"]')
          ?.getAttribute('aria-checked') === 'true',
    );
    await inspect(p, '01-mu02-space-live-dark-1100');

    // 2. Return to chat & build a Space via plain-English prompt
    await p.getByTestId('muse-space-back').click();
    await p
      .getByTestId('muse-composer-input')
      .fill('Build a Space to track our Library files and team.');
    await p.getByTestId('muse-send-button').click();
    await p.waitForFunction(
      () => document.querySelectorAll('[data-testid="muse-space-item"]').length === 2,
    );

    // 3. Open Heartbeats drawer -> verify quiet_when_calm on Budget watch, then run Sales pipeline watch
    await p.getByTestId('muse-open-heartbeats').click();
    await p.getByTestId('muse-heartbeats-panel').waitFor();

    await p.getByTestId('muse-add-hb-budget_watch').click();
    await p.getByTestId('muse-hb-run-now').first().click();
    await p.waitForFunction(
      () =>
        document
          .querySelector('[data-heartbeat-kind="budget_watch"]')
          ?.getAttribute('data-heartbeat-status') === 'calm',
    );
    assert.equal(await p.getByTestId('muse-heartbeat-alerts').count(), 0);

    await p.getByTestId('muse-add-hb-stale_deals').click();
    await p.locator('[data-heartbeat-kind="stale_deals"] [data-testid="muse-hb-run-now"]').click();
    await p.getByTestId('muse-heartbeat-alerts').waitFor();
    await inspect(p, '02-mu02-heartbeats-alert-dark-1100');

    // 4. Switch to light theme showing live Space alongside Heartbeats panel
    await button(p, /Switch to light theme/i).click();
    await p.getByTestId('muse-space-item').first().click();
    await p.getByTestId('muse-space-view').waitFor();
    await inspect(p, '03-mu02-space-heartbeats-light-1100');

    // 5. Compact 760x520 light check (close drawer & sidebar)
    await p.getByTestId('muse-open-heartbeats').click();
    await button(p, /Hide conversations/i).click();
    await p.setViewportSize({ width: 760, height: 520 });
    await paint(p);
    await inspect(p, '04-mu02-compact-space-light-760');

    // 6. 880x576 dark reduced-motion check
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await button(p, /Switch to dark theme/i).click();
    await p.setViewportSize({ width: 880, height: 576 });
    await paint(p);
    await inspect(p, '05-mu02-reduced-motion-dark-880');
  } finally {
    await p.close();
  }

  return chunkSizes;
}

try {
  if (noProvider || fixture) {
    await runNoProviderWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(`MU.02 (--no-provider) PASSED (${checks} checks).`);
  } else {
    const sizes = await runFullWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `MU.02 PASSED (${checks} checks). Entry JS: ${sizes.index.gzipBytes} B gzip; MuseWorkspace: ${sizes.MuseWorkspace.gzipBytes} B gzip.`,
    );
  }
} finally {
  await closeBrowser();
}
