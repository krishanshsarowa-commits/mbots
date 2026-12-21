// Offline desktop acceptance walkthrough for Bucket B.18:
// Optional Tailscale and Cloudflare Tunnel + Access connections alongside independent LAN.
// Verifies default-off remote routes, Cloudflare Access confirmation guard, missing/expired
// login recovery guidance for Tailscale and Cloudflare, separate pairing/reconnect/revocation
// per route, route-filtered Network Activity Log, LAN independence, light/dark across
// 1100x720, 760x520, and 880x576 (125% zoom + reduced motion), zero jargon, and zero
// startup Computers/Routes JS.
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
        problems.push('Technical jargon leaked into Paired Computers UI');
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

function makeHomeFixture(now, deviceId, displayName, platform, fingerprint, host, port, inviteId, secret) {
  return {
    deviceId,
    displayName,
    platform,
    fingerprint,
    host,
    port,
    online: true,
    revokedLocalDevice: false,
    validInvites: [
      {
        id: inviteId,
        secret,
        scope: 'workspace_read_write',
        expiresAt: now + 10 * 60_000,
        consumed: false,
        revoked: false,
      },
    ],
    roles: [
      {
        id: 'sales',
        name: 'Sales Executive',
        purpose: 'Follow up with customers',
        instructions: 'Keep replies concise.',
        tone: 'sky',
        builtin: true,
        isModified: false,
        sort: 0,
        createdAt: now - 100_000,
        updatedAt: now - 100_000,
      },
    ],
    minions: [
      {
        id: `m-${deviceId}`,
        name: 'Bramble',
        roleId: 'sales',
        characterId: 'bramble',
        paletteId: 'sky',
        folder: 'bramble',
        permissionLevel: 'ask',
        modelSelectionMode: 'auto',
        providerId: null,
        providerAccountId: null,
        modelId: null,
        reasoningEffort: null,
        backupProviderId: null,
        backupProviderAccountId: null,
        backupModelId: null,
        pinnedAt: now - 80_000,
        managerId: null,
        lastMessagePreview: `Synced safely from ${displayName}.`,
        lastMessageAt: now - 30_000,
        createdAt: now - 90_000,
        updatedAt: now - 30_000,
      },
    ],
    threadsByMinion: {
      [`m-${deviceId}`]: [
        {
          id: `thr-${deviceId}`,
          minionId: `m-${deviceId}`,
          title: 'Main chat',
          isMain: true,
          cliProvider: null,
          cliAccountId: null,
          cliSessionId: null,
          messageCount: 1,
          createdAt: now - 90_000,
          updatedAt: now - 30_000,
        },
      ],
    },
    messagesByThread: {
      [`thr-${deviceId}`]: [
        {
          id: `msg-${deviceId}-1`,
          threadId: `thr-${deviceId}`,
          role: 'assistant',
          content: `Workspace ready over ${displayName}.`,
          thinking: null,
          toolEvents: [],
          status: 'completed',
          providerId: 'claude',
          modelId: 'sonnet',
          errorText: null,
          createdAt: now - 30_000,
          completedAt: now - 30_000,
        },
      ],
    },
    channels: [],
    channelMessagesByChannel: {},
  };
}

