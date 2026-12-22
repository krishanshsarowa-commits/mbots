// Offline desktop acceptance walkthrough for Bucket B9 M.01:
// Phone Access desktop gateway UI (default OFF, route selector, QR + 8-char pairing code,
// host fingerprint, paired phones, activity log, light/dark x 1100x720 / 760x520 / 880x576,
// keyboard Escape recovery, zero horizontal overflow, zero jargon, and zero startup Phone Access JS).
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
  openPage,
  paint,
  seed,
  textBox,
} from '../desktop-fixture.mjs';

const bucketDir = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = path.resolve(bucketDir, '../../..');
const shots = path.join(bucketDir, 'captures');
if (capture) mkdirSync(shots, { recursive: true });

const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = ['index-', 'PhoneAccessView-', 'mobileGatewayApi-'];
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
    const forbiddenAtStartup = ['PhoneAccessView-', 'mobileGatewayApi-', 'qrSvg-'];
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
async function inspect(p, name) {
  await p.mouse.move(0, 0);
  const toast = button(p, 'Dismiss notification');
  while (await toast.count()) await toast.first().click();
  await paint(p);
  const issues = await p.evaluate(() => {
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
        problems.push(`Internal filename leaked into UI: ${forbidden}`);
      }
    }
    return problems;
  });
  assert.deepEqual(issues, [], `Layout/a11y check failed on ${name}: ${issues.join('; ')}`);
  checks += 1;
  if (capture) {
    await p.screenshot({ path: path.join(shots, `${name}.png`) });
  }
}

async function openPhoneAccess(p) {
  await button(p, 'Settings — Open profile and theme menu').click();
  await p.getByRole('menuitem', { name: /Phone Access/i }).click();
  await p.getByRole('region', { name: 'Phone Access' }).waitFor();
  await p.getByText('Host fingerprint:').waitFor();
  await paint(p);
}

async function runViewportMatrix(width, height, scheme) {
  const tag = `${scheme}-${width}x${height}`;
  const p = await openPage(width, height, scheme);
  try {
    await seed(p, 12, false, false);
    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await openPhoneAccess(p);

    // 1. Default OFF state
    await p.getByText('Off by default').waitFor();
    await inspect(p, `m01-01-default-off-${tag}`);

    // 2. Generate QR & Pairing Code -> activates listener + renders monochrome QR SVG & XXXX-XXXX code
    await p.getByRole('button', { name: /Generate QR & Code/i }).click();
    const codeEl = p.getByTestId('mobile-pairing-code');
    await codeEl.waitFor();
    const codeText = (await codeEl.textContent()) ?? '';
    assert.match(codeText.trim(), /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const qrSvg = p.getByRole('img', { name: /Phone pairing QR code/i });
    await qrSvg.waitFor();
    const qrPathD = await qrSvg.locator('path').getAttribute('d');
    assert.ok(qrPathD && qrPathD.length > 200, 'Expected non-empty ISO QR SVG path');
    await p.getByText(/Listening · Port 48164/i).waitFor();
    await inspect(p, `m01-02-qr-active-${tag}`);

    // 3. Check reserved M.07 Relay route guardrail
    await p.getByRole('button', { name: /E2EE Relay/i }).click();
    assert.equal(
      await p.getByRole('button', { name: /Generate New Code/i }).isDisabled(),
      true,
      'Relay route must keep Generate disabled until Bucket M.07',
    );
    await p.getByRole('button', { name: /Local Wi-Fi \(LAN\)/i }).click();

    // 4. Cancel code + Escape closes cleanly back to Team
    await p.getByRole('button', { name: /Cancel code/i }).click();
    await p.getByText('No active pairing code').waitFor();
    await p.keyboard.press('Escape');
    await composer(p, 'Bramble').waitFor();
    checks += 1;
  } finally {
    await p.close();
  }
}

try {
  const chunkSizes = verifyBuildChunks();
  await verifyInitialLazyAssets();
  for (const scheme of ['dark', 'light']) {
    await runViewportMatrix(1100, 720, scheme);
    await runViewportMatrix(760, 520, scheme);
  }
  await runViewportMatrix(880, 576, 'dark');
  assert.deepEqual(errors, [], `Console/page errors detected: ${errors.join(' | ')}`);
  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        checks,
        errors: errors.length,
        chunks: chunkSizes,
      },
      null,
      2,
    ),
  );
} finally {
  await closeBrowser();
}
