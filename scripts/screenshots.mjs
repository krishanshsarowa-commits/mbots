import { preview } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b7');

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
      /(?:AGENTS|MEMORY|RUN-LOG)\.md|minion\.json|comp_live_|SuperSecret|\[\[\s*\/?delegate|\bcron\b/i.test(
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
  await sleep(160);
  await locator.scrollIntoViewIfNeeded();
  if (name === 'automation-editor-light') {
    await locator.getByLabel(/Quality check note/i).scrollIntoViewIfNeeded();
  }
  await verifyCleanSurface(page, locator, name);
  const overflow = await page.locator('main .mbots-scroll, [role="dialog"] .mbots-scroll').evaluateAll(
    (panels) => panels.some((panel) => panel.scrollWidth > panel.clientWidth + 2),
  );
  const truncated = await page.locator('aside button[aria-label^="Open "] .truncate').evaluateAll(
    (labels) => labels.filter((label) => label.scrollWidth > label.clientWidth + 1)
      .map((label) => [label.textContent, label.scrollWidth, label.clientWidth]),
  );
  if (overflow) throw new Error(`${name} has horizontal overflow at 760x520`);
  if (process.env.MBOTS_SMALL_SCREENSHOTS) {
    await page.screenshot({ path: path.join(ROOT_DIR, 'target', `${name}-small.png`), scale: 'css' });
  }
  if (truncated.length) throw new Error(`${name} clipped sidebar at 760x520: ${truncated}`);
  await page.setViewportSize(size);
  await sleep(140);
}

async function capture(page, fileName) {
  await sleep(220);
  await page.screenshot({ path: path.join(OUT_DIR, fileName), scale: 'css' });
  console.log(`Captured ${path.join('docs/buckets/b7', fileName)}`);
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

      // Seed a realistic 5-minion business team via Team Architect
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

      // Save a Show Me workflow on Bramble (Ops/Sales) so it can be attached to a schedule
      await page.locator('aside').getByRole('button', { name: /Bramble/i }).first().click();
      await page.getByRole('button', { name: /Open Bramble profile/i }).click();
      await page.getByRole('tab', { name: /Browser/i }).click();
      await page.getByRole('button', { name: 'Record with Show Me' }).click();
      const showMeDialog = page.getByRole('dialog');
      await showMeDialog.waitFor({ state: 'visible' });
      await showMeDialog.getByRole('button', { name: 'Start Show Me' }).click();
      await showMeDialog.getByText(/Export weekly summary/i).waitFor({ state: 'visible', timeout: 5000 });
      await showMeDialog.getByRole('button', { name: 'Stop & review steps' }).click();
      await showMeDialog.getByLabel(/Workflow name/i).fill('Check weekly supplier orders');
      await showMeDialog.getByRole('button', { name: 'Save workflow', exact: true }).click();
      await showMeDialog.waitFor({ state: 'hidden' });
      await dismissAllToasts(page);

      // 1. Configure Mochi Backup AI Provider & schedule Mochi's Morning cash & invoice check
      await page.locator('aside').getByRole('button', { name: /Mochi/i }).first().click();
      await page.getByRole('button', { name: /Open Mochi profile/i }).click();
      await page.getByLabel('Backup AI Provider').selectOption('opencode');

      // Open Automations Hub and create Mochi's Morning cash & invoice check (triggers backup failover preview!)
      await page.locator('aside').getByRole('button', { name: 'Open Automations' }).click();
      await page.getByRole('heading', { level: 1, name: 'Automations' }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: /Morning cash & invoice check/i }).click();
      let editorDialog = page.getByRole('dialog', { name: 'Schedule an automation' });
      await editorDialog.waitFor({ state: 'visible' });
      const mochiOptVal = await editorDialog
        .getByLabel('Teammate')
        .evaluate((sel) => {
          const opt = Array.from(sel.options).find((o) => /Mochi/i.test(o.text));
          return opt?.value ?? '';
        });
      if (mochiOptVal) {
        await editorDialog.getByLabel('Teammate').selectOption(mochiOptVal);
      }
      await editorDialog.getByRole('button', { name: 'Save schedule' }).click();
      await editorDialog.waitFor({ state: 'hidden' });
      await dismissAllToasts(page);

      // Capture Minion Profile with Backup AI Provider & active schedule in Automations tab (light)
      await page.locator('aside').getByRole('button', { name: /Mochi/i }).first().click();
      await page.getByRole('button', { name: /Open Mochi profile/i }).click();
      await page.getByRole('tab', { name: /Automations/i }).click();
      await page.getByText('Morning cash & invoice check').waitFor({ state: 'visible' });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, page.locator('main'), 'minion-backup-model-light');
      await capture(page, 'minion-backup-model-light.png');
      await verifySmallWindow(page, page.getByLabel('Backup AI Provider'), 'minion-backup-model-light');

      // 2. Open Automations Hub -> open editor for Bramble's supplier workflow schedule -> capture modal (light)
      await page.locator('aside').getByRole('button', { name: 'Open Automations' }).click();
      await page.getByRole('heading', { level: 1, name: 'Automations' }).waitFor({ state: 'visible' });

      // Open editor for Bramble's supplier workflow schedule and screenshot the modal
      await page.getByRole('button', { name: 'New automation' }).click();
      editorDialog = page.getByRole('dialog', { name: 'Schedule an automation' });
      await editorDialog.waitFor({ state: 'visible' });
      const brambleOptVal = await editorDialog
        .getByLabel('Teammate')
        .evaluate((sel) => {
          const opt = Array.from(sel.options).find((o) => /Bramble/i.test(o.text));
          return opt?.value ?? '';
        });
      await editorDialog.getByLabel('Teammate').selectOption(brambleOptVal);
      await editorDialog.getByLabel('Automation name').fill('Weekly supplier portal check');
      await editorDialog.getByRole('button', { name: 'Weekly', exact: true }).click();
      await editorDialog
        .getByLabel('What should they do?')
        .fill('Run supplier portal check and prepare restock order confirmation for owner approval.');
      const wfVal = await editorDialog
        .getByLabel(/Attach Show Me routine/i)
        .evaluate((sel) => {
          const opt = Array.from(sel.options).find((o) => /Check weekly supplier orders/i.test(o.text));
          return opt?.value ?? '';
        });
      if (wfVal) {
        await editorDialog.getByLabel(/Attach Show Me routine/i).selectOption(wfVal);
      }
      await editorDialog.getByLabel(/Must cover these topics/i).fill('status, shipment, action');
      await editorDialog.getByLabel(/Quality check note/i).fill('Flag delayed orders and list restock totals');
      await dismissAllToasts(page);
      await verifyCleanSurface(page, editorDialog, 'automation-editor-light');
      await capture(page, 'automation-editor-light.png');
      await verifySmallWindow(page, editorDialog, 'automation-editor-light');

      // Save the second schedule and run both so Hub & Morning Briefing are rich with live data
      await editorDialog.getByRole('button', { name: 'Save schedule' }).click();
      await editorDialog.waitFor({ state: 'hidden' });

      const runNowBtns = page.getByRole('button', { name: 'Run now' });
      const runCount = await runNowBtns.count();
      for (let i = 0; i < runCount; i += 1) {
        await runNowBtns.first().click();
        await sleep(160);
      }
      await sleep(300);
      await dismissAllToasts(page);

      // 3. Capture Automations Hub (light)
      await page.locator('main .mbots-scroll').first().evaluate((el) => { el.scrollTop = 0; });
      await verifyCleanSurface(page, page.locator('main'), 'automations-hub-light');
      await capture(page, 'automations-hub-light.png');
      await verifySmallWindow(page, page.getByRole('heading', { name: /Your schedules/i }), 'automations-hub-light');

      // 4. Open Morning Briefing -> generate Executive Digest -> capture Morning Briefing (light)
      await page.locator('aside').getByRole('button', { name: 'Open Morning Briefing' }).click();
      const briefingMain = page.getByRole('main', { name: 'Morning Business Briefing' });
      await briefingMain.waitFor({ state: 'visible' });
      await briefingMain.getByText(/Backup: OpenCode/i).waitFor({ state: 'visible', timeout: 5000 });
      await briefingMain.getByRole('button', { name: 'Generate executive digest' }).click();
      await briefingMain.getByText(/Executive Digest by/i).waitFor({ state: 'visible', timeout: 5000 });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, briefingMain, 'morning-briefing-light');
      await capture(page, 'morning-briefing-light.png');
      await verifySmallWindow(
        page,
        briefingMain.getByRole('region', { name: 'Pending overnight approvals' }),
        'morning-briefing-light',
      );

      // 5. Switch to Dark theme -> capture Morning Briefing (dark)
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();
      await briefingMain.locator('.mbots-scroll').evaluate((el) => {
        el.scrollTop = 0;
      });
      await dismissAllToasts(page);
      await verifyCleanSurface(page, briefingMain, 'morning-briefing-dark');
      await capture(page, 'morning-briefing-dark.png');
      await verifySmallWindow(
        page,
        briefingMain.getByRole('region', { name: 'Pending overnight approvals' }),
        'morning-briefing-dark',
      );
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
