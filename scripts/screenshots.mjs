import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b1');
const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // server not ready yet
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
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

async function verifyAllModalsFitAtViewport(page, width, height) {
  await page.setViewportSize({ width, height });
  await sleep(100);

  // 1. Roles modal
  await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
  await page.getByRole('menuitem', { name: 'Roles' }).click();
  const rolesDialog = page.getByRole('dialog', { name: 'Role library' });
  await rolesDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    rolesDialog.getByRole('button', { name: 'Save template' }),
    'Roles: Save template',
  );
  await assertButtonFullyVisible(
    page,
    rolesDialog.getByRole('button', { name: 'Close', exact: true }),
    'Roles: Close',
  );
  if (width === 760 && height === 520) {
    await capture(page, 'roles-min-size-light.png');
  }
  await rolesDialog.getByRole('button', { name: 'Close modal' }).click();
  await rolesDialog.waitFor({ state: 'hidden' });

  // 2. Hire modal (all 3 steps)
  await page.locator('aside').getByRole('button', { name: 'Hire a minion' }).click();
  const hireDialog = page.getByRole('dialog', { name: 'Hire a minion' });
  await hireDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    hireDialog.getByRole('button', { name: 'Next' }),
    'Hire step 1: Next',
  );
  await hireDialog.getByRole('button', { name: 'Next' }).click();
  await assertButtonFullyVisible(
    page,
    hireDialog.getByRole('button', { name: 'Next' }),
    'Hire step 2: Next',
  );
  await hireDialog.getByRole('button', { name: 'Next' }).click();
  await assertButtonFullyVisible(
    page,
    hireDialog.getByRole('button', { name: /^Hire / }),
    'Hire step 3: Hire',
  );
  await hireDialog.getByRole('button', { name: 'Close modal' }).click();
  await hireDialog.waitFor({ state: 'hidden' });

  // 3. Edit minion modal
  await page.locator('main').getByRole('button', { name: 'Edit', exact: true }).click();
  const editDialog = page.getByRole('dialog', { name: /^Edit / });
  await editDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    editDialog.getByRole('button', { name: 'Save changes' }),
    'Edit: Save changes',
  );
  await editDialog.getByRole('button', { name: 'Cancel' }).click();
  await editDialog.waitFor({ state: 'hidden' });

  // 4. Let go confirm modal
  await page.locator('main').getByRole('button', { name: 'Let go', exact: true }).click();
  const letGoDialog = page.getByRole('dialog', { name: /^Let .* go\?/ });
  await letGoDialog.waitFor({ state: 'visible' });
  await assertButtonFullyVisible(
    page,
    letGoDialog.getByRole('button', { name: 'Let go', exact: true }),
    'Let go confirm: Let go',
  );
  await letGoDialog.getByRole('button', { name: 'Cancel' }).click();
  await letGoDialog.waitFor({ state: 'hidden' });

  console.log(`Verified all 4 modal footers fully visible at ${width}x${height}`);
}

async function capture(page, filename) {
  await sleep(200);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath });
  console.log(`Captured ${path.relative(ROOT_DIR, fullPath)}`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const preview = spawn(
    'npx',
    ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: ROOT_DIR,
      stdio: 'ignore',
    },
  );

  try {
    await waitForServer(URL);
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

      // 1. Empty state (light)
      await capture(page, 'empty-light.png');

      // 2. Hire step 1 (light)
      await page.locator('main').getByRole('button', { name: 'Hire a minion' }).click();
      const dialog = page.getByRole('dialog', { name: 'Hire a minion' });
      await dialog.waitFor({ state: 'visible' });
      await dialog.getByRole('radio', { name: /^CEO\b/i }).click();
      await capture(page, 'hire-step1-light.png');

      // 3. Hire step 2 (light)
      await dialog.getByRole('button', { name: 'Next' }).click();
      await dialog.getByRole('radio', { name: 'Cobalt', exact: true }).click();
      await dialog.getByRole('radio', { name: 'Indigo', exact: true }).click();
      await dialog.getByLabel('Minion name').fill('Cobalt');
      await capture(page, 'hire-step2-light.png');

      // 4. Hire step 3 (light)
      await dialog.getByRole('button', { name: 'Next' }).click();
      await capture(page, 'hire-step3-light.png');

      // Complete hiring Cobalt and hire a few more teammates for the profile screenshot
      await dialog.getByRole('button', { name: 'Hire Cobalt' }).click();
      await dialog.waitFor({ state: 'hidden' });

      await hireViaUi(page, {
        roleName: 'CFO',
        characterName: 'Mochi',
        paletteName: 'Mint',
        minionName: 'Mochi',
      });
      await page.getByRole('button', { name: 'Pin', exact: true }).click();

      await hireViaUi(page, {
        roleName: 'Sales Executive',
        characterName: 'Bramble',
        paletteName: 'Amber',
        minionName: 'Bramble',
      });
      await page.getByRole('button', { name: 'Pin', exact: true }).click();

      await hireViaUi(page, {
        roleName: 'Marketing Lead',
        characterName: 'Zinnia',
        paletteName: 'Berry',
        minionName: 'Zinnia',
      });

      await hireViaUi(page, {
        roleName: 'Operations Manager',
        characterName: 'Kip',
        paletteName: 'Teal',
        minionName: 'Kip',
      });

      // Pin Cobalt too so the Pinned row shows 3 pinned teammates, then select Cobalt
      await page.locator('aside').getByRole('button', { name: /Cobalt/i }).first().click();
      await page.getByRole('button', { name: 'Pin', exact: true }).click();
      // Dismiss any active toast so profile screenshots are clean
      const dismissButtons = page.getByRole('button', { name: 'Dismiss notification' });
      while ((await dismissButtons.count()) > 0) {
        await dismissButtons.first().click();
      }

      // 5. Profile with teammates + pinned row (light)
      await capture(page, 'profile-light.png');

      // 6. Roles management modal (light, 1100x720)
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitem', { name: 'Roles' }).click();
      const rolesDialog = page.getByRole('dialog', { name: 'Role library' });
      await rolesDialog.waitFor({ state: 'visible' });
      await assertButtonFullyVisible(
        page,
        rolesDialog.getByRole('button', { name: 'Save template' }),
        'Roles (1100x720): Save template',
      );
      await capture(page, 'roles-light.png');
      await rolesDialog.getByRole('button', { name: 'Close modal' }).click();
      await rolesDialog.waitFor({ state: 'hidden' });

      // Verify all 4 modals at default (1100x720) and minimum (760x520) window sizes,
      // and capture roles-min-size-light.png at 760x520.
      await verifyAllModalsFitAtViewport(page, 1100, 720);
      await verifyAllModalsFitAtViewport(page, 760, 520);

      // Restore default size for dark theme profile screenshot
      await page.setViewportSize({ width: 1100, height: 720 });
      await sleep(100);

      // 7. Profile in dark theme
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();
      await capture(page, 'profile-dark.png');
    } finally {
      await browser.close();
    }
  } finally {
    preview.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('Screenshot capture failed:', err);
  process.exit(1);
});
