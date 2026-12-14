// Offline desktop QA only. The walkthroughs seed fresh, isolated browser contexts.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(root, '../..');
const fixture = process.argv.includes('--no-provider');
const failedSend = process.argv.includes('--failed-send');
assert.ok(!(fixture && failedSend), 'Select only one adapter scenario');
const temporaryBuild = fixture || failedSend;
const dist = temporaryBuild ? mkdtempSync(path.join(tmpdir(),'mbots-offline-'))
  : path.resolve(process.env.MBOTS_REVIEW_DIST || path.join(project, 'dist'));
const capture = process.argv.includes('--capture');
const errors = [];
const dbKey = 'mbots:browser-db:v2';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const textBox = (scope, name) => scope.getByRole('textbox', { name, exact: true });
const paint = p => p.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const origin = 'https://mbots.test';
const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(file => file && existsSync(file));
if (temporaryBuild) {
  // Only the disposable browser build simulates missing providers or a failed delivery.
  const { build } = await import('vite');
  await build({
    root: project, logLevel: 'warn', build: { outDir: dist, emptyOutDir: false },
    plugins: [{
      name: 'test-offline', enforce: 'pre',
      transform(source, id) {
        const file = id.replaceAll('\\','/');
        if (failedSend && file.endsWith('/src/lib/browserReplies.ts')) {
          // Use the same fictional customer and draft on retry. The stock
          // browser adapter normally returns a generic sample email.
          const sample = 'const summaryFields = isMoney';
          assert.ok(source.includes(sample), 'Check the sample email fields');
          return source.replace(sample, `const summaryFields = threadId === 'northstar'
            ? db.actionApprovals.find(a => a.id === 'quote').summaryFields
            : isMoney`);
        }
        if (failedSend && file.endsWith('/src/lib/browserApps.ts')) {
          // Fail only the seeded Northstar request. Replay its old pending event
          // after the error to exercise the actual app's stale event handling.
          const write = /writeBrowserDb\(\{\s*\.\.\.db,\s*actionApprovals: db\.actionApprovals\.map/;
          const event = "emitBrowserApprovalEvent({ kind: 'updated', approval: updated });";
          assert.ok(write.test(source) && source.includes(event), 'Check the test connector');
          return source.replace(write, `const failed = approved && existing.id === 'quote';
              if (failed) {
                updated.status = 'error';
                updated.resultSummary = 'Offline test connector could not deliver this email.';
              }
              $&`)
            .replace(event, event + `
              if (failed) setTimeout(() => {
                emitBrowserApprovalEvent({ kind: 'requested', approval: existing });
                window.__lateApprovalDelivered = true;
              }, 75);`);
        }
        if (!fixture || !file.endsWith('/src/lib/api.ts')) return;
        const probe = 'return browserMockProviders ?? defaultBrowserProviders();';
        assert.ok(source.includes(probe), 'Check the provider fixture against the current adapter');
        return source.replace(probe, "return defaultBrowserProviders().map(p=>({...p,ready:false,installed:false,signedIn:false,binaryPath:null,version:null,statusNote:'Not installed'}));");
      }
    }]
  });
}
assert.ok(existsSync(path.join(dist, 'index.html')), 'Build the desktop frontend first');
const browser = await chromium.launch({ executablePath });

async function closeBrowser() {
  await browser.close();
  if (temporaryBuild) rmSync(dist, { recursive:true, force:true });
}

async function offlinePage(width, height, colorScheme, assets = dist) {
  const p = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor: 1, colorScheme,
    reducedMotion: 'reduce', serviceWorkers: 'block', offline: true
  });
  p.setDefaultTimeout(5500);
  p.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  p.on('pageerror', err => errors.push(err.message));
  p.on('popup', child => { errors.push('Unexpected popup'); void child.close(); });
  await p.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(assets, url.pathname === '/' ? 'index.html' : '.' + url.pathname);
    if (url.origin === origin && file.startsWith(assets + path.sep) && existsSync(file)) {
      return route.fulfill({ path: file });
    }
    errors.push('Unexpected asset ' + url.href);
    return route.abort();
  });
  await p.goto(origin);
  return p;
}

async function openPage(width, height, colorScheme = 'light') {
  const p = await offlinePage(width, height, colorScheme);
  // Let this account migration finish before injecting the disposable team.
  await p.waitForFunction(key => JSON.parse(localStorage.getItem(key) || '{}').providerAccounts?.length >= 4, dbKey);
  await p.evaluate(theme => localStorage.setItem('mbots:setting:theme', theme), colorScheme);
  return p;
}

