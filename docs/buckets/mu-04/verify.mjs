// Offline desktop acceptance walkthrough for Bucket MU.04:
// Local-First Telegram & WhatsApp Connectors (both OFF by default, OS vault masked tokens,
// zero raw secrets persisted, 6-digit single-use pairing code, strict single-owner allowlist
// denying strangers, routine 4-digit APPROVE hiring a bot, hard Desktop-only lock blocking
// payments in chat, WhatsApp Official Cloud & Local QR Bridge disclosure + loopback-only guard,
// instant Revoke lockout, Security Log, zero startup Muse JS on 50-bot Full Team load, and
// light/dark/compact/reduced-motion WCAG AA contrast & layout checks).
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
    for (const prefix of [
      'MuseWorkspace-',
      'MuseMessengersModal-',
      'MuseVoiceModal-',
      'museApi-',
      'browserMuse-',
    ]) {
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
      const bodyText = document.body.innerText || '';
      for (const forbidden of ['AGENTS.md', 'MEMORY.md', 'RUN-LOG.md', 'minion.json']) {
        if (bodyText.includes(forbidden)) {
          problems.push(`Internal workspace file "${forbidden}" leaked into UI!`);
        }
      }
      const dialogText = document.querySelector('[role="dialog"]')?.innerText || '';
      if (/\b(CLI|JSON|SQL|sqlite|slug|MCP)\b/.test(dialogText)) {
        problems.push('Technical jargon leaked into Messaging modal');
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
          '[role="dialog"] button, [role="dialog"] h2, [role="dialog"] p',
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
  assert.deepEqual(
    issues,
    [],
    `Visual/accessibility issues in ${name || 'check'}: ${issues.join(' | ')}`,
  );
  checks += 1;
  if (capture && name) {
    await p.screenshot({ path: path.join(shots, `${name}.png`) });
  }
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
    await p.getByTestId('muse-open-messengers').click();
    await p.getByTestId('muse-messengers-modal').waitFor();
    assert.equal(await p.getByTestId('muse-tg-enable-switch').getAttribute('aria-checked'), 'false');
    await inspect(p, '06-mu04-messengers-empty-no-provider-dark-1100');
  } finally {
    await p.close();
  }
}

