import { preview } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b4');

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

async function assertButtonFullyVisible(page, buttonLocator, label) {
  await buttonLocator.waitFor({ state: 'visible' });
  const viewport = page.viewportSize();
  const box = await buttonLocator.boundingBox();
  if (!box) throw new Error(`Button "${label}" has no bounding box`);
  const dialog = page.getByRole('dialog').last();
  const dialogBox = await dialog.boundingBox();
  if (!dialogBox) throw new Error(`Dialog for "${label}" has no bounding box`);
  const insideViewport =
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= viewport.width + 0.5 &&
    box.y + box.height <= viewport.height + 0.5;
  const insideDialog =
    box.x >= dialogBox.x - 0.5 &&
    box.y >= dialogBox.y - 0.5 &&
    box.x + box.width <= dialogBox.x + dialogBox.width + 0.5 &&
    box.y + box.height <= dialogBox.y + dialogBox.height + 0.5;
  if (!insideViewport || !insideDialog) {
    throw new Error(
      `Footer button "${label}" is clipped at ${viewport.width}x${viewport.height}: ` +
        `button=${JSON.stringify(box)}, dialog=${JSON.stringify(dialogBox)}`,
    );
  }
}

async function dismissAllToasts(page) {
  const dismissButtons = page.getByRole('button', { name: 'Dismiss notification' });
  while ((await dismissButtons.count()) > 0) {
    await dismissButtons.first().click();
  }
}

