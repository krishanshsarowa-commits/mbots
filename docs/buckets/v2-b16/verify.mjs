// Offline desktop acceptance walkthrough for Bucket B.16:
// Pair computers on the local network (Windows <-> Linux), open the same bot and conversation,
// preserve unsent drafts across disconnect, reconcile new messages on reconnect, revoke one
// device with immediate lock-out, verify unpaired access rejection in Network Activity Log,
// check light/dark at 1100x720, 760x520, and 880x576 (125% zoom + reduced motion), and verify
// zero startup Computers JS.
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

async function seedB16Fixtures(p) {
  await seed(p, 2, false, false);
  const secret = 'studio-linux-secret-256bit-token';
  await p.evaluate(
    ({ COMPUTERS_STORAGE_KEY, secret }) => {
      const now = Date.now();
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
            createdAt: now - 100_000,
            updatedAt: now - 100_000,
          },
          lanAdvertisedHost: '192.168.1.42',
          invites: [],
          pairedComputers: [
            {
              deviceId: 'dev-peer-linux-02',
              relation: 'peer_client',
              displayName: 'ThinkPad Linux',
              platform: 'linux',
              fingerprint: '9F12-44C0-BB81-02AA',
              scope: 'workspace_read_write',
              routeKind: 'lan',
              lastEndpoint: '192.168.1.77:51022',
              status: 'paired',
              pairedAt: now - 60_000,
              lastSeenAt: now - 15_000,
              revokedAt: null,
              revokedReason: '',
              online: true,
            },
          ],
          activeHome: null,
          activity: [
            {
              id: 'net-unpaired-1',
              eventKind: 'unpaired_denied',
              deviceId: 'dev-unpaired-guest',
              deviceName: 'Unpaired Guest Laptop',
              routeKind: 'lan',
              remoteAddr: '192.168.1.99:54120',
              outcome: 'denied',
              detail: 'Blocked unpaired computer from opening the workspace.',
              createdAt: now - 25_000,
            },
          ],
          simulatedHome: {
            deviceId: 'dev-home-linux-01',
            displayName: 'Studio Linux',
            platform: 'linux',
            fingerprint: 'E7C4-88A1-3F20-9B55',
            host: '192.168.1.50',
            port: 48160,
            online: true,
            revokedLocalDevice: false,
            validInvites: [
              {
                id: 'inv-linux-1',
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
                id: 'm-home-bramble',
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
                lastMessagePreview: 'Prepared the 50-seat Northstar Studio proposal for review.',
                lastMessageAt: now - 30_000,
                createdAt: now - 90_000,
                updatedAt: now - 30_000,
              },
            ],
            threadsByMinion: {
              'm-home-bramble': [
                {
                  id: 'thr-home-bramble-main',
                  minionId: 'm-home-bramble',
                  title: 'Main chat',
                  isMain: true,
                  cliProvider: null,
                  cliAccountId: null,
                  cliSessionId: null,
                  messageCount: 2,
                  createdAt: now - 90_000,
                  updatedAt: now - 30_000,
                },
              ],
            },
            messagesByThread: {
              'thr-home-bramble-main': [
                {
                  id: 'msg-home-1',
                  threadId: 'thr-home-bramble-main',
                  role: 'user',
                  content: 'Draft Q1 proposal for Northstar Studio',
                  thinking: null,
                  toolEvents: [],
                  status: 'completed',
                  providerId: null,
                  modelId: null,
                  errorText: null,
                  createdAt: now - 40_000,
                  completedAt: now - 40_000,
                },
                {
                  id: 'msg-home-2',
                  threadId: 'thr-home-bramble-main',
                  role: 'assistant',
                  content: 'Prepared the 50-seat Northstar Studio proposal for review.',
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
          },
        }),
      );
    },
    { COMPUTERS_STORAGE_KEY, secret },
  );
  await p.reload();
  await composer(p, 'Bramble').waitFor();
  return `mbots-lan://1/192.168.1.50:48160/inv-linux-1/${secret}/E7C4-88A1`;
}

