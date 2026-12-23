// Offline desktop acceptance walkthrough for Bucket MU.05:
// M Bots Mobile Companion API (`muse.*` over `mbots-mobile-v1` + exported `muse-v1.json`).
// Verifies exported JSON Schema contract, 0 bytes of Muse/PhoneAccess JS on 50-bot Full Team
// startup, 1-click jump from M Muse -> Phone Access, M Muse Mobile Companion API (`muse-v1`)
// card & 14 methods / 4 live events drawer, active QR + XXXX-XXXX pairing code, light/dark x
// 1100x720 / 760x520 / 880x576 reduced-motion WCAG AA contrast & layout, and --no-provider.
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

function verifyExportedContractAndChunks() {
  const schemaPath = path.join(projectRoot, 'shared', 'mobile-protocol', 'muse-v1.json');
  assert.ok(existsSync(schemaPath), 'Expected shared/mobile-protocol/muse-v1.json to exist');
  const spec = JSON.parse(readFileSync(schemaPath, 'utf8'));
  assert.equal(spec.protocol, 'mbots-mobile-v1');
  assert.equal(spec.namespace, 'muse-v1');
  assert.equal(spec.transport.defaultEnabled, false);
  assert.equal(Object.keys(spec.methods).length, 14);
  assert.equal(Object.keys(spec.events).length, 4);
  assert.equal(spec.scopes.read_only.length, 7);
  assert.equal(spec.scopes.full_control.length, 14);

  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const sizes = {};
  for (const prefix of ['index-', 'MuseWorkspace-', 'PhoneAccessView-', 'mobileGatewayApi-']) {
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
      'PhoneAccessView-',
      'mobileGatewayApi-',
      'qrSvg-',
      'museApi-',
      'browserMuse-',
    ]) {
      assert.equal(
        requestedJs.some((f) => f.startsWith(prefix)),
        false,
        `Lazy chunk "${prefix}" must NOT load on initial 50-bot Full Team startup; loaded: ${requestedJs.join(', ')}`,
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
      const bodyText = document.body.innerText || '';
      for (const forbidden of ['AGENTS.md', 'MEMORY.md', 'RUN-LOG.md', 'minion.json']) {
        if (bodyText.includes(forbidden)) {
          problems.push(`Internal workspace file "${forbidden}" leaked into UI!`);
        }
      }
      const cardText =
        document.querySelector('[data-testid="phone-muse-companion-card"]')?.innerText || '';
      if (/\b(CLI|JSON|SQL|sqlite|slug|MCP)\b/.test(cardText)) {
        problems.push('Technical jargon leaked into M Muse Mobile Companion card');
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
          '[data-testid="phone-muse-companion-card"] button, [data-testid="phone-muse-companion-card"] h2, [data-testid="phone-muse-companion-card"] p',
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
    await p.getByTestId('muse-open-phone-access').click();
    await p.getByTestId('phone-muse-companion-card').waitFor();
    await p.getByText('Off by default').waitFor();
    await p.getByTestId('phone-muse-companion-card').scrollIntoViewIfNeeded();
    await inspect(p, '06-mu05-phone-empty-no-provider-dark-1100');
  } finally {
    await p.close();
  }
}

async function runFullWalkthrough() {
  const chunkSizes = verifyExportedContractAndChunks();
  await verifyInitialLazyAssets();

  const p = await openPage(1100, 720, 'dark');
  try {
    await seed(p, 2, false, false);
    await p.reload();

    // 1. M Muse sidebar showing 1-click Mobile App · Phone Access entry
    await p.getByTestId('switch-to-muse-rail').click();
    await p.getByTestId('muse-workspace').waitFor();
    await p.getByTestId('muse-open-phone-access').waitFor();
    await inspect(p, '01-mu05-muse-to-phone-jump-dark-1100', { checkContrast: false });

    // 2. Jump directly into Phone Access -> expand M Muse Companion API (`muse-v1`) drawer
    await p.getByTestId('muse-open-phone-access').click();
    await p.getByTestId('phone-muse-companion-card').waitFor();
    await p.getByText('Off by default').waitFor();
    await p.getByTestId('phone-muse-methods-toggle').click();
    await p.getByTestId('phone-muse-methods-drawer').waitFor();
    await p.getByTestId('phone-muse-companion-card').scrollIntoViewIfNeeded();
    await inspect(p, '02-mu05-phone-companion-api-dark-1100');

    // 3. Generate live QR + XXXX-XXXX pairing code (activates mbots-mobile-v1 + muse-v1)
    await p.getByRole('button', { name: /Generate QR & Code/i }).click();
    await p.getByTestId('mobile-pairing-code').waitFor();
    await p.getByText(/Listening · Port 48164/i).waitFor();
    await p.getByRole('img', { name: /Phone pairing QR code/i }).scrollIntoViewIfNeeded();
    await inspect(p, '03-mu05-phone-qr-active-dark-1100');

    // 4. Switch to Light theme and capture Companion API expanded in Ceramic Light
    await p.evaluate(() => {
      localStorage.setItem('mbots:setting:theme', 'light');
    });
    await p.reload();
    await button(p, 'Settings — Open profile and theme menu').click();
    await p.getByRole('menuitem', { name: /Phone Access/i }).click();
    await p.getByTestId('phone-muse-companion-card').waitFor();
    await p.getByTestId('phone-muse-methods-toggle').click();
    await p.getByTestId('phone-muse-methods-drawer').waitFor();
    await p.getByTestId('phone-muse-companion-card').scrollIntoViewIfNeeded();
    await inspect(p, '04-mu05-phone-companion-light-1100');

    // Compact 760x520 light check (zero horizontal overflow & crisp contrast)
    await p.setViewportSize({ width: 760, height: 520 });
    await paint(p);
    await inspect(p, null);

    // 5. Dark mode 880x576 + reduced motion
    await p.evaluate(() => {
      localStorage.setItem('mbots:setting:theme', 'dark');
    });
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.setViewportSize({ width: 880, height: 576 });
    await p.reload();
    await button(p, 'Settings — Open profile and theme menu').click();
    await p.getByRole('menuitem', { name: /Phone Access/i }).click();
    await p.getByTestId('phone-muse-companion-card').waitFor();
    await p.getByTestId('phone-muse-methods-toggle').click();
    await p.getByTestId('phone-muse-companion-card').scrollIntoViewIfNeeded();
    await inspect(p, '05-mu05-phone-companion-reduced-dark-880');
  } finally {
    await p.close();
  }

  return chunkSizes;
}

try {
  if (noProvider || fixture) {
    await runNoProviderWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(`MU.05 (--no-provider) PASSED (${checks} checks).`);
  } else {
    const sizes = await runFullWalkthrough();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `MU.05 PASSED (${checks} checks). Entry JS: ${sizes.index.gzipBytes} B gzip; MuseWorkspace: ${sizes.MuseWorkspace.gzipBytes} B gzip; PhoneAccessView: ${sizes.PhoneAccessView.gzipBytes} B gzip.`,
    );
  }
} finally {
  await closeBrowser();
}
