import { preview } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b3');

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

async function checkArchitect(page, dialog, step) {
  const { width, height } = page.viewportSize();
  const problems = await dialog.evaluate((panel) => {
    const bounds = panel.getBoundingClientRect();
    const errors = [];
    if (bounds.left < 0 || bounds.top < 0 || bounds.bottom > globalThis.innerHeight || bounds.right > globalThis.innerWidth) {
      errors.push('dialog outside window');
    }
    for (const node of [panel, ...panel.querySelectorAll('*')]) {
      if (node.clientWidth && node.scrollWidth > node.clientWidth + 1 && !node.matches('input,svg *')) {
        errors.push(node.tagName + ' ' + node.className);
      }
    }
    const visible = [panel.textContent, ...Array.from(panel.querySelectorAll('input,textarea'), (el) => el.value)];
    if (visible.some((text) => /(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json|\b(?:CLI|JSON|slug)\b|^\s*#+\s/im.test(text))) {
      errors.push('internal wording');
    }
    return errors;
  });
  if (problems.length) throw new Error(`${step} at ${width}x${height}: ${problems.join(', ')}`);
  if (process.env.MBOTS_SCREENSHOT_CHECK_DIR) {
    await page.screenshot({
      path: path.join(process.env.MBOTS_SCREENSHOT_CHECK_DIR, `${step}-${width}.png`),
      scale: 'css',
    });
  }
}

async function verifyAllModalsFitAtViewport(page, width, height) {
  await page.setViewportSize({ width, height });
  await sleep(100);

  // Chat header must not overflow
  const header = page.locator('main header');
  if (await header.evaluate((el) => el.scrollWidth > el.clientWidth)) {
    throw new Error(`Chat header overflows at ${width}x${height}`);
  }

  // 1. Team Architect modal (Step 1 + Step 3)
  await page.locator('aside').getByRole('button', { name: 'Build team with Architect' }).click();
  const archDialog = page.getByRole('dialog', { name: 'Team Architect' });
  await archDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    archDialog.getByRole('button', { name: 'Design my team' }),
    'Architect Step 1: Design my team',
  );
  await archDialog.getByRole('button', { name: 'Agency / Consulting' }).click();
  await checkArchitect(page, archDialog, 'description');
  if (await archDialog.locator('.mbots-scroll').evaluate((el) => el.scrollHeight > el.clientHeight + 1)) {
    throw new Error(`Architect description needs scrolling at ${width}x${height}`);
  }
  await archDialog.getByRole('radio', { name: /Full team/ }).click();
  await archDialog.getByRole('button', { name: 'Starter blueprint' }).click();
  await archDialog.getByText('Client Success Lead', { exact: true }).waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    archDialog.getByRole('button', { name: /Hire \d+ minion/i }),
    'Architect Step 3: Hire minions',
  );
  await checkArchitect(page, archDialog, 'roster');
  await archDialog.getByRole('button', { name: /character and color/ }).first().click();
  await archDialog.getByRole('button', { name: /instructions/i }).first().click();
  await checkArchitect(page, archDialog, 'customize');
  const brief = archDialog.getByLabel('Shared business overview');
  await brief.scrollIntoViewIfNeeded();
  await checkArchitect(page, archDialog, 'overview');
  await assertButtonFullyVisible(page, brief, 'Business overview');
  await archDialog.getByRole('button', { name: 'Close modal' }).click();
  await archDialog.waitFor({ state: 'hidden' });

  // 2. AI Providers modal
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

  // 3. Roles modal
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

  // 4. Hire modal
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

      // 1. Empty state with "Hire your AI team" hero & Architect CTA
      await capture(page, 'empty-architect-light.png');

      // 2. Open Team Architect Step 1 and fill business description
      await page.getByRole('button', { name: 'Build my team with the Architect' }).click();
      const archDialog = page.getByRole('dialog', { name: 'Team Architect' });
      await archDialog.waitFor({ state: 'visible' });
      await archDialog.getByRole('button', { name: 'Software' }).click();
      await capture(page, 'architect-step1-light.png');

      // 3. Generate proposed team and inspect Step 3 (Light)
      // Hold the lazy preview data so both progress layouts are checked without racing the timer.
      let resume;
      const ready = new Promise((resolve) => { resume = resolve; });
      await page.route('**/architectBlueprint-*.js', async (route) => {
        await ready;
        await route.continue();
      }, { times: 1 });
      await archDialog.getByRole('button', { name: 'Design my team' }).click();
      try {
        await archDialog.getByText('Designing your team of 5…').waitFor({ timeout: 5000 });
        for (const [width, height] of [[760, 520], [1100, 720]]) {
          await page.setViewportSize({ width, height });
          await checkArchitect(page, archDialog, 'designing');
          await assertButtonFullyVisible(page, archDialog.getByText('Cancel'), 'Cancel design');
        }
      } finally {
        resume();
      }
      await archDialog.getByText('Product Strategist', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });

      const modalText = await archDialog.textContent();
      if (/(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json/i.test(modalText ?? '')) {
        throw new Error('Architect modal exposed internal filenames');
      }
      await capture(page, 'architect-step3-light.png');

      // 4. Hire the 5-minion team -> lands in lead minion Chat
      await archDialog.getByRole('button', { name: 'Hire 5 minions' }).click();
      await archDialog.waitFor({ state: 'hidden' });
      await page.getByRole('textbox', { name: /Message Cobalt/i }).waitFor({ state: 'visible' });
      await page.getByText('Your 5-minion team is ready!').waitFor();
      await capture(page, 'architect-hired-chat-light.png');
      await dismissAllToasts(page);

      // Verify seeded memory is clean plain English
      await page.getByRole('button', { name: /Open Cobalt profile/i }).click();
      await page.getByRole('tab', { name: 'Memory' }).click();
      const notes = await page.getByLabel('Minion memory').inputValue();
      if (!/software business/i.test(notes)) {
        throw new Error('Expected seeded business overview in lead minion memory');
      }
      if (/^#{1,6}\s|(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json/im.test(notes)) {
        throw new Error('Memory editor exposes internal workspace formatting');
      }
      await page.getByRole('button', { name: 'Back to chat' }).click();

      // Verify all modals fit cleanly at 1100x720 and 760x520
      await verifyAllModalsFitAtViewport(page, 1100, 720);
      await verifyAllModalsFitAtViewport(page, 760, 520);

      // 5. Dark mode Team Architect Step 3
      await page.setViewportSize({ width: 1100, height: 720 });
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();

      await page.locator('aside').getByRole('button', { name: 'Build team with Architect' }).click();
      const darkDialog = page.getByRole('dialog', { name: 'Team Architect' });
      await darkDialog.waitFor({ state: 'visible' });
      await darkDialog.getByRole('button', { name: 'Agency / Consulting' }).click();
      await darkDialog.getByRole('button', { name: 'Design my team' }).click();
      await darkDialog.getByText('Client Success Lead', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
      await checkArchitect(page, darkDialog, 'dark');
      await capture(page, 'architect-step3-dark.png');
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
