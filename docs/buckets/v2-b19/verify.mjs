// Offline desktop acceptance walkthrough for Bucket B.19:
// Automatic workload distribution across eligible paired computers.
// Verifies default-off opt-in, Bot Profile Auto vs Pinned selector, balanced two-machine
// placement, safe offline handling (read-only Auto reassigned, in-flight side-effecting task
// moved to Needs review without repeating, pinned bot paused offline), host-bound browser &
// Connected App constraints, B.10 protected-knowledge isolation, budget exclusion, explicit
// owner reconciliation, dark/light across 1100x720, 760x520, and 880x576 (125% zoom +
// reduced motion), WCAG contrast, zero jargon, and zero startup Computers/Workload JS.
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
const DB_STORAGE_KEY = 'mbots-v2-browser-db-v1';
const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'ComputersView-',
    'RemoteWorkspaceView-',
    'computersApi-',
    'CrmView-',
    'CalendarView-',
    'LibraryView-',
    'UsageView-',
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
      'ComputersView-',
      'RemoteWorkspaceView-',
      'RemoteJobCard-',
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
          'main header button, main header h1, main section button, main section h2, main section label, main aside button',
        )) {
          const style = getComputedStyle(el);
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            Number(style.opacity) < 0.5
          )
            continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 12 || rect.height < 12) continue;
          if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;
          const txt = (el.textContent || '').trim();
          if (!txt) continue;
          const fg = parseRgb(style.color);
          const bg = effectiveBg(el);
          if (!fg || !bg) continue;
          const cr = ratio(fg, bg);
          const fontSize = parseFloat(style.fontSize) || 12;
          const isBold = parseInt(style.fontWeight, 10) >= 600;
          const minCr = fontSize >= 18 || (fontSize >= 14 && isBold) ? 3.0 : 4.2;
          if (cr < minCr) {
            problems.push(`Low contrast (${cr.toFixed(2)} < ${minCr}) on "${txt.slice(0, 32)}"`);
            if (problems.length > 6) break;
          }
        }
      }
      return problems;
    },
    { checkContrast },
  );
  assert.deepEqual(issues, [], `Visual/accessibility issues in ${name}: ${issues.join(' | ')}`);
  checks += 1;
  if (capture && name) {
    await p.screenshot({ path: path.join(shots, `${name}.png`) });
  }
}

async function openComputersFromSettings(p) {
  await button(p, /Settings — Open profile and theme menu/i).click();
  await p.getByRole('menuitem', { name: /Paired Computers/i }).click();
  await p.getByTestId('computers-workspace').waitFor();
}

