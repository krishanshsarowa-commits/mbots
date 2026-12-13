import { preview } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b6');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function launchBrowser() {
  const systemChrome = '/usr/bin/google-chrome';
  if (fs.existsSync(systemChrome)) {
    return chromium.launch({ executablePath: systemChrome });
  }
  return chromium.launch();
}

async function dismissAllToasts(page) {
  const dismissButtons = page.getByRole('button', { name: 'Dismiss notification' });
  while ((await dismissButtons.count()) > 0) {
    await dismissButtons.first().click();
  }
}

async function verifyCleanSurface(page, locator, name) {
  const { width, height } = page.viewportSize();
  await locator.waitFor({ state: 'visible' });
  const problem = await locator.evaluate((panel) => {
    const box = panel.getBoundingClientRect();
    if (
      box.left < -0.5 ||
      box.top < -0.5 ||
      box.right > globalThis.innerWidth + 0.5 ||
      box.bottom > globalThis.innerHeight + 0.5
    ) {
      return `outside viewport (${JSON.stringify(box)})`;
    }
    if (panel.scrollWidth > panel.clientWidth + 2) {
      return `horizontal overflow (${panel.scrollWidth} > ${panel.clientWidth})`;
    }
    if (
      /(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json|comp_live_|SuperSecret|\[\[\s*\/?delegate/i.test(
        panel.innerText,
      )
    ) {
      return 'internal wording or unmasked secret';
    }
    return null;
  });
  if (problem) {
    throw new Error(`${name} at ${width}x${height}: ${problem}`);
  }
}

async function verifySmallWindow(page, locator, name) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 760, height: 520 });
  await sleep(140);
  await locator.scrollIntoViewIfNeeded();
  await verifyCleanSurface(page, locator, name);
  await page.setViewportSize(size);
  await sleep(120);
}

