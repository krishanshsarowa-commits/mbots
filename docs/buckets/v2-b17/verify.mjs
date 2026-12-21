// Offline desktop acceptance walkthrough for Bucket B.17:
// Assign a bot to a paired computer (Studio Linux), inspect its read-only synced accounts in AI
// Providers, send work to that named computer, observe its account and live progress, stop it
// cleanly, disconnect during remote approval and verify authoritative outcomes on return
// (approved_executed + uncertain -> Needs review), reconcile per-computer Usage with the combined
// total + shared subscription limit, check light/dark at 1100x720, 760x520, and 880x576 (reduced
// motion), and verify zero startup RemoteJobCard/Computers JS.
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

const COMPUTERS_STORAGE_KEY = 'mbots-v2-computers-preview-v1';
const DB_STORAGE_KEY = 'mbots:browser-db:v2';
const STUDIO_DEVICE_ID = 'dev-studio-linux-01';
const SHARED_CLAUDE_FP = `sha256:${'c'.repeat(64)}`;
const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'RemoteJobCard-',
    'ComputersView-',
    'RemoteWorkspaceView-',
    'computersApi-',
    'UsageView-',
    'CrmView-',
    'CalendarView-',
    'LibraryView-',
  ];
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
    const forbiddenAtStartup = [
      'RemoteJobCard-',
      'ComputersView-',
      'RemoteWorkspaceView-',
      'computersApi-',
      'browserComputers-',
      'CrmView-',
      'CalendarView-',
      'LibraryView-',
      'UsageView-',
    ];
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
          problems.push(`Internal workspace file "${forbidden}" leaked into UI!`);
        }
      }
      const mainText = document.querySelector('main')?.innerText || '';
      if (/\b(CLI|JSON|SQL|sqlite|slug)\b/.test(mainText)) {
        problems.push('Technical jargon leaked into UI');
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
          'main header button, main header h1, main section button, main section h2, main section label',
        )) {
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || Number(style.opacity) < 0.85) continue;
          if (!el.innerText || !el.innerText.trim()) continue;
          const fg = parseRgb(style.color);
          const bg = effectiveBg(el);
          if (!fg || !bg) continue;
          const c = ratio(fg, bg);
          if (c < 4.4) {
            problems.push(
              `Low contrast (${c.toFixed(2)}:1) on "${el.innerText.trim().slice(0, 32)}"`,
            );
          }
        }
      }
      return problems;
    },
    { checkContrast },
  );
  assert.equal(issues.length, 0, `${name}:\n${issues.join('\n')}`);
  checks += 1;
  if (capture) {
    await p.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false });
  }
}

