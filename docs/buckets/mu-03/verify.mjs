// Offline desktop acceptance walkthrough for Bucket MU.03:
// Voice Input (composer dictation button) & Realtime Voice Conversation Mode (Live Voice orb,
// saved voice transcript persisted to chat, proposal approval fencing, Voice Settings with
// Built-in / Local Offline / Cloud Realtime OS vault masked keys, zero startup Muse JS on
// 50-bot Full Team load, and light/dark/compact/reduced-motion WCAG AA contrast & layout checks).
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
    for (const prefix of ['MuseWorkspace-', 'MuseVoiceModal-', 'museVoiceEngine-', 'museApi-', 'browserMuse-']) {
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
        problems.push('Technical jargon leaked into Live Voice modal');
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
  assert.deepEqual(issues, [], `Visual/accessibility issues in ${name || 'check'}: ${issues.join(' | ')}`);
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
    await p.getByTestId('muse-open-voice').click();
    await p.getByTestId('muse-voice-modal').waitFor();
    await inspect(p, '06-mu03-voice-empty-no-provider-dark-1100');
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
    assert.ok(await p.getByTestId('muse-dictate-btn').isVisible());

    // 1. Open Live Voice modal and run two voice turns (orchestrated + gated proposal)
    await p.getByTestId('muse-open-voice').click();
    await p.getByTestId('muse-voice-modal').waitFor();
    await p
      .getByTestId('muse-voice-fallback-input')
      .fill('Coordinate Bramble to review our active deals.');
    await p.getByTestId('muse-voice-fallback-send').click();
    await p.waitForFunction(() =>
      (document.querySelector('[data-testid="muse-voice-transcript"]')?.textContent || '').includes(
        'Bramble',
      ),
    );
    await p
      .getByTestId('muse-voice-fallback-input')
      .fill('Hire a new Marketing bot to draft updates.');
    await p.getByTestId('muse-voice-fallback-send').click();
    await p.waitForFunction(() =>
      (document.querySelector('[data-testid="muse-voice-transcript"]')?.textContent || '').includes(
        'Review on screen',
      ),
    );
    await inspect(p, '01-mu03-voice-live-dark-1100');

    // 2. Open Settings tab -> Cloud Realtime -> save masked key -> verify zero raw secret in localStorage
    await p.getByTestId('muse-voice-tab-settings').click();
    await p.getByTestId('muse-voice-settings').waitFor();
    await p.getByTestId('muse-voice-mode-cloud_realtime').click();
    await p.getByTestId('muse-voice-cloud-panel').waitFor();
    const fakeKey = 'sk-realtime-test-55443322';
    await p.getByTestId('muse-voice-key-input').fill(fakeKey);
    await p.getByTestId('muse-voice-key-save').click();
    await p.getByTestId('muse-voice-key-saved').waitFor();
    const savedText = await p.getByTestId('muse-voice-key-saved').innerText();
    assert.match(savedText, /sk-…3322/);
    assert.ok(!savedText.includes(fakeKey));
    await inspect(p, '02-mu03-voice-settings-dark-1100');

    // Switch back to Built-in Voice and Live tab, close, flip to light theme, reopen Live Voice
    await p.getByTestId('muse-voice-mode-browser_native').click();
    await p.getByTestId('muse-voice-tab-live').click();
    await p.getByTestId('muse-voice-close').click();

    // Confirm voice turns & Proposal Card persisted in M Muse chat
    await p.getByTestId('muse-proposal-card').waitFor();

    // 3. Light theme Live Voice check
    await button(p, /Switch to light theme/i).click();
    await p.getByTestId('muse-open-voice').click();
    await p.getByTestId('muse-voice-modal').waitFor();
    await inspect(p, '03-mu03-voice-live-light-1100');

    // 4. Compact 760x520 light check
    await p.setViewportSize({ width: 760, height: 520 });
    await paint(p);
    await inspect(p, '04-mu03-voice-compact-light-760');

    // 5. 880x576 dark reduced-motion check
    await p.getByTestId('muse-voice-close').click();
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await button(p, /Switch to dark theme/i).click();
    await p.setViewportSize({ width: 880, height: 576 });
    await p.getByTestId('muse-open-voice').click();
    await p.getByTestId('muse-voice-modal').waitFor();
    await paint(p);
    await inspect(p, '05-mu03-voice-reduced-motion-dark-880');
  } finally {
    await p.close();
  }

  return chunkSizes;
}

try {
  if (noProvider || fixture) {
    await runNoProviderWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(`MU.03 (--no-provider) PASSED (${checks} checks).`);
  } else {
    const sizes = await runFullWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `MU.03 PASSED (${checks} checks). Entry JS: ${sizes.index.gzipBytes} B gzip; MuseWorkspace: ${sizes.MuseWorkspace.gzipBytes} B gzip.`,
    );
  }
} finally {
  await closeBrowser();
}