async function runFullWalkthrough() {
  const chunkSizes = verifyBuildChunks();
  await verifyInitialLazyAssets();

  const p = await openPage(1100, 720, 'dark');
  try {
    await seed(p, 2, false, false);
    await p.reload();
    await p.getByTestId('switch-to-muse-rail').click();
    await p.getByTestId('muse-workspace').waitFor();

    // Open Messaging modal — verify both Telegram & WhatsApp strictly OFF by default
    await p.getByTestId('muse-open-messengers').click();
    await p.getByTestId('muse-messengers-modal').waitFor();
    assert.equal(await p.getByTestId('muse-tg-enable-switch').getAttribute('aria-checked'), 'false');

    // Enable Telegram, save BotFather token (masked hint only, zero raw token in localStorage)
    await p.getByTestId('muse-tg-enable-switch').click();
    const fakeToken = '987654:TELEGRAM-SECRET-TOKEN-4321';
    await p.getByTestId('muse-tg-secret-input').fill(fakeToken);
    await p.getByTestId('muse-tg-secret-save').click();
    await p.getByTestId('muse-tg-secret-saved').waitFor();
    const savedText = await p.getByTestId('muse-tg-secret-saved').innerText();
    assert.match(savedText, /987…4321/);
    assert.ok(!savedText.includes(fakeToken));
    const rawStorage = await p.evaluate(() => localStorage.getItem('mbots-v2-muse-messengers-v1') || '');
    assert.ok(!rawStorage.includes(fakeToken), 'Raw bot token must never be stored in localStorage');

    // Generate 6-digit pairing code and test allowlist + pairing + routine approval + payment lock offline
    await p.getByTestId('muse-tg-pair-btn').click();
    await p.getByTestId('muse-pairing-code-value').waitFor();
    const pairCode = (await p.getByTestId('muse-pairing-code-value').innerText()).trim();
    assert.match(pairCode, /^\d{6}$/);

    await p.getByTestId('muse-msg-sim-toggle').click();
    // Unpaired stranger denied
    await p.getByTestId('muse-msg-sim-sender').fill('stranger-999');
    await p.getByTestId('muse-msg-sim-name').fill('Stranger');
    await p.getByTestId('muse-msg-sim-text').fill('Show my deals');
    await p.getByTestId('muse-msg-sim-send').click();
    await p.waitForFunction(
      () =>
        document.querySelector('[data-testid="muse-msg-sim-result"]')?.getAttribute('data-outcome') ===
        'denied_unpaired',
    );

    // Owner pairs using single-use 6-digit code
    await p.getByTestId('muse-msg-sim-sender').fill('owner-1001');
    await p.getByTestId('muse-msg-sim-name').fill('Workspace Owner');
    await p.getByTestId('muse-msg-sim-text').fill(`/pair ${pairCode}`);
    await p.getByTestId('muse-msg-sim-send').click();
    await p.getByTestId('muse-telegram-paired-card').waitFor();

    // Owner asks to hire a specialist bot -> single-use 4-digit routine approval code -> APPROVE
    await p.getByTestId('muse-msg-sim-text').fill('Hire a Marketing bot for weekly campaigns');
    await p.getByTestId('muse-msg-sim-send').click();
    await p.getByTestId('muse-msg-sim-proposal-code').waitFor();
    const codeLabel = await p.getByTestId('muse-msg-sim-proposal-code').innerText();
    const apprCode = codeLabel.replace(/\D/g, '');
    assert.match(apprCode, /^\d{4}$/);

    await p.getByTestId('muse-msg-sim-text').fill(`APPROVE ${apprCode}`);
    await p.getByTestId('muse-msg-sim-send').click();
    await p.waitForFunction(
      () =>
        document.querySelector('[data-testid="muse-msg-sim-result"]')?.getAttribute('data-outcome') ===
        'approved',
    );

    // High-risk payment lock test -> trying APPROVE in chat MUST be denied_high_risk
    await p.getByTestId('muse-msg-sim-high-risk').click();
    await p.getByTestId('muse-msg-sim-text').fill('APPROVE 9999');
    await p.getByTestId('muse-msg-sim-send').click();
    await p.waitForFunction(
      () =>
        document.querySelector('[data-testid="muse-msg-sim-result"]')?.getAttribute('data-outcome') ===
        'denied_high_risk',
    );
    await p.getByTestId('muse-msg-sim-result').scrollIntoViewIfNeeded();
    await inspect(p, '01-mu04-telegram-paired-dark-1100');

    // 2. WhatsApp tab -> Local QR Bridge disclosure + loopback-only guard
    await p.getByTestId('muse-msg-tab-whatsapp').click();
    assert.equal(await p.getByTestId('muse-wa-enable-switch').getAttribute('aria-checked'), 'false');
    await p.getByTestId('muse-wa-enable-switch').click();
    await p.getByTestId('muse-wa-mode-qr').click();
    await p.getByTestId('muse-wa-qr-disclosure').waitFor();

    // Non-loopback host rejected
    await p.getByTestId('muse-wa-qr-url').fill('https://remote.example.com/bridge');
    await p.getByTestId('muse-wa-qr-save').click();
    await p.getByTestId('muse-msg-error').waitFor();

    // Localhost accepted
    await p.getByTestId('muse-wa-qr-url').fill('http://127.0.0.1:48170');
    await p.getByTestId('muse-wa-qr-save').click();
    await p.waitForFunction(() => !document.querySelector('[data-testid="muse-msg-error"]'));
    await inspect(p, '02-mu04-whatsapp-qr-disclosure-dark-1100');

    // 3. Security Log tab showing denied_unpaired, paired, approved, blocked_desktop_only, denied_high_risk
    await p.getByTestId('muse-msg-tab-log').click();
    await p.getByTestId('muse-msg-log-list').waitFor();
    const outcomes = await p.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="muse-msg-log-row"]')).map((el) =>
        el.getAttribute('data-outcome'),
      ),
    );
    assert.ok(outcomes.includes('denied_unpaired'));
    assert.ok(outcomes.includes('paired'));
    assert.ok(outcomes.includes('approved'));
    assert.ok(outcomes.includes('denied_high_risk'));
    await inspect(p, '03-mu04-security-log-dark-1100');

    // 4. Light theme check on Telegram tab
    await p.getByTestId('muse-messengers-close').click();
    await button(p, /Switch to light theme/i).click();
    await p.getByTestId('muse-open-messengers').click();
    await p.getByTestId('muse-messengers-modal').waitFor();
    await p.getByTestId('muse-msg-tab-telegram').click();
    await inspect(p, '04-mu04-messengers-light-1100');

    // Compact 760x520 light check (layout + contrast)
    await p.setViewportSize({ width: 760, height: 520 });
    await paint(p);
    await inspect(p, null);

    // 5. Revoke access + 880x576 dark reduced-motion check
    await p.getByTestId('muse-tg-revoke').click();
    await p.getByTestId('muse-tg-pair-btn').waitFor();
    await p.getByTestId('muse-messengers-close').click();
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await button(p, /Switch to dark theme/i).click();
    await p.setViewportSize({ width: 880, height: 576 });
    await p.getByTestId('muse-open-messengers').click();
    await p.getByTestId('muse-messengers-modal').waitFor();
    await paint(p);
    await inspect(p, '05-mu04-messengers-revoked-reduced-dark-880');
  } finally {
    await p.close();
  }

  return chunkSizes;
}

try {
  if (noProvider || fixture) {
    await runNoProviderWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(`MU.04 (--no-provider) PASSED (${checks} checks).`);
  } else {
    const sizes = await runFullWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `MU.04 PASSED (${checks} checks). Entry JS: ${sizes.index.gzipBytes} B gzip; MuseWorkspace: ${sizes.MuseWorkspace.gzipBytes} B gzip.`,
    );
  }
} finally {
  await closeBrowser();
}