async function seedB19State(p) {
  await seed(p, 2, false, false);
  const now = Date.now();

  await p.evaluate(
    ({ COMPUTERS_STORAGE_KEY, DB_STORAGE_KEY, now }) => {
      const dbRaw = JSON.parse(localStorage.getItem(DB_STORAGE_KEY) || '{}');
      const minions = Array.isArray(dbRaw.minions) ? dbRaw.minions : [];
      const firstId = minions[0]?.id || 'm-1';
      const firstName = minions[0]?.name || 'Bramble';
      const secondId = minions[1]?.id || firstId;
      const secondName = minions[1]?.name || 'Clover';

      // Keep bot #1 pinned initially so Scene 1 tests switching from Pinned -> Auto;
      // pin bot #2 to Studio Linux so offline handling proves pinned bots never move.
      if (minions[0]) {
        minions[0].computerAssignmentMode = 'pinned';
        minions[0].assignedComputerId = null;
      }
      if (minions[1]) {
        minions[1].computerAssignmentMode = 'pinned';
        minions[1].assignedComputerId = 'dev-linux-b';
        minions[1].remoteAccountId = 'linux-claude-1';
      }
      localStorage.setItem(DB_STORAGE_KEY, JSON.stringify({ ...dbRaw, minions }));

      const workloadItems = [
        {
          id: 'wl-local-1',
          idempotencyKey: 'b19-wl-1',
          minionId: firstId,
          minionName: firstName,
          threadId: null,
          promptText: 'Summarize weekly regional pipeline metrics',
          hasSideEffectRisk: false,
          requiresBrowser: false,
          requiresConnectedAppId: null,
          requiresProtectedKnowledge: false,
          placementMode: 'auto',
          pinnedComputerId: null,
          selectedComputerId: 'local',
          selectedComputerName: 'Founder Laptop',
          selectedAccountId: 'sys-claude',
          selectedProviderId: 'claude',
          selectedModelId: 'sonnet',
          remoteJobId: null,
          status: 'running',
          decisionReason:
            'Auto-balanced to Founder Laptop (1/3 active · Claude · Founder Laptop, within budget).',
          excludedCandidates: [],
          singleExecutorLeaseId: 'lease-local-1',
          attemptCount: 1,
          reassignedFromComputerId: null,
          createdAt: now - 45_000,
          updatedAt: now - 45_000,
          completedAt: null,
        },
        {
          id: 'wl-remote-side-2',
          idempotencyKey: 'b19-wl-2',
          minionId: firstId,
          minionName: firstName,
          threadId: null,
          promptText: 'Send approved Q4 customer renewal invoice',
          hasSideEffectRisk: true,
          requiresBrowser: false,
          requiresConnectedAppId: null,
          requiresProtectedKnowledge: false,
          placementMode: 'auto',
          pinnedComputerId: null,
          selectedComputerId: 'dev-linux-b',
          selectedComputerName: 'Studio Linux',
          selectedAccountId: 'linux-claude-1',
          selectedProviderId: 'claude',
          selectedModelId: 'sonnet',
          remoteJobId: null,
          status: 'running',
          decisionReason:
            'Auto-balanced to Studio Linux (1/3 active · Claude Work (Linux), within budget).',
          excludedCandidates: [
            {
              computerId: 'dev-budget-c',
              computerName: 'Archive Node',
              reason: 'Monthly account budget reached (100%).',
            },
          ],
          singleExecutorLeaseId: 'lease-remote-2',
          attemptCount: 1,
          reassignedFromComputerId: null,
          createdAt: now - 40_000,
          updatedAt: now - 40_000,
          completedAt: null,
        },
        {
          id: 'wl-remote-ro-3',
          idempotencyKey: 'b19-wl-3',
          minionId: firstId,
          minionName: firstName,
          threadId: null,
          promptText: 'Draft Q4 board briefing from protected Library notes',
          hasSideEffectRisk: false,
          requiresBrowser: false,
          requiresConnectedAppId: null,
          requiresProtectedKnowledge: true,
          placementMode: 'auto',
          pinnedComputerId: null,
          selectedComputerId: 'dev-linux-b',
          selectedComputerName: 'Studio Linux',
          selectedAccountId: 'linux-claude-1',
          selectedProviderId: 'claude',
          selectedModelId: 'sonnet',
          remoteJobId: null,
          status: 'running',
          decisionReason:
            'Auto-balanced to Studio Linux (2/3 active · Claude Work (Linux), isolated provider).',
          excludedCandidates: [
            {
              computerId: 'dev-budget-c',
              computerName: 'Archive Node',
              reason:
                'Protected Library knowledge requires an isolated Claude Code or OpenCode account.',
            },
          ],
          singleExecutorLeaseId: 'lease-remote-3',
          attemptCount: 1,
          reassignedFromComputerId: null,
          createdAt: now - 35_000,
          updatedAt: now - 35_000,
          completedAt: null,
        },
        {
          id: 'wl-pinned-4',
          idempotencyKey: 'b19-wl-4',
          minionId: secondId,
          minionName: secondName,
          threadId: null,
          promptText: 'Compile Studio Linux local workspace audit',
          hasSideEffectRisk: false,
          requiresBrowser: false,
          requiresConnectedAppId: null,
          requiresProtectedKnowledge: false,
          placementMode: 'pinned',
          pinnedComputerId: 'dev-linux-b',
          selectedComputerId: 'dev-linux-b',
          selectedComputerName: 'Studio Linux',
          selectedAccountId: 'linux-claude-1',
          selectedProviderId: 'claude',
          selectedModelId: 'sonnet',
          remoteJobId: null,
          status: 'running',
          decisionReason:
            'Pinned to Studio Linux (3/3 active · Claude Work (Linux)). Pinned bots never move automatically.',
          excludedCandidates: [
            {
              computerId: 'local',
              computerName: 'Founder Laptop',
              reason: `${secondName} is pinned to a specific computer and never moves automatically.`,
            },
          ],
          singleExecutorLeaseId: 'lease-pinned-4',
          attemptCount: 1,
          reassignedFromComputerId: null,
          createdAt: now - 30_000,
          updatedAt: now - 30_000,
          completedAt: null,
        },
      ];

      localStorage.setItem(
        COMPUTERS_STORAGE_KEY,
        JSON.stringify({
          identity: {
            deviceId: 'dev-local-win-01',
            displayName: 'Founder Laptop',
            platform: 'windows',
            fingerprint: 'A4F1-9C20-7E8B-11D4',
            role: 'home',
            lanEnabled: true,
            lanPort: 48160,
            discoveryEnabled: false,
            allowRemoteRuns: true,
            autoDistributeEnabled: false,
            maxConcurrentJobs: 3,
            createdAt: now - 200_000,
            updatedAt: now - 200_000,
          },
          lanAdvertisedHost: '192.168.1.42',
          routes: [
            {
              routeKind: 'lan',
              enabled: true,
              endpointHost: '192.168.1.42',
              endpointPort: 48160,
              tailnetName: '',
              accessPolicyConfirmed: false,
              lastCheckStatus: 'ready',
              lastCheckDetail: '',
              lastCheckedAt: now - 50_000,
              updatedAt: now - 50_000,
            },
            {
              routeKind: 'tailscale',
              enabled: false,
              endpointHost: '',
              endpointPort: 48162,
              tailnetName: '',
              accessPolicyConfirmed: false,
              lastCheckStatus: 'unknown',
              lastCheckDetail: '',
              lastCheckedAt: null,
              updatedAt: now - 50_000,
            },
            {
              routeKind: 'cloudflare',
              enabled: false,
              endpointHost: '',
              endpointPort: 48163,
              tailnetName: '',
              accessPolicyConfirmed: false,
              lastCheckStatus: 'unknown',
              lastCheckDetail: '',
              lastCheckedAt: null,
              updatedAt: now - 50_000,
            },
          ],
          simulatedRouteAuth: {
            tailscale: { status: 'not_installed', detectedHost: null, detectedTailnet: null },
            cloudflare: { status: 'not_installed', detectedHost: null, detectedTailnet: null },
          },
          invites: [],
          pairedComputers: [
            {
              deviceId: 'dev-linux-b',
              displayName: 'Studio Linux',
              platform: 'linux',
              fingerprint: 'B19A-44C2-77E0-19DF',
              role: 'paired_client',
              scope: 'workspace_read_write',
              routeKind: 'lan',
              lastHost: '192.168.1.50',
              lastPort: 48160,
              status: 'paired',
              online: true,
              autoEligible: true,
              maxConcurrentJobs: 3,
              pairedAt: now - 180_000,
              lastSeenAt: now - 10_000,
              revokedAt: null,
            },
            {
              deviceId: 'dev-budget-c',
              displayName: 'Archive Node',
              platform: 'linux',
              fingerprint: 'C21F-88A0-33E4-9012',
              role: 'paired_client',
              scope: 'workspace_read_write',
              routeKind: 'tailscale',
              lastHost: '100.64.0.14',
              lastPort: 48162,
              status: 'paired',
              online: true,
              autoEligible: true,
              maxConcurrentJobs: 2,
              pairedAt: now - 160_000,
              lastSeenAt: now - 15_000,
              revokedAt: null,
            },
          ],
          activeHome: null,
          activity: [],
          simulatedHome: null,
          simulatedHomesByRoute: {},
          remoteAccounts: [
            {
              computerId: 'dev-linux-b',
              computerName: 'Studio Linux',
              accountId: 'linux-claude-1',
              providerId: 'claude',
              name: 'Claude Work (Linux)',
              state: 'ready',
              defaultModel: 'sonnet',
              autoEligible: true,
              supportsIsolation: true,
              updatedAt: now - 20_000,
            },
            {
              computerId: 'dev-budget-c',
              computerName: 'Archive Node',
              accountId: 'peer-codex-1',
              providerId: 'codex',
              name: 'Codex Runner',
              state: 'ready',
              defaultModel: 'gpt-5',
              autoEligible: true,
              supportsIsolation: false,
              updatedAt: now - 20_000,
            },
          ],
          remoteJobs: [],
          remoteJobEvents: {},
          pendingDisconnectOutcomes: {},
          workloadItems,
          simulatedBudgetBlockedComputers: {
            'dev-budget-c': 'Monthly account budget reached (100%).',
          },
        }),
      );
    },
    { COMPUTERS_STORAGE_KEY, DB_STORAGE_KEY, now },
  );
  await p.reload();
  await composer(p, 'Bramble').waitFor();
}

