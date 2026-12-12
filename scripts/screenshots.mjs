import { preview } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b2');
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

async function hireViaUi(page, { roleName, characterName, paletteName, minionName }) {
  await page.getByRole('button', { name: 'Hire a minion' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Hire a minion' });
  await dialog.waitFor({ state: 'visible' });

  await dialog.getByRole('radio', { name: new RegExp(`^${roleName}\\b`, 'i') }).click();
  await dialog.getByRole('button', { name: 'Next' }).click();

  await dialog.getByRole('radio', { name: characterName, exact: true }).click();
  await dialog.getByRole('radio', { name: paletteName, exact: true }).click();
  const nameInput = dialog.getByLabel('Minion name');
  await nameInput.fill(minionName);
  await dialog.getByRole('button', { name: 'Next' }).click();

  await dialog.getByRole('button', { name: `Hire ${minionName}` }).click();
  await dialog.waitFor({ state: 'hidden' });
}

async function assertButtonFullyVisible(page, buttonLocator, label) {
  await buttonLocator.waitFor({ state: 'visible' });
  const viewport = page.viewportSize();
  const box = await buttonLocator.boundingBox();
  if (!box) {
    throw new Error(`Button "${label}" has no bounding box`);
  }
  const dialog = page.getByRole('dialog').last();
  const dialogBox = await dialog.boundingBox();
  if (!dialogBox) {
    throw new Error(`Dialog for "${label}" has no bounding box`);
  }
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

async function verifyAllModalsFitAtViewport(page, width, height) {
  await page.setViewportSize({ width, height });
  await sleep(100);

  // Exercise the real chat area at the minimum desktop width too.
  const header = page.locator('main header');
  if (await header.evaluate((el) => el.scrollWidth > el.clientWidth)) {
    throw new Error('Chat header overflows the window');
  }
  await page.getByRole('button', { name: 'Toggle threads' }).click();
  const threadInput = page.getByLabel('New thread title');
  await threadInput.waitFor({ state: 'visible' });
  await threadInput.press('Escape');
  await threadInput.waitFor({ state: 'hidden' });
  if (width === 760) {
    await page.getByRole('button', { name: /Open Cobalt profile/i }).click();
    await page.getByRole('tab', { name: 'Memory' }).click();
    await page.getByLabel('Minion memory').scrollIntoViewIfNeeded();
    if (process.env.MBOTS_SCREENSHOT_CHECK_DIR) await page.screenshot({ path: path.join(process.env.MBOTS_SCREENSHOT_CHECK_DIR, 'profile-small.png') });
    await page.getByRole('button', { name: 'Back to chat' }).click();
    await page.getByText('Ready for your review').waitFor();
    if (process.env.MBOTS_SCREENSHOT_CHECK_DIR) await page.screenshot({ path: path.join(process.env.MBOTS_SCREENSHOT_CHECK_DIR, 'chat-small.png') });
  }

  // 1. AI Providers modal
  await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
  await page.getByRole('menuitem', { name: /AI Providers/i }).click();
  const providersDialog = page.getByRole('dialog', { name: 'AI Providers' });
  await providersDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    providersDialog.getByRole('button', { name: 'Done', exact: true }),
    'Providers: Done',
  );
  await assertButtonFullyVisible(
    page,
    providersDialog.getByRole('button', { name: 'Re-check' }),
    'Providers: Re-check',
  );
  await providersDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await providersDialog.waitFor({ state: 'hidden' });

  // 2. Roles modal
  await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
  await page.getByRole('menuitem', { name: 'Roles' }).click();
  const rolesDialog = page.getByRole('dialog', { name: 'Role library' });
  await rolesDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    rolesDialog.getByRole('button', { name: 'Save template' }),
    'Roles: Save template',
  );
  await rolesDialog.getByRole('button', { name: 'Close modal' }).click();
  await rolesDialog.waitFor({ state: 'hidden' });

  // 3. Hire modal
  await page.locator('aside').getByRole('button', { name: 'Hire a minion' }).click();
  const hireDialog = page.getByRole('dialog', { name: 'Hire a minion' });
  await hireDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    hireDialog.getByRole('button', { name: 'Next' }),
    'Hire step 1: Next',
  );
  await hireDialog.getByRole('button', { name: 'Close modal' }).click();
  await hireDialog.waitFor({ state: 'hidden' });

  console.log(`Verified modal footers fit cleanly at ${width}x${height}`);
}