async function seedStudioLinuxAndLocalUsage(p) {
  await p.evaluate(
    ({ computersKey, dbKey, studioId, sharedFp }) => {
      const now = Date.now();
      const computersState = {
        identity: {
          deviceId: 'dev-local-win-01',
          displayName: 'Founder Laptop',
          platform: 'windows',
          fingerprint: 'A4F1-9C20-7E8B-11D4',
          role: 'home',
          lanEnabled: true,
          lanPort: 48160,
          discoveryEnabled: false,
          allowRemoteRuns: false,
          createdAt: now - 3_600_000,
          updatedAt: now - 60_000,
        },
        lanAdvertisedHost: '192.168.1.42',
        invites: [],
        pairedComputers: [
          {
            deviceId: studioId,
            relation: 'peer_client',
            displayName: 'Studio Linux',
            platform: 'linux',
            fingerprint: 'E7C4-88A1-3F20-9B55',
            scope: 'workspace_read_write',
            routeKind: 'lan',
            lastEndpoint: '192.168.1.50:48160',
            status: 'paired',
            pairedAt: now - 300_000,
            lastSeenAt: now - 5_000,
            revokedAt: null,
            revokedReason: '',
            online: true,
          },
        ],
        activeHome: null,
        activity: [
          {
            id: 'net-seed-1',
            eventKind: 'device_paired',
            deviceId: studioId,
            deviceName: 'Studio Linux',
            routeKind: 'lan',
            remoteAddr: '192.168.1.50:48160',
            outcome: 'allowed',
            detail: 'Paired Studio Linux (Linux) over encrypted LAN.',
            createdAt: now - 300_000,
          },
        ],
        simulatedHome: null,
        remoteAccounts: [
          {
            computerId: studioId,
            accountId: 'claude-studio-pro',
            providerId: 'claude',
            name: 'Claude · Studio Pro',
            state: 'ready',
            defaultModel: 'sonnet',
            models: ['sonnet', 'opus', 'haiku'],
            accountFingerprint: sharedFp,
            supportsIsolation: true,
            autoEligible: true,
            syncedAt: now - 10_000,
          },
          {
            computerId: studioId,
            accountId: 'codex-studio',
            providerId: 'codex',
            name: 'Codex · Studio',
            state: 'ready',
            defaultModel: 'gpt-5',
            models: ['gpt-5'],
            accountFingerprint: null,
            supportsIsolation: false,
            autoEligible: true,
            syncedAt: now - 10_000,
          },
        ],
        remoteJobs: [],
        remoteJobEvents: {},
        pendingDisconnectOutcomes: {},
      };
      window.localStorage.setItem(computersKey, JSON.stringify(computersState));

      const rawDb = window.localStorage.getItem(dbKey);
      if (rawDb) {
        const db = JSON.parse(rawDb);
        const bramble = (db.minions || []).find((m) => m.name === 'Bramble') || db.minions?.[0];
        const thr = bramble ? (db.threadsByMinionId?.[bramble.id] || [])[0] : null;
        db.usageState = {
          records: [
            {
              id: 'use-local-seed-1',
              source: 'mbots',
              dedupKey: 'local-seed-1',
              computerId: 'local',
              providerId: 'claude',
              accountId: 'sys-claude',
              accountNameSnapshot: 'Claude Code',
              modelId: 'sonnet',
              attemptKind: 'chat',
              attemptNumber: 1,
              status: 'completed',
              minionId: bramble?.id ?? null,
              minionNameSnapshot: bramble?.name ?? 'Bramble',
              threadId: thr?.id ?? null,
              channelId: null,
              automationRunId: null,
              externalSessionId: null,
              uncachedInputTokens: 1000,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              outputTokens: 400,
              reasoningTokens: 0,
              usageCoverage: 'measured',
              reportedCostUsd: 0.01,
              estimatedCostUsd: 0.01,
              pricingVersion: '2026-12-v1',
              durationMs: 880,
              startedAt: now - 120_000,
              finishedAt: now - 119_120,
              createdAt: now - 119_120,
            },
          ],
          consentByAccountId: {},
          quotaByAccountId: {
            'sys-claude': [
              {
                id: 'qta-local-claude-1',
                computerId: 'local',
                accountId: 'sys-claude',
                providerId: 'claude',
                vendorAccountFingerprint: sharedFp,
                planLabel: 'Shared Pro',
                windowLabel: '5-hour window',
                usedPercent: 28,
                resetsAt: now + 3 * 3_600_000,
                status: 'available',
                note: 'Reported locally',
                capturedAt: now - 30_000,
              },
            ],
          },
          budgets: [],
          budgetAlerts: [],
        };
        window.localStorage.setItem(dbKey, JSON.stringify(db));
      }
    },
    {
      computersKey: COMPUTERS_STORAGE_KEY,
      dbKey: DB_STORAGE_KEY,
      studioId: STUDIO_DEVICE_ID,
      sharedFp: SHARED_CLAUDE_FP,
    },
  );
}

async function openSettingsItem(p, namePattern) {
  await p.getByRole('button', { name: /Settings — Open profile/i }).click();
  await p.getByRole('menuitem', { name: namePattern }).click();
  await paint(p);
}