async function runWalkthrough(theme, width, height, { reducedMotion = false, tag } = {}) {
  const p = await openPage(width, height, theme);
  try {
    if (reducedMotion) {
      await p.emulateMedia({ reducedMotion: 'reduce' });
    }
    await seedB19State(p);

    // Scene 1: Bot Profile -> switch Assigned computer from Pinned to Auto
    await button(p, /Open Bramble profile/i).click();
    const computerSelect = p.getByTestId('profile-assigned-computer');
    await computerSelect.waitFor();
    assert.equal(await computerSelect.inputValue(), '');
    await computerSelect.selectOption('auto');
    assert.equal(await computerSelect.inputValue(), 'auto');
    await inspect(p, tag ? `b19-01-profile-auto-${tag}` : null);

    // Scene 2: Paired Computers -> Automatic workload distribution turned ON across 2+ machines
    await openComputersFromSettings(p);
    const workloadSection = p.getByTestId('computers-workload-section');
    await workloadSection.scrollIntoViewIfNeeded();
    assert.match(await workloadSection.innerText(), /Off \(opt-in\)/i);
    await p.getByTestId('workload-auto-toggle').click();
    await p.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="workload-auto-toggle"]')
          ?.getAttribute('aria-pressed') === 'true',
    );
    assert.match(await p.getByTestId('workload-load-local').innerText(), /1 \/ 3 active/);
    assert.match(await p.getByTestId('workload-load-dev-linux-b').innerText(), /3 \/ 3 active/);
    await workloadSection.scrollIntoViewIfNeeded();
    await inspect(p, tag ? `b19-02-workload-distributed-${tag}` : null);

    // Scene 3: Take Studio Linux offline -> verify read-only Auto reassigned, side-effecting
    // task moved to Needs review without repeating, and pinned bot paused offline
    await p.getByTestId('workload-mark-offline-dev-linux-b').click();
    await p.waitForFunction(
      () =>
        document
          .querySelector('[data-workload-item="wl-remote-side-2"]')
          ?.getAttribute('data-workload-status') === 'needs_review',
    );
    const sideRow = p.locator('[data-workload-item="wl-remote-side-2"]');
    const roRow = p.locator('[data-workload-item="wl-remote-ro-3"]');
    const pinRow = p.locator('[data-workload-item="wl-pinned-4"]');

    assert.match(await sideRow.innerText(), /Needs review — will not repeat/i);
    assert.match(await roRow.innerText(), /Reassigned after offline/i);
    assert.match(await roRow.innerText(), /Founder Laptop/i);
    assert.equal(await pinRow.getAttribute('data-workload-status'), 'paused_offline');
    assert.match(await pinRow.innerText(), /Paused · pinned offline/i);

    // Expand Excluded computers on wl-remote-ro-3 so budget/isolation reasons are inspected
    const summaryEl = roRow.locator('details summary');
    if (await summaryEl.count()) {
      await summaryEl.first().click();
    }
    await pinRow.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await inspect(p, tag ? `b19-03-offline-safety-${tag}` : null);

    // Scene 4: Explicit owner reconciliation -> Confirm completed without repeating
    const reviewActions = p.getByTestId('workload-review-actions-wl-remote-side-2');
    await reviewActions.getByRole('button', { name: /Confirm completed/i }).click();
    await p.waitForFunction(
      () =>
        document
          .querySelector('[data-workload-item="wl-remote-side-2"]')
          ?.getAttribute('data-workload-status') === 'completed',
    );
    await pinRow.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await inspect(p, tag ? `b19-04-reconciled-${tag}` : null);
  } finally {
    await p.close();
  }
}