async function capture(page, filename) {
  await sleep(220);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath });
  console.log(`Captured ${path.relative(ROOT_DIR, fullPath)}`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // In-process Vite owns the socket, so cleanup also works on Windows.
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

      // Hire a small team of 4 minions
      await hireViaUi(page, {
        roleName: 'CEO',
        characterName: 'Cobalt',
        paletteName: 'Indigo',
        minionName: 'Cobalt',
      });
      await hireViaUi(page, {
        roleName: 'CFO',
        characterName: 'Mochi',
        paletteName: 'Mint',
        minionName: 'Mochi',
      });
      await page.getByRole('button', { name: /Open Mochi profile/i }).click();
      await page.getByRole('button', { name: 'Pin', exact: true }).click();
      await page.getByRole('button', { name: 'Back to chat' }).click();

      await hireViaUi(page, {
        roleName: 'Sales Executive',
        characterName: 'Bramble',
        paletteName: 'Amber',
        minionName: 'Bramble',
      });
      await page.getByRole('button', { name: /Open Bramble profile/i }).click();
      await page.getByRole('button', { name: 'Pin', exact: true }).click();
      await page.getByRole('button', { name: 'Back to chat' }).click();

      // Select Cobalt and pin
      await page.locator('aside').getByRole('button', { name: /Cobalt/i }).first().click();
      await page.getByRole('button', { name: /Open Cobalt profile/i }).click();
      await page.getByRole('button', { name: 'Pin', exact: true }).click();
      await page.getByRole('button', { name: 'Back to chat' }).click();
      await dismissAllToasts(page);

      // 1. Empty chat state with starter prompts (light)
      await capture(page, 'chat-empty-light.png');

      // 2. Send a message & wait for streaming reply
      await page.getByRole('textbox', { name: /Message Cobalt/i }).fill(
        'Help me pick our top 3 priorities for this week',
      );
      await page.getByRole('button', { name: 'Send message' }).click();
      await page.getByText('Ready for your review').waitFor({ state: 'visible', timeout: 5000 });
      await dismissAllToasts(page);
      await capture(page, 'chat-conversation-light.png');

      // 3. Threads drawer open with a side thread
      await page.getByRole('button', { name: 'Toggle threads' }).click();
      await page.getByLabel('New thread title').fill('Q3 Board Memo');
      await page.getByRole('button', { name: 'Create thread' }).click();
      await dismissAllToasts(page);
      await capture(page, 'chat-threads-light.png');
      await page.getByRole('button', { name: 'Close threads panel' }).click();
      await page.getByRole('button', { name: 'Back to Main' }).click();

      // 4. AI Providers modal (light)
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitem', { name: /AI Providers/i }).click();
      const providersDialog = page.getByRole('dialog', { name: 'AI Providers' });
      await providersDialog.waitFor({ state: 'visible' });
      await capture(page, 'providers-light.png');
      await providersDialog.getByRole('button', { name: 'Done', exact: true }).click();
      await providersDialog.waitFor({ state: 'hidden' });

      // 5. Profile Memory & Provider settings (light)
      await page.getByRole('button', { name: /Open Cobalt profile/i }).click();
      await page.getByRole('tab', { name: 'Memory' }).click();
      const notes = await page.getByLabel('Minion memory').inputValue();
      if (/^#{1,6}\s|(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json/im.test(notes)) {
        throw new Error('Memory editor exposes internal workspace formatting');
      }
      await capture(page, 'profile-memory-light.png');
      await page.getByRole('button', { name: 'Back to chat' }).click();

      // Verify modals fit at both 1100x720 and 760x520
      await verifyAllModalsFitAtViewport(page, 1100, 720);
      await verifyAllModalsFitAtViewport(page, 760, 520);

      // 6. Dark theme chat conversation
      await page.setViewportSize({ width: 1100, height: 720 });
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();
      await capture(page, 'chat-conversation-dark.png');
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