async function verifyTeamView(page, locator, name) {
  const { width, height } = page.viewportSize();
  await locator.waitFor({ state: 'visible' });
  const problem = await locator.evaluate((panel) => {
    const box = panel.getBoundingClientRect();
    if (box.left < 0 || box.top < 0 || box.right > globalThis.innerWidth || box.bottom > globalThis.innerHeight) return 'outside viewport';
    if (panel.scrollWidth > panel.clientWidth + 1) return 'horizontal overflow';
    if (/(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json|\b(?:CLI|JSON|slug|DAG)\b|\[\[\s*\/?delegate|^\s*#+\s/im.test(panel.innerText)) return 'internal wording';
    return null;
  });
  if (problem) throw new Error(name + ' at ' + width + '×' + height + ' ' + problem);
  if (process.env.MBOTS_SCREENSHOT_CHECK_DIR) {
    await page.screenshot({
      path: path.join(process.env.MBOTS_SCREENSHOT_CHECK_DIR, name + '-' + width + '.png'),
      scale: 'css',
    });
  }
}

async function verifyAllModalsFitAtViewport(page, width, height) {
  await page.setViewportSize({ width, height });
  await sleep(100);

  const header = page.locator('main header');
  if (await header.evaluate((el) => el.scrollWidth > el.clientWidth)) {
    throw new Error(`Main header overflows at ${width}x${height}`);
  }

  const composer = page.getByRole('textbox', { name: /Message #Team HQ/i });
  await verifyTeamView(page, page.locator('main'), 'channel');
  await composer.fill('@');
  await composer.press('ArrowUp');
  const list = page.getByRole('listbox', { name: 'Mention a teammate' });
  await verifyTeamView(page, list, 'mentions');
  const last = list.getByRole('option').last();
  if (await last.getAttribute('aria-selected') !== 'true' ||
      await composer.getAttribute('aria-activedescendant') !== await last.getAttribute('id')) {
    throw new Error('Keyboard highlight did not follow ArrowUp');
  }
  await composer.press('Escape');
  await list.waitFor({ state: 'hidden' });
  if (!await composer.evaluate((el) => el === globalThis.document.activeElement)) throw new Error('Lost composer focus');
  await composer.fill('');

  // 1. Org Chart modal
  await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
  await page.getByRole('menuitem', { name: 'Team org chart' }).click();
  const orgDialog = page.getByRole('dialog', { name: 'Team org chart' });
  await orgDialog.waitFor({ state: 'visible' });
  await verifyTeamView(page, orgDialog, 'org');
  await assertButtonFullyVisible(
    page,
    orgDialog.getByRole('button', { name: 'Done', exact: true }),
    'Org Chart: Done',
  );
  await orgDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await orgDialog.waitFor({ state: 'hidden' });

  // 2. New Channel modal
  await page.locator('aside').getByRole('button', { name: 'New channel' }).click();
  const chDialog = page.getByRole('dialog', { name: 'New team channel' });
  await chDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    chDialog.getByRole('button', { name: 'Create channel' }),
    'Channel modal: Create channel',
  );
  await chDialog.getByRole('button', { name: 'Close modal' }).click();
  await chDialog.waitFor({ state: 'hidden' });

  // 3. AI Providers modal
  await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
  await page.getByRole('menuitem', { name: /AI Providers/i }).click();
  const providersDialog = page.getByRole('dialog', { name: 'AI Providers' });
  await providersDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    providersDialog.getByRole('button', { name: 'Done', exact: true }),
    'Providers: Done',
  );
  await providersDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await providersDialog.waitFor({ state: 'hidden' });

  console.log(`Verified B4 modal footers fit cleanly at ${width}x${height}`);
}

async function capture(page, filename) {
  await sleep(220);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath });
  console.log(`Captured ${path.relative(ROOT_DIR, fullPath)}`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  try {
    const URL = server.resolvedUrls.local[0];
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({
        viewport: { width: 1100, height: 720 },
        deviceScaleFactor: 2,
      });

      await page.goto(URL, { waitUntil: 'networkidle' });
      await page.evaluate(() => globalThis.localStorage.clear());
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('h1');

      // Hire a 5-minion team via Team Architect (automatically builds org chart + Team HQ channel!)
      await page.getByRole('button', { name: 'Build my team with the Architect' }).click();
      const archDialog = page.getByRole('dialog', { name: 'Team Architect' });
      await archDialog.waitFor({ state: 'visible' });
      await archDialog.getByRole('button', { name: 'Software', exact: true }).click();
      await archDialog.getByRole('button', { name: 'Starter blueprint' }).click();
      await archDialog.getByText('Product Strategist', { exact: true }).waitFor({ state: 'visible' });
      await archDialog.getByRole('button', { name: 'Hire 5 minions' }).click();
      await archDialog.waitFor({ state: 'hidden' });
      await page.getByRole('textbox', { name: /Message Cobalt/i }).waitFor({ state: 'visible' });
      await dismissAllToasts(page);

      // 1. Visual Org Chart modal (light)
      await page.locator('aside').getByRole('button', { name: 'Open team org chart' }).click();
      const orgDialog = page.getByRole('dialog', { name: 'Team org chart' });
      await orgDialog.waitFor({ state: 'visible' });
      // Nest Kip under Mochi for a realistic multi-level org chart demo
      await orgDialog.getByLabel('Manager for Kip').selectOption({ label: 'Mochi' });
      await dismissAllToasts(page);
      await capture(page, 'org-chart-light.png');
      await orgDialog.getByRole('button', { name: 'Done', exact: true }).click();
      await orgDialog.waitFor({ state: 'hidden' });

      // 2. Manager Delegation in Chat (light)
      await page.getByRole('textbox', { name: /Message Cobalt/i }).fill(
        'Prepare our Q3 product launch plan with roadmap priorities and sales outreach',
      );
      await page.getByRole('button', { name: 'Send message' }).click();
      await page.getByText(/Team at work · 2\/2 completed/i).waitFor({ state: 'visible', timeout: 5000 });
      await page.getByText('Ready for your review').first().waitFor({ state: 'visible', timeout: 5000 });
      await page.getByLabel('Delegated team tasks').getByRole('button', { name: /Details for/ }).first().click();
      await dismissAllToasts(page);
      await capture(page, 'delegation-chat-light.png');
      for (const [width, height] of [[760, 520], [1100, 720]]) {
        await page.setViewportSize({ width, height });
        const tasks = page.getByLabel('Delegated team tasks');
        await tasks.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await verifyTeamView(page, tasks, 'delegation');
      }

      // 3. Open Team HQ Channel & show @mention autocomplete popover (light)
      await page.locator('aside').getByRole('button', { name: /#Team HQ/i }).click();
      const chComposer = page.getByRole('textbox', { name: /Message #Team HQ/i });
      await chComposer.waitFor({ state: 'visible' });
      await chComposer.fill('@');
      await page.getByRole('listbox', { name: 'Mention a teammate' }).waitFor({ state: 'visible' });
      await capture(page, 'channel-mention-popover-light.png');

      // 4. Send channel message & capture automatic @mention handoff (light)
      await chComposer.fill('@Cobalt align our launch week schedule and loop in the team');
      await page.getByRole('button', { name: 'Send channel message' }).click();
      await page.getByText(/Handed off from Cobalt/i).waitFor({ state: 'visible', timeout: 5000 });
      await page.getByText(/Following up on/i).waitFor({ state: 'visible', timeout: 5000 });
      await dismissAllToasts(page);
      await capture(page, 'channel-handoff-light.png');

      // Verify all modals fit at both 1100x720 and 760x520
      await verifyAllModalsFitAtViewport(page, 1100, 720);
      await verifyAllModalsFitAtViewport(page, 760, 520);

      // 5. Dark theme Channel handoff view
      await page.setViewportSize({ width: 1100, height: 720 });
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();
      await capture(page, 'channel-handoff-dark.png');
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