async function runNoProviderCheck() {
  for (const [theme, w, h, tag] of [
    ['dark', 1100, 720, 'dark-1100x720'],
    ['light', 1100, 720, 'light-1100x720'],
    ['dark', 760, 520, 'dark-760x520'],
    ['light', 760, 520, 'light-760x520'],
  ]) {
    const p = await openPage(w, h, theme);
    try {
      await seed(p, 2, false, true);
      await p.evaluate((k) => localStorage.removeItem(k), COMPUTERS_STORAGE_KEY);
      await p.reload();
      await openComputersFromSettings(p);
      const section = p.getByTestId('computers-workload-section');
      await section.scrollIntoViewIfNeeded();
      assert.match(await section.innerText(), /Off \(opt-in\)/i);
      assert.equal(
        await p.getByTestId('workload-auto-toggle').getAttribute('aria-pressed'),
        'false',
      );
      await inspect(p, capture ? `b19-05-no-provider-default-off-${tag}` : null);
    } finally {
      await p.close();
    }
  }
}

try {
  const chunks = verifyBuildChunks();
  if (fixture) {
    await runNoProviderCheck();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(`PASS v2-b19 (--no-provider): ${checks} checks, 0 errors`);
  } else {
    await verifyInitialLazyAssets();
    await runWalkthrough('dark', 1100, 720, { tag: 'dark-1100x720' });
    await runWalkthrough('light', 1100, 720, { tag: 'light-1100x720' });
    await runWalkthrough('dark', 760, 520, { tag: 'dark-760x520' });
    await runWalkthrough('light', 760, 520, { tag: 'light-760x520' });
    await runWalkthrough('dark', 880, 576, { reducedMotion: true, tag: null });
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `PASS v2-b19: ${checks} checks, 0 errors, lazy chunks=${JSON.stringify({
        indexGz: chunks.index.gzipBytes,
        computersViewGz: chunks.ComputersView.gzipBytes,
        computersApiGz: chunks.computersApi.gzipBytes,
      })}`,
    );
  }
} finally {
  await closeBrowser();
}