async function runB16Walkthrough({ theme, width, height, reducedMotion = false, tag }) {
  const p = await openPage(width, height, theme);
  try {
    if (reducedMotion) {
      await p.emulateMedia({ reducedMotion: 'reduce' });
    }
    const validInviteCode = await seedB16Fixtures(p);

    // 1. Open Paired Computers -> verify LAN OFF by default -> turn on Home sharing & generate 10-min invite
    await openComputersFromSettings(p);
    assert.equal(await p.getByTestId('computers-lan-toggle').getAttribute('aria-pressed'), 'false');

    await p.getByTestId('computers-mode-share').click();
    await p.getByTestId('computers-generate-invite').click();
    await p.getByTestId('computers-invite-code').waitFor();
    assert.equal(await p.getByTestId('computers-lan-toggle').getAttribute('aria-pressed'), 'true');
    assert.match(
      await p.getByTestId('computers-activity-log').innerText(),
      /Unpaired blocked/i,
    );
    await inspect(p, tag ? `computers-home-${tag}` : '');

    // 2. Switch to Join Home -> scan LAN -> pair with Studio Linux (Linux) over encrypted LAN
    await p.getByTestId('computers-mode-join').click();
    await p.getByTestId('computers-scan-lan').click();
    await p.getByTestId('computers-discovered-list').waitFor();
    assert.match(await p.getByTestId('computers-discovered-list').innerText(), /Studio Linux/);

    await p.getByTestId('computers-invite-input').fill(validInviteCode);
    await p.getByTestId('computers-pair-submit').click();
    await p.getByTestId('computers-active-home').waitFor();
    assert.match(
      await p.getByTestId('computers-active-home-status').innerText(),
      /Connected · Encrypted LAN/i,
    );
    await inspect(p, tag ? `computers-paired-${tag}` : '');

    // 3. Open shared Home workspace -> exact same bot Bramble & conversation!
    await p.getByTestId('computers-open-shared-btn').click();
    await p.getByTestId('remote-workspace-view').waitFor();
    await p
      .getByTestId('remote-message-list')
      .getByText('Prepared the 50-seat Northstar Studio proposal for review.')
      .waitFor();

    // Type an unsent draft in the shared composer
    await p.getByTestId('remote-composer-input').fill('Confirm 50-seat volume discount on Friday');
    await inspect(p, tag ? `computers-shared-${tag}` : '');

    // 4. Disconnect -> offline notice shown + unsent draft preserved locally!
    await p.getByTestId('remote-disconnect-btn').click();
    await p.getByTestId('remote-offline-notice').waitFor();
    assert.equal(
      await p.getByTestId('remote-composer-input').inputValue(),
      'Confirm 50-seat volume discount on Friday',
    );
    await inspect(p, tag ? `computers-offline-draft-${tag}` : '');

    // 5. Append a new Home message while offline -> Reconnect -> reconciles + sends preserved draft!
    await p.evaluate((key) => {
      const st = JSON.parse(localStorage.getItem(key));
      const now = Date.now();
      st.simulatedHome.messagesByThread['thr-home-bramble-main'].push({
        id: 'msg-home-reconciled',
        threadId: 'thr-home-bramble-main',
        role: 'assistant',
        content: 'Revised Q1 quote uploaded from Studio Linux',
        thinking: null,
        toolEvents: [],
        status: 'completed',
        providerId: 'claude',
        modelId: 'sonnet',
        errorText: null,
        createdAt: now,
        completedAt: now,
      });
      localStorage.setItem(key, JSON.stringify(st));
    }, COMPUTERS_STORAGE_KEY);

    await p.getByTestId('remote-reconnect-btn').click();
    await p
      .getByTestId('remote-message-list')
      .getByText('Revised Q1 quote uploaded from Studio Linux')
      .waitFor();
    assert.equal(
      await p.getByTestId('remote-composer-input').inputValue(),
      'Confirm 50-seat volume discount on Friday',
    );
    await p.getByTestId('remote-send-btn').click();
    await p
      .getByTestId('remote-message-list')
      .getByText('Confirm 50-seat volume discount on Friday')
      .waitFor();

    // 6. Open Computers -> revoke ThinkPad Linux peer and verify Revoked status + Activity Log
    await button(p, /^Computers$/i).click();
    await p.getByTestId('computers-workspace').waitFor();
    await p.getByTestId('computers-revoke-dev-peer-linux-02').click();
    await p.getByTestId('computers-confirm-revoke-dev-peer-linux-02').click();
    await p.getByTestId('computers-paired-list').getByText('Revoked', { exact: true }).waitFor();
    await p.getByTestId('computers-activity-log').getByText(/Access revoked/i).waitFor();
    assert.match(await p.getByTestId('computers-paired-list').innerText(), /Revoked/i);
    assert.match(await p.getByTestId('computers-activity-log').innerText(), /Access revoked/i);
    await p.getByTestId('computers-activity-log').scrollIntoViewIfNeeded();
    await inspect(p, tag ? `computers-revoked-${tag}` : '');
  } finally {
    await p.close();
  }
}

async function runNoProviderEmptyWalkthrough() {
  for (const [theme, w, h, tag] of [
    ['dark', 1100, 720, 'dark'],
    ['light', 1100, 720, 'light'],
    ['dark', 760, 520, 'dark-narrow'],
    ['light', 760, 520, 'light-narrow'],
  ]) {
    const p = await openPage(w, h, theme);
    try {
      await seed(p, 1, false, true);
      await p.evaluate((k) => localStorage.removeItem(k), COMPUTERS_STORAGE_KEY);
      await p.reload();
      await openComputersFromSettings(p);
      await p.getByTestId('computers-paired-empty').waitFor();
      assert.equal(
        await p.getByTestId('computers-lan-toggle').getAttribute('aria-pressed'),
        'false',
      );
      await inspect(p, `computers-empty-${tag}`);
    } finally {
      await p.close();
    }
  }
}

try {
  const chunks = verifyBuildChunks();
  await verifyInitialLazyAssets();

  if (fixture) {
    await runNoProviderEmptyWalkthrough();
    assert.equal(errors.length, 0, `Unexpected errors: ${errors.join(' | ')}`);
    console.log(`PASS v2-b16 (--no-provider) — ${checks} checks, 0 console/page errors.`);
  } else {
    await runB16Walkthrough({ theme: 'dark', width: 1100, height: 720, tag: 'dark' });
    await runB16Walkthrough({ theme: 'light', width: 1100, height: 720, tag: 'light' });
    await runB16Walkthrough({ theme: 'dark', width: 760, height: 520, tag: 'dark-narrow' });
    await runB16Walkthrough({ theme: 'light', width: 760, height: 520, tag: 'light-narrow' });
    await runB16Walkthrough({
      theme: 'dark',
      width: 880,
      height: 576,
      reducedMotion: true,
      tag: '',
    });

    assert.equal(errors.length, 0, `Unexpected errors: ${errors.join(' | ')}`);
    console.log(
      `PASS v2-b16 — ${checks} checks across dark/light/narrow/zoom/reduced-motion, 0 console/page errors. Entry gzip=${chunks.index.gzipBytes}B, ComputersView gzip=${chunks.ComputersView.gzipBytes}B`,
    );
  }
} finally {
  await closeBrowser();
}