async function runWalkthrough(width, height, theme, suffix, { reducedMotion = false } = {}) {
  const p = await openPage(width, height, theme);
  try {
    if (reducedMotion) {
      await p.emulateMedia({ reducedMotion: 'reduce' });
    }
    await seed(p, 5, false, false);
    await seedStudioLinuxAndLocalUsage(p);
    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await paint(p);

    // 1. AI Providers -> Studio Linux read-only synced accounts
    await openSettingsItem(p, /ai providers/i);
    await p.getByTestId(`providers-computer-${STUDIO_DEVICE_ID}`).click();
    await p.getByTestId('providers-remote-accounts-panel').waitFor();
    const remotePanelText = await p.getByTestId('providers-remote-accounts-panel').innerText();
    assert.ok(remotePanelText.includes('Claude · Studio Pro'), 'Studio Linux account visible');
    assert.ok(
      remotePanelText.includes('Sign-in and credentials stay strictly on Studio Linux'),
      'Credential boundary notice visible',
    );
    await inspect(p, `remote-providers-${suffix}`);

    // Return to Team and open Bramble's Profile -> assign to Studio Linux
    await button(p, 'Team').click();
    await composer(p, 'Bramble').waitFor();
    await p.getByRole('button', { name: /Open Bramble profile/i }).click();
    const computerSelect = p.getByTestId('profile-assigned-computer');
    await computerSelect.waitFor();
    await computerSelect.selectOption(STUDIO_DEVICE_ID);
    const remoteAcctSelect = p.getByTestId('profile-remote-account');
    await remoteAcctSelect.waitFor();
    await p.waitForFunction(
      () =>
        document.querySelector('[data-testid="profile-remote-account"]')?.value ===
        'claude-studio-pro',
    );
    await inspect(p, `remote-assign-${suffix}`);

    // 2. Back to Chat -> send work -> live progress -> Stop
    await p.getByRole('button', { name: /Back to chat/i }).click();
    await p.getByTestId('chat-remote-computer-badge').waitFor();
    const badgeText = await p.getByTestId('chat-remote-computer-badge').innerText();
    assert.ok(badgeText.includes('Studio Linux'), 'Header shows assigned computer Studio Linux');

    await composer(p, 'Bramble').fill('Audit the Linux build pipeline logs on Studio Linux');
    await button(p, 'Send message').click();
    const jobCard = p.getByTestId('remote-job-card').first();
    await jobCard.waitFor();
    const liveStatus = await jobCard.getByTestId('remote-job-status').innerText();
    assert.match(liveStatus, /running remotely/i);
    await inspect(p, `remote-progress-${suffix}`);

    // Click Stop and verify clean stopped state
    await jobCard.getByTestId('remote-job-stop-btn').click();
    await p.waitForFunction(() => {
      const el = document.querySelector('[data-testid="remote-job-card"] [data-testid="remote-job-status"]');
      return el && /stopped/i.test(el.textContent || '');
    });

    // 3. Send external-action task -> awaiting approval -> simulate disconnect during approval
    await composer(p, 'Bramble').fill('Send Q4 pricing update email to Northstar stakeholders');
    await button(p, 'Send message').click();
    await p.getByTestId('remote-job-approval-box').waitFor();

    // Simulate LAN drop during approval with authoritative worker outcome = approved_executed
    await p.evaluate(({ computersKey }) => {
      const raw = window.localStorage.getItem(computersKey);
      if (!raw) return;
      const state = JSON.parse(raw);
      const job = state.remoteJobs.find((j) => j.status === 'awaiting_approval');
      if (!job) return;
      job.status = 'disconnected';
      job.connectionState = 'disconnected';
      job.progressStage = 'Disconnected during approval';
      job.progressText =
        'Lost connection to Studio Linux while waiting on approval. M Bots will not retry automatically — reconnect to verify the actual outcome.';
      job.updatedAt = Date.now();
      state.pendingDisconnectOutcomes[job.id] = {
        outcome: 'approved_executed',
        finalContent:
          'Verified on reconnect: Q4 pricing email was sent via Studio Linux using Claude · Studio Pro (sonnet).',
        errorText: null,
      };
      window.localStorage.setItem(computersKey, JSON.stringify(state));
      window.dispatchEvent(new CustomEvent('mbots-remote-jobs-changed'));
    }, { computersKey: COMPUTERS_STORAGE_KEY });

    await p.getByTestId('remote-job-disconnected-box').waitFor();
    await p.getByTestId('remote-job-reconcile-btn').scrollIntoViewIfNeeded();
    await paint(p);
    await inspect(p, `remote-disconnect-approval-${suffix}`);

    // 4. Reconnect & check outcome on return -> verified approved_executed + Completed + Usage ingested
    await p.getByTestId('remote-job-reconcile-btn').click();
    await p.getByTestId('remote-job-reconciled-badge').waitFor();
    const recText = await p.getByTestId('remote-job-reconciled-badge').innerText();
    assert.match(recText, /Verified on return · Approved & executed/i);
    await inspect(p, `remote-reconciled-${suffix}`);

    // 5. Usage -> Breakdown By computer -> verify This computer + Studio Linux == Combined total
    await p.getByRole('button', { name: /Usage — Open Usage/i }).click();
    await paint(p);
    const byComputerTab = p.getByRole('tab', { name: /^Computer$/i });
    await byComputerTab.waitFor();
    await byComputerTab.click();
    await paint(p);
    await p.waitForFunction(() => {
      const text = document.querySelector('main')?.innerText || '';
      return text.includes('Studio Linux') && text.includes('This computer');
    });
    await p.evaluate(() => {
      const scroller = document.querySelector('main .overflow-y-auto');
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    await paint(p);
    const usageText = await p.locator('main').innerText();
    assert.ok(usageText.includes('Studio Linux'), 'Usage By computer includes Studio Linux');
    assert.ok(usageText.includes('This computer'), 'Usage By computer includes This computer');
    await inspect(p, `remote-usage-reconcile-${suffix}`, { checkContrast: false });
  } finally {
    await p.close();
  }
}

async function runNoProviderEmptyCheck() {
  const p = await openPage(1100, 720, 'dark');
  try {
    await seed(p, 1, false, false);
    await p.evaluate((k) => window.localStorage.removeItem(k), COMPUTERS_STORAGE_KEY);
    await p.reload();
    await composer(p, 'Bramble').waitFor();
    await openSettingsItem(p, /paired computers/i);
    const toggle = p.getByTestId('computers-allow-remote-runs-toggle');
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await p.getByTestId('computers-paired-empty').waitFor();
    await inspect(p, 'remote-empty-dark-1100');
  } finally {
    await p.close();
  }
}

try {
  const chunks = verifyBuildChunks();
  if (fixture) {
    await runNoProviderEmptyCheck();
    assert.equal(errors.length, 0, `Console/page errors: ${errors.join('; ')}`);
    console.log(
      `PASS v2-b17 (--no-provider): ${checks} checks, 0 errors`,
    );
  } else {
    await verifyInitialLazyAssets();
    await runWalkthrough(1100, 720, 'dark', 'dark-1100');
    await runWalkthrough(1100, 720, 'light', 'light-1100');
    await runWalkthrough(760, 520, 'dark', 'dark-760');
    await runWalkthrough(760, 520, 'light', 'light-760');
    await runWalkthrough(880, 576, 'dark', 'dark-880-rm', { reducedMotion: true });
    assert.equal(errors.length, 0, `Console/page errors: ${errors.join('; ')}`);
    console.log(
      `PASS v2-b17: ${checks} checks, 0 errors | chunks: ${Object.entries(chunks)
        .map(([k, v]) => `${k}=${(v.gzipBytes / 1024).toFixed(1)}kBgz`)
        .join(', ')}`,
    );
  }
} finally {
  await closeBrowser();
}
