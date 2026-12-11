import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'buckets', 'b0');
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
      await page.waitForSelector('h1');
      await sleep(200);

      const lightPath = path.join(OUT_DIR, 'light.png');
      await page.screenshot({ path: lightPath });
      console.log(`Captured ${path.relative(ROOT_DIR, lightPath)}`);

      // Switch to dark theme via the real profile menu
      await page.getByRole('button', { name: 'Open profile and theme menu' }).click();
      await page.getByRole('menuitemradio', { name: 'Dark' }).click();
      await sleep(250);

      const darkPath = path.join(OUT_DIR, 'dark.png');
      await page.screenshot({ path: darkPath });
      console.log(`Captured ${path.relative(ROOT_DIR, darkPath)}`);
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