async function capture(page, fileName) {
  await sleep(200);
  await page.screenshot({ path: path.join(OUT_DIR, fileName), scale: 'css' });
  console.log(`Captured ${path.join('docs/buckets/b6', fileName)}`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await preview({
    root: ROOT_DIR,
    preview: { host: '127.0.0.1', port: 0, strictPort: false },
  });

  try {
    const url = server.resolvedUrls?.local?.[0];
    if (!url) throw new Error('Vite preview server did not expose a local URL.');

    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        viewport: { width: 1100, height: 720 },
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.evaluate(() => {
        globalThis.localStorage.clear();
      });
      await page.reload({ waitUntil: 'networkidle' });

      // Seed a realistic 5-minion team via Team Architect
      await page.getByRole('button', { name: 'Build my team with the Architect' }).click();
      const archDialog = page.getByRole('dialog', { name: 'Team Architect' });
      await archDialog.waitFor({ state: 'visible' });
      await archDialog.getByRole('button', { name: /Software/i }).click();
      await archDialog.getByRole('button', { name: 'Design my team' }).click();
      await archDialog.getByRole('button', { name: /Hire 5 minions/i }).waitFor({
        state: 'visible',
        timeout: 10000,
      });
      await archDialog.getByRole('button', { name: /Hire 5 minions/i }).click();
      await archDialog.waitFor({ state: 'hidden', timeout: 5000 });
      await dismissAllToasts(page);

      // 1. Open Bramble's Profile -> Browser tab, turn on Can interact & Open browser (light)
      await page.locator('aside').getByRole('button', { name: /Bramble/i }).first().click();
      await page.getByRole('button', { name: /Open Bramble profile/i }).click();
      await page.getByRole('tab', { name: /Browser/i }).click();
      await page.getByText(/Google Chrome ready/i).waitFor({ state: 'visible' });

      const accessGroup = page.getByRole('group', { name: 'Browser access for Bramble' });
      await accessGroup.getByRole('button', { name: 'Can interact' }).click();
      await page.getByLabel(/Default portal or website/i).fill('https://portal.northstar-supply.example/orders');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('button', { name: /Open browser to sign in/i }).click();
      await page.getByText(/Browser open/i).waitFor({ state: 'visible' });
      await page.locator('#profile-panel').evaluate((el) => {
        el.scrollTop = 0;
      });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, page.locator('main'), 'browser-profile-light');
      await capture(page, 'browser-profile-light.png');
      await verifySmallWindow(page, accessGroup, 'browser-profile-light');

      // 2. Open Show Me modal, start live recording, capture live steps with password redaction (light)
      await page.getByRole('button', { name: 'Record with Show Me' }).click();
      const showMeDialog = page.getByRole('dialog');
      await showMeDialog.waitFor({ state: 'visible' });
      await showMeDialog.getByRole('button', { name: 'Start Show Me' }).click();
      await showMeDialog.getByText(/Export weekly summary/i).waitFor({
        state: 'visible',
        timeout: 5000,
      });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, showMeDialog, 'show-me-recording-light');
      await capture(page, 'show-me-recording-light.png');
      await verifySmallWindow(page, showMeDialog, 'show-me-recording-light');
      await page.keyboard.press('Escape');
      await showMeDialog.getByRole('button', { name: 'Keep steps' }).click();

      // 3. Stop recording, name & save workflow, run it once -> capture Saved Workflows list (light)
      await showMeDialog.getByRole('button', { name: 'Stop & review steps' }).click();
      const wfName = showMeDialog.getByLabel(/Workflow name/i);
      await verifySmallWindow(page, showMeDialog, 'show-me-review');
      await wfName.fill('Check weekly supplier orders');
      await showMeDialog.getByLabel(/Short note/i).fill('Filters pending shipments and exports weekly summary');
      await showMeDialog.getByRole('button', { name: 'Save workflow', exact: true }).click();
      await showMeDialog.waitFor({ state: 'hidden' });

      await page.locator('main').getByText('Check weekly supplier orders', { exact: true }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Run now' }).click();
      await page.locator('main').getByText(/Skipped 1 private field\./i).waitFor({ state: 'visible' });
      await page.locator('#profile-panel').evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, page.locator('main'), 'show-me-saved-workflows-light');
      await capture(page, 'show-me-saved-workflows-light.png');
      await verifySmallWindow(page, page.getByRole('button', { name: 'Run now' }), 'show-me-saved-workflows-light');
      const edit = page.getByRole('button', { name: 'Edit Check weekly supplier orders' });
      await edit.click();
      await showMeDialog.getByLabel('Workflow name').waitFor();
      await page.keyboard.press('Escape');
      await showMeDialog.waitFor({ state: 'hidden' });
      if (!(await edit.evaluate((el) => el === el.ownerDocument.activeElement))) throw new Error('Focus did not return to Edit');
      const remove = page.getByRole('button', { name: 'Delete Check weekly supplier orders' });
      await remove.click();
      await page.keyboard.press('Escape');
      await remove.waitFor();

      // 4. Back to chat -> verify Browser header pill & trigger Minion Browser Approval Card (light)
      await page.getByRole('button', { name: 'Back to chat' }).click();
      await page.getByRole('button', { name: 'Browser', exact: true }).waitFor({ state: 'visible' });
      const composer = page.getByRole('textbox', { name: /Message Bramble/i });
      await composer.fill('Open the supplier portal and submit the purchase order for Q4 restock.');
      await page.getByRole('button', { name: 'Send message' }).click();
      const browserCard = page.getByRole('region', {
        name: /Approval request:.*in Minion Browser/i,
      });
      await browserCard.waitFor({ state: 'visible', timeout: 5000 });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, browserCard, 'browser-chat-approval-light');
      await capture(page, 'browser-chat-approval-light.png');
      await verifySmallWindow(page, browserCard, 'browser-chat-approval-light');

      // 5. Switch to Dark theme -> open Bramble's Browser tab via header Browser pill (dark)
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();
      await page.getByRole('button', { name: 'Browser', exact: true }).click();
      await page.locator('main').getByText('Check weekly supplier orders', { exact: true }).waitFor({ state: 'visible' });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, page.locator('main'), 'browser-profile-dark');
      await capture(page, 'browser-profile-dark.png');
      await verifySmallWindow(page, page.getByRole('group', { name: 'Browser access for Bramble' }), 'browser-profile-dark');
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error('Screenshot capture failed:', err);
  process.exit(1);
});