// Seed the existing web adapter in its own disposable browser context.
async function seed(p, count = 3, pending = false, withMail = pending) {
  await p.evaluate(({ count, pending, withMail, dbKey }) => {
    const db = JSON.parse(localStorage.getItem(dbKey));
    const now = Date.now();
    const characters = [
      ['Bramble', 'bramble', 'sales', 'sky'],
      ['Cobalt', 'cobalt', 'ceo', 'amber'],
      ['Mochi', 'mochi', 'cfo', 'berry']
    ];
    for (let i = 0; i < count; i++) {
      const [name, characterId, roleId, paletteId] = characters[i % characters.length];
      const id = 'bot-' + i;
      const createdAt = now - i * 1000;
      db.minions.push({
        id, name: i < 3 ? name : 'Teammate ' + (i + 1), characterId, roleId, paletteId,
        folder: id, pinnedAt: i < 3 ? i + 1 : null, managerId: i === 0 || i === 2 ? 'bot-1' : null,
        permissionLevel: 'full', lastMessagePreview: null, lastMessageAt: null, createdAt, updatedAt: createdAt
      });
      db.threadsByMinionId[id] = [{
        id: 'main-' + i, minionId: id, title: 'Main chat', isMain: true,
        cliProvider: null, cliSessionId: null, messageCount: 0, createdAt, updatedAt: createdAt
      }];
      db.messagesByThreadId['main-' + i] = [];
    }
    db.channels = [{
      id: 'hq', name: 'Team HQ', memberIds: ['bot-0','bot-1','bot-2'],
      description: 'Team updates', lastMessagePreview: null, lastMessageAt: null,
      createdAt: now, updatedAt: now
    }];
    db.messagesByChannelId.hq = [];
    if (withMail) {
      // A real permission relationship in the isolated adapter, even on the
      // original B.02 approval walkthrough. No account or live endpoint.
      db.connectedApps.push({
        id: 'test-mail', kind: 'composio', slug: 'gmail', name: 'Gmail', iconKey: 'mail',
        category: 'email', status: 'connected', configJson: '{}',
        tools: [
          { name: 'gmail_list_messages', title: 'List Messages', description: 'Read the inbox', riskLevel: 'read' },
          { name: 'gmail_send_email', title: 'Send Email', description: 'Send a message', riskLevel: 'send' }
        ],
        lastTestedAt: now, lastError: null, createdAt: now, updatedAt: now
      });
      db.minionAppPermissions.push({
        minionId: 'bot-0', appId: 'test-mail', accessMode: 'ask_to_act', updatedAt: now
      });
    }
    if (pending) {
      const title = 'Northstar Studio follow-up';
      db.threadsByMinionId['bot-0'].push({
        ...db.threadsByMinionId['bot-0'][0], id: 'northstar', title, isMain: false, messageCount: 2
      });
      db.messagesByThreadId.northstar = [
        ['user','Draft a follow-up for Northstar Studio with our latest price sheet.'],
        ['assistant','I have the Studio Pro price and the terms. Please review the draft before I send it.']
      ].map(([role,content], i) => ({
        id: 'msg-' + i, role, content, threadId: 'northstar', thinking: null, toolEvents: [],
        status: 'completed', providerId: null, modelId: null, errorText: null,
        createdAt: now - 2000 + 1000 * i, completedAt: now - 2000 + 1000 * i
      }));
      const args = {
        To: 'elena@northstar.example',
        Subject: 'Studio Pro pricing for Northstar',
        Message: 'Hi Elena,\n\nStudio Pro covers up to 15 people for $14,800 a year, including onboarding and support. I’ve attached the price sheet we discussed.\n\nWould Thursday at 10 am work for a short call?\n\nBest,\nBramble'
      };
      const request = {
        id: 'quote', threadId: 'northstar', channelId: null, messageId: 'msg-1', minionId: 'bot-0',
        minionName: 'Bramble', minionRoleName: 'Sales Executive', minionCharacterId: 'bramble',
        minionPaletteId: 'sky', appId: 'test-mail', appName: 'Gmail', appIconKey: 'gmail',
        toolName: 'send_email', actionTitle: 'Send email', riskLevel: 'send',
        argumentsJson: JSON.stringify(args), summaryFields: Object.entries(args).map(([label,value]) => ({label,value})),
        status: 'pending', decisionNote: null, resultSummary: null, createdAt: now, decidedAt: null, completedAt: null
      };
      db.actionApprovals = [request, {
        ...request, id: 'team-note', threadId: null, messageId: null, channelId: 'hq',
        actionTitle: 'Send team update', argumentsJson: '{}',
        summaryFields: [{ label: 'Message', value: 'Review the supplier estimates.' }], createdAt: now - 2000
      }];
    }
    localStorage.setItem(dbKey, JSON.stringify(db));
  }, { count, pending, withMail, dbKey });
  await p.reload();
  await textBox(p, 'Message Bramble').waitFor();
  await paint(p);
}

export { button, capture, closeBrowser, dbKey, errors, failedSend, fixture, offlinePage, openPage, paint, seed, textBox };