async function seedB18Fixtures(p, routeAuth) {
  await seed(p, 2, false, false);
  const now = Date.now();
  const lanHome = makeHomeFixture(
    now,
    'dev-lan-home',
    'Office LAN Home',
    'linux',
    'E7C4-88A1-3F20-9B55',
    '192.168.1.50',
    48160,
    'inv-lan-1',
    'lan-secret-256bit-token',
  );
  const tsHome = makeHomeFixture(
    now,
    'dev-ts-home',
    'Studio Tailscale Home',
    'linux',
    'B19A-44C2-77E0-19DF',
    '100.64.0.10',
    48162,
    'inv-ts-1',
    'ts-secret-256bit-token',
  );
  const cfHome = makeHomeFixture(
    now,
    'dev-cf-home',
    'Studio Cloudflare Home',
    'windows',
    'C44F-21B9-88D3-601A',
    'mbots.studio.example.com',
    48163,
    'inv-cf-1',
    'cf-secret-256bit-token',
  );

  await p.evaluate(
    ({ COMPUTERS_STORAGE_KEY, now, routeAuth, lanHome, tsHome, cfHome }) => {
      localStorage.setItem(
        COMPUTERS_STORAGE_KEY,
        JSON.stringify({
          identity: {
            deviceId: 'dev-local-win-01',
            displayName: 'Founder Laptop',
            platform: 'windows',
            fingerprint: 'A4F1-9C20-7E8B-11D4',
            role: 'standalone',
            lanEnabled: false,
            lanPort: 48160,
            discoveryEnabled: false,
            allowRemoteRuns: false,
            createdAt: now - 100_000,
            updatedAt: now - 100_000,
          },
          lanAdvertisedHost: '192.168.1.42',
          routes: [
            {
              routeKind: 'lan',
              enabled: false,
              endpointHost: '',
              endpointPort: 48160,
              tailnetName: '',
              accessPolicyConfirmed: false,
              lastCheckStatus: 'ready',
              lastCheckDetail: '',
              lastCheckedAt: null,
              updatedAt: now - 100_000,
            },
            {
              routeKind: 'tailscale',
              enabled: false,
              endpointHost: 'studio-home.founder.ts.net',
              endpointPort: 48162,
              tailnetName: 'founder.ts.net',
              accessPolicyConfirmed: false,
              lastCheckStatus: 'unknown',
              lastCheckDetail: '',
              lastCheckedAt: null,
              updatedAt: now - 100_000,
            },
            {
              routeKind: 'cloudflare',
              enabled: false,
              endpointHost: 'mbots.studio.example.com',
              endpointPort: 48163,
              tailnetName: '',
              accessPolicyConfirmed: false,
              lastCheckStatus: 'unknown',
              lastCheckDetail: '',
              lastCheckedAt: null,
              updatedAt: now - 100_000,
            },
          ],
          simulatedRouteAuth: routeAuth,
          invites: [],
          pairedComputers: [],
          activeHome: null,
          activity: [],
          simulatedHome: lanHome,
          simulatedHomesByRoute: {
            lan: lanHome,
            tailscale: tsHome,
            cloudflare: cfHome,
          },
          remoteAccounts: [],
          remoteJobs: [],
          remoteJobEvents: {},
          pendingDisconnectOutcomes: {},
        }),
      );
    },
    { COMPUTERS_STORAGE_KEY, now, routeAuth, lanHome, tsHome, cfHome },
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
    await seedB18Fixtures(p, {
      tailscale: {
        status: 'login_expired',
        detectedHost: 'studio-home.founder.ts.net',
        detectedTailnet: 'founder.ts.net',
      },
      cloudflare: {
        status: 'login_expired',
        detectedHost: 'mbots.studio.example.com',
        detectedTailnet: null,
      },
    });
    await openComputersFromSettings(p);

    // Scene 1: Default-off remote routes + independent LAN overview
    assert.match(await p.getByTestId('route-tab-tailscale').innerText(), /Off/i);
    assert.match(await p.getByTestId('route-tab-cloudflare').innerText(), /Off/i);
    await inspect(p, tag ? `b18-01-routes-overview-${tag}` : null);

    // Scene 2: Tailscale expired login -> clear next step (`tailscale login`) + LAN independence note
    await p.getByTestId('route-tab-tailscale').click();
    await p.getByTestId('route-check-tailscale').click();
    await p.getByTestId('route-status-tailscale').waitFor();
    const tsText = await p.getByTestId('route-status-tailscale').innerText();
    assert.match(tsText, /tailscale login/i);
    assert.match(tsText, /LAN/i);
    await inspect(p, tag ? `b18-02-tailscale-expired-${tag}` : null);

    // Scene 3: Cloudflare Access policy confirmation + expired login -> `cloudflared access login`
    await p.getByTestId('route-tab-cloudflare').click();
    await p.getByTestId('route-cf-access-confirm').click();
    await p.getByTestId('route-toggle-cloudflare').click();
    await p.waitForFunction(() =>
      document.querySelector('[data-testid="route-badge-cloudflare"]')?.textContent?.includes('On'),
    );
    await p.getByTestId('route-check-cloudflare').click();
    await p.getByTestId('route-status-cloudflare').waitFor();
    const cfText = await p.getByTestId('route-status-cloudflare').innerText();
    assert.match(cfText, /cloudflared access login https:\/\/mbots\.studio\.example\.com/i);
    await inspect(p, tag ? `b18-03-cloudflare-expired-${tag}` : null);

    // Now pair LAN while BOTH Tailscale & Cloudflare logins are expired (proving LAN independence!)
    await p
      .getByTestId('computers-invite-input')
      .fill('mbots-lan://1/192.168.1.50:48160/inv-lan-1/lan-secret-256bit-token/E7C4-88A1');
    await p.getByTestId('computers-pair-submit').click();
    await p.getByTestId('computers-active-home').waitFor();
    assert.match(
      await p.getByTestId('computers-active-home').innerText(),
      /Office LAN Home/i,
    );

    // Simulate user renewing Tailscale & Cloudflare logins -> pair separately over each route + reconnect!
    await p.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key) || '{}');
      raw.simulatedRouteAuth = {
        tailscale: {
          status: 'ready',
          detectedHost: 'studio-home.founder.ts.net',
          detectedTailnet: 'founder.ts.net',
        },
        cloudflare: {
          status: 'ready',
          detectedHost: 'mbots.studio.example.com',
          detectedTailnet: null,
        },
      };
      localStorage.setItem(key, JSON.stringify(raw));
    }, COMPUTERS_STORAGE_KEY);

    // Pair + disconnect + reconnect over Tailscale (`mbots-ts://1/...`)
    await p
      .getByTestId('computers-invite-input')
      .fill('mbots-ts://1/100.64.0.10:48162/inv-ts-1/ts-secret-256bit-token/B19A-44C2');
    await p.getByTestId('computers-pair-submit').click();
    await p.waitForFunction(() =>
      document
        .querySelector('[data-testid="computers-active-home"]')
        ?.textContent?.includes('Studio Tailscale Home'),
    );
    await p.getByRole('button', { name: /^Disconnect$/i }).click();
    await p.getByRole('button', { name: /^Reconnect$/i }).click();
    await p.waitForFunction(() =>
      document
        .querySelector('[data-testid="computers-active-home-status"]')
        ?.textContent?.includes('Connected'),
    );

    // Pair + disconnect + reconnect over Cloudflare (`mbots-cf://1/...`)
    await p
      .getByTestId('computers-invite-input')
      .fill('mbots-cf://1/mbots.studio.example.com/inv-cf-1/cf-secret-256bit-token/C44F-21B9');
    await p.getByTestId('computers-pair-submit').click();
    await p.waitForFunction(() =>
      document
        .querySelector('[data-testid="computers-active-home"]')
        ?.textContent?.includes('Studio Cloudflare Home'),
    );
    await p.getByRole('button', { name: /^Disconnect$/i }).click();
    await p.getByRole('button', { name: /^Reconnect$/i }).click();
    await p.waitForFunction(() =>
      document
        .querySelector('[data-testid="computers-active-home-status"]')
        ?.textContent?.includes('Connected'),
    );

    // Scene 4: All 3 routes (LAN, TAILSCALE, CLOUDFLARE) paired independently
    const pairedSection = p.getByTestId('computers-paired-list');
    await pairedSection.scrollIntoViewIfNeeded();
    const pairedText = await pairedSection.innerText();
    assert.match(pairedText, /Office LAN Home/);
    assert.match(pairedText, /Studio Tailscale Home/);
    assert.match(pairedText, /Studio Cloudflare Home/);
    await inspect(p, tag ? `b18-04-multi-route-paired-${tag}` : null);

    // Scene 5: Revoke Tailscale and Cloudflare peers -> LAN reconnects cleanly; route activity log filters!
    await p.getByTestId('computers-revoke-dev-ts-home').click();
    await p.getByTestId('computers-confirm-revoke-dev-ts-home').click();
    await p.getByTestId('computers-revoke-dev-cf-home').click();
    await p.getByTestId('computers-confirm-revoke-dev-cf-home').click();
    await p.getByTestId('computers-connect-dev-lan-home').click();
    await p.waitForFunction(() =>
      document
        .querySelector('[data-testid="computers-active-home"]')
        ?.textContent?.includes('Office LAN Home'),
    );

    const activitySection = p.getByTestId('computers-activity-log');
    await activitySection.scrollIntoViewIfNeeded();
    await p.getByTestId('activity-route-filter-tailscale').click();
    const tsLog = await activitySection.innerText();
    assert.match(tsLog, /Studio Tailscale Home/);
    assert.doesNotMatch(tsLog, /Studio Cloudflare Home/);
    await p.getByTestId('activity-route-filter-all').click();
    await inspect(p, tag ? `b18-05-revoked-lan-independent-${tag}` : null);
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
      assert.match(await p.getByTestId('route-tab-tailscale').innerText(), /Off/i);
      assert.match(await p.getByTestId('route-tab-cloudflare').innerText(), /Off/i);
      await p.getByTestId('route-tab-tailscale').click();
      await p.getByTestId('route-check-tailscale').click();
      await p.getByTestId('route-status-tailscale').waitFor();
      await inspect(p, capture ? `b18-06-no-provider-default-off-${tag}` : null);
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
    console.log(
      `PASS v2-b18 (--no-provider): ${checks} checks, 0 errors`,
    );
  } else {
    await verifyInitialLazyAssets();
    await runWalkthrough('dark', 1100, 720, { tag: 'dark-1100x720' });
    await runWalkthrough('light', 1100, 720, { tag: 'light-1100x720' });
    await runWalkthrough('dark', 760, 520, { tag: 'dark-760x520' });
    await runWalkthrough('light', 760, 520, { tag: 'light-760x520' });
    await runWalkthrough('dark', 880, 576, { reducedMotion: true, tag: null });
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `PASS v2-b18: ${checks} checks, 0 errors, lazy chunks=${JSON.stringify({
        indexGz: chunks.index.gzipBytes,
        computersViewGz: chunks.ComputersView.gzipBytes,
        computersApiGz: chunks.computersApi.gzipBytes,
      })}`,
    );
  }
} finally {
  await closeBrowser();
}
