import { preview } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b5');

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
      /(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json|comp_live_|\[\[\s*\/?delegate/i.test(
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

async function verifyResponsiveLayouts(page, width, height) {
  await page.setViewportSize({ width, height });
  await sleep(120);

  const header = page.locator('main header');
  if (await header.evaluate((el) => el.scrollWidth > el.clientWidth + 2)) {
    throw new Error(`Main header overflows at ${width}x${height}`);
  }
  await verifyCleanSurface(page, page.locator('main'), 'main-workspace');

  // Verify Connected Apps modal fits cleanly without overflow
  await page.getByRole('button', { name: 'Open Connected Apps' }).click();
  const appsDialog = page.getByRole('dialog', { name: 'Connected Apps' });
  await appsDialog.waitFor({ state: 'visible' });
  await verifyCleanSurface(page, appsDialog, 'connected-apps-modal');
  await appsDialog.getByRole('tab', { name: /Direct MCP Servers/ }).click();
  await appsDialog.getByRole('button', { name: 'Add Direct MCP Server' }).click();
  await appsDialog.getByRole('button', { name: 'Local Command' }).click();
  await verifyCleanSurface(page, appsDialog, 'direct-server-form');
  await appsDialog.getByLabel('Command', { exact: true }).focus();
  await page.keyboard.press('Escape');
  await appsDialog.getByRole('button', { name: 'Add Direct MCP Server' }).waitFor();
  await page.keyboard.press('Escape');
  await appsDialog.waitFor({ state: 'hidden' });

  console.log(`Verified B5 layouts fit cleanly at ${width}x${height}`);
}

async function verifySmallWindow(page, locator, name) {
  await page.setViewportSize({ width: 760, height: 520 });
  await sleep(150);
  await locator.scrollIntoViewIfNeeded();
  await verifyCleanSurface(page, locator, name);
  await verifyCleanSurface(page, page.locator('main'), name + '-workspace');
  await page.setViewportSize({ width: 1100, height: 720 });
  await sleep(120);
}

async function capture(page, filename) {
  await sleep(220);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath, scale: 'css' });
  console.log(`Saved ${path.relative(ROOT_DIR, fullPath)}`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await preview({
    root: ROOT_DIR,
    preview: {
      port: 4176,
      strictPort: false,
      host: '127.0.0.1',
    },
  });

  try {
    const address = server.httpServer?.address();
    const port = typeof address === 'object' && address ? address.port : 4176;
    const baseUrl = `http://127.0.0.1:${port}/`;

    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        viewport: { width: 1100, height: 720 },
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.evaluate(() => {
        globalThis.localStorage.clear();
      });
      await page.reload({ waitUntil: 'networkidle' });

      // Build a starter team via Team Architect so the sidebar & workspace feel alive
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

      // 1. Open Connected Apps modal, save Composio key, connect Gmail, Stripe & Slack (light)
      await page.getByRole('button', { name: 'Open Connected Apps' }).click();
      const appsDialog = page.getByRole('dialog', { name: 'Connected Apps' });
      await appsDialog.waitFor({ state: 'visible' });
      await appsDialog.getByLabel(/Composio API key/i).fill('comp_live_mbots_9a2f');
      await appsDialog.getByRole('button', { name: 'Save & verify' }).click();
      await appsDialog.getByText('comp••••9a2f').waitFor({ state: 'visible' });

      await appsDialog.getByRole('button', { name: 'Connect Gmail' }).click();
      await appsDialog.getByRole('button', { name: 'Connect Stripe' }).click();
      await appsDialog.getByRole('button', { name: 'Connect Slack' }).click();
      await appsDialog.locator('.mbots-scroll').evaluate((el) => {
        el.scrollTop = 0;
      });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, appsDialog, 'connected-apps-light');
      await capture(page, 'connected-apps-light.png');
      await appsDialog.getByRole('button', { name: 'Close modal' }).click();
      await appsDialog.waitFor({ state: 'hidden' });

      // 2. Open Bramble's Profile -> Connected Apps tab & configure per-minion access (light)
      await page.locator('aside').getByRole('button', { name: /Bramble/i }).first().click();
      await page.getByRole('button', { name: /Open Bramble profile/i }).click();
      await page.getByRole('tab', { name: /Connected Apps/i }).click();
      const gmailGroup = page.getByRole('group', { name: 'Gmail access for Bramble' });
      await gmailGroup.getByRole('button', { name: 'Can act' }).click();
      const slackGroup = page.getByRole('group', { name: 'Slack access for Bramble' });
      await slackGroup.getByRole('button', { name: 'Read only' }).click();
      await dismissAllToasts(page);
      await verifyCleanSurface(page, page.locator('main'), 'minion-apps-profile-light');
      await capture(page, 'minion-apps-profile-light.png');
      await verifySmallWindow(page, gmailGroup, 'minion-apps-profile-light');

      // 3. Back to chat with Bramble -> trigger live Approval Card for Gmail Send Email (light)
      await page.getByRole('button', { name: 'Back to chat' }).click();
      const brambleComposer = page.getByRole('textbox', { name: /Message Bramble/i });
      await brambleComposer.waitFor({ state: 'visible' });
      await brambleComposer.fill('Send our Q3 launch proposal email to Sarah.');
      await page.getByRole('button', { name: 'Send message' }).click();
      const pendingCard = page.getByRole('region', {
        name: /Approval request: Send Email in Gmail/i,
      });
      await pendingCard.waitFor({ state: 'visible', timeout: 5000 });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, pendingCard, 'approval-card-pending-light');
      await capture(page, 'approval-card-pending-light.png');
      await verifySmallWindow(page, pendingCard, 'approval-card-pending-light');

      // 4. Approve & run -> capture completed Approval Card + Bramble's confirmation (light)
      await pendingCard.getByRole('button', { name: 'Approve & run' }).click();
      await pendingCard.getByText(/Approved & completed/i).waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('main').getByText(/after your approval/i).waitFor({ state: 'visible', timeout: 5000 });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, page.locator('main'), 'approval-card-approved-light');
      await capture(page, 'approval-card-approved-light.png');
      await verifySmallWindow(page, pendingCard, 'approval-card-approved-light');

      // Verify responsive fit at both 1100x720 and 760x520
      await verifyResponsiveLayouts(page, 1100, 720);
      await verifyResponsiveLayouts(page, 760, 520);
      await page.setViewportSize({ width: 1100, height: 720 });

      // 5. Switch to Mochi (CFO), enable Stripe Can act, switch to Dark theme -> Moves money Approval Card (dark)
      await page.locator('aside').getByRole('button', { name: /Mochi/i }).first().click();
      await page.getByRole('button', { name: /Open Mochi profile/i }).click();
      await page.getByRole('tab', { name: /Connected Apps/i }).click();
      const stripeGroup = page.getByRole('group', { name: 'Stripe access for Mochi' });
      await stripeGroup.getByRole('button', { name: 'Can act' }).click();
      await page.getByRole('button', { name: 'Back to chat' }).click();

      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();

      const mochiComposer = page.getByRole('textbox', { name: /Message Mochi/i });
      await mochiComposer.fill('Create the $450 Stripe invoice for Acme Co.');
      await page.getByRole('button', { name: 'Send message' }).click();
      const moneyCard = page.getByRole('region', {
        name: /Approval request: Create Invoice in Stripe/i,
      });
      await moneyCard.waitFor({ state: 'visible', timeout: 5000 });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, moneyCard, 'approval-card-dark');
      await capture(page, 'approval-card-dark.png');
      await verifySmallWindow(page, moneyCard, 'approval-card-dark');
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
