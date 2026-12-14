// Run after npm run build. No server, real accounts, or production database.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(root, '../../..');
const fixture = process.argv.includes('--no-provider');
const dist = fixture ? mkdtempSync(path.join(tmpdir(),'mbots-offline-'))
  : path.resolve(process.env.MBOTS_REVIEW_DIST || path.join(project, 'dist'));
const capture = process.argv.includes('--capture');
const shots = path.join(root, 'captures');
const errors = [];
const dbKey = 'mbots:browser-db:v2';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const textBox = (scope, name) => scope.getByRole('textbox', { name, exact: true });
const paint = p => p.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
const origin = 'https://mbots.test';
const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(file => file && existsSync(file));
if (fixture) {
  // Make the browser adapter report all providers absent, only in a disposable test build.
  const { build } = await import('vite');
  await build({
    root: project, logLevel: 'warn', build: { outDir: dist, emptyOutDir: false },
    plugins: [{
      name: 'test-offline', enforce: 'pre',
      transform(source, id) {
        if (!id.replaceAll('\\','/').endsWith('/src/lib/api.ts')) return;
        const probe = 'return browserMockProviders ?? defaultBrowserProviders();';
        assert.ok(source.includes(probe), 'Check the provider fixture against the current adapter');
        return source.replace(probe, "return defaultBrowserProviders().map(p=>({...p,ready:false,installed:false,signedIn:false,binaryPath:null,version:null,statusNote:'Not installed'}));");
      }
    }]
  });
}
assert.ok(existsSync(path.join(dist, 'index.html')), 'Build the desktop frontend first');
if (capture) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath });

async function openPage(width, height, colorScheme = 'light') {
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
    const file = path.resolve(dist, url.pathname === '/' ? 'index.html' : '.' + url.pathname);
    if (url.origin === origin && file.startsWith(dist + path.sep) && existsSync(file)) {
      return route.fulfill({ path: file });
    }
    errors.push('Unexpected asset ' + url.href);
    return route.abort();
  });
  await p.goto(origin);
  await p.waitForFunction(key => !!localStorage.getItem(key), dbKey);
  await p.evaluate(theme => localStorage.setItem('mbots:setting:theme', theme), colorScheme);
  return p;
}

// Seed the existing web adapter in its own disposable browser context.
async function seed(p, count = 3, pending = false) {
  await p.evaluate(({ count, pending, dbKey }) => {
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
  }, { count, pending, dbKey });
  await p.reload();
  await textBox(p, 'Message Bramble').waitFor();
  await paint(p);
}

// Time from DOM click to the next painted composer, excluding Playwright transport.
async function measureSwitching() {
  const p = await openPage(1100,720);
  try {
    await seed(p, 50);
    const times = await p.evaluate(async () => {
      const samples = [];
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      for (let i = 0; i < 26; i++) {
        const name = ['Cobalt', 'Mochi', 'Bramble'][i % 3];
        const tile = document.querySelector('button[aria-label="' + name + '"]');
        if (!tile || !tile.checkVisibility()) throw Error('Missing tile ' + name);
        const start = performance.now();
        tile.click();
        while (!document.querySelector('textarea[aria-label="Message ' + name + '"]:enabled')) {
          if (performance.now() - start > 2500) throw Error('No active composer for ' + name);
          await frame();
        }
        await frame();
        if (i >= 6) samples.push(performance.now() - start);
      }
      return samples.sort((a,b) => a - b);
    });
    assert.equal(times.length, 20);
    console.log('50 bots, 20 warm switches, milliseconds to frame after composer ready',
      JSON.stringify({ median: +((times[9] + times[10]) / 2).toFixed(1), p95: +times[18].toFixed(1) }));
  } finally {
    await p.close();
  }
}

const card = (p,id) => p.locator('[data-approval-card="' + id + '"]');
const snapshot = p => p.evaluate(key => JSON.parse(localStorage.getItem(key)), dbKey);
const openBriefing = p => button(p, /^(open )?(morning )?briefing( — Open Morning Briefing)?$/i).first().click();
const openSchedules = p => button(p,/^(open )?(automations|schedules)( — Open Automations)?$/i).first().click();
const teamHQ = p => button(p, /#Team HQ/i).first();
const choose = (p,name) => button(p, new RegExp('^' + name + '(, needs approval)?$', 'i')).first().click();
const dismiss = async p => {
  const close = button(p,'Dismiss notification');
  while (await close.count()) await close.first().click();
};
const focus = async target => { await paint(target.page()); assert.ok(await target.evaluate(el => el === document.activeElement), 'Expected focus on ' + target); };
let checks = 0;

async function surface(p, name) {
  await dismiss(p);
  await paint(p);
  const issues = await p.evaluate(() => {
    const failures = [];
    const root = document.documentElement;
    if (root.scrollWidth > innerWidth + 1 || root.scrollHeight > innerHeight + 1) failures.push('page overflow');
    if (/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|\bcron\b|minion\.json|comp_live_/.test(document.body.innerText)) {
      failures.push('internal text exposed');
    }
    for (const el of document.querySelectorAll('nav button span, [data-minion-item] [data-row-title], [data-channel-item] [data-row-title]')) {
      if (!el.clientWidth || el.closest('[role=menu]')) continue;
      if (el.innerText.length < 13 && el.scrollWidth > el.clientWidth + 1) {
        failures.push('short label truncated: ' + el.innerText);
      }
    }
    for (const card of document.querySelectorAll('[data-approval-card]')) {
      const controls = card.querySelector('[data-approval-sticky-footer]');
      const summary = card.querySelector('dl');
      if (!controls || !summary) continue;
      const first = summary.getBoundingClientRect().top;
      if (controls.getBoundingClientRect().top <= first) failures.push('decision before its own summary');
    }
    for (const el of document.querySelectorAll('main, aside, nav, [role=dialog], .mbots-scroll, button, textarea, input, select')) {
      if (!el.checkVisibility({ visibilityProperty: true }) || !el.clientWidth) continue;
      const label = el.getAttribute('aria-label') || el.title || el.innerText || el.getAttribute('aria-labelledby');
      if (el.matches('button') && !label?.trim()) failures.push('unnamed control: ' + el.outerHTML.slice(0,90));
      if (!el.matches('textarea,input,select') && el.scrollWidth > el.clientWidth + 2 &&
          getComputedStyle(el).overflowX !== 'auto') failures.push('horizontal clipping: ' + (label || el.tagName).slice(0,60));
      if (el.matches('main, nav, [role=dialog]')) {
        const rect = el.getBoundingClientRect();
        if (rect.left < -1 || rect.top < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1) {
          failures.push('outside window: ' + el.tagName);
        }
      }
    }
    return failures;
  });
  assert.deepEqual(issues,[],name);
  assert.deepEqual(errors,[]);
  checks++;
  if (capture && name) await p.screenshot({path:path.join(shots,name + '.png'),animations:'disabled'});
}

async function decisions(p, tag) {
  await seed(p,3,true);
  const quote = card(p,'quote');
  // Opening a new thread on the already-selected bot must load its messages.
  await choose(p,'Bramble');
  await quote.waitFor();
  await p.getByText(/Northstar Studio follow-up/).first().waitFor();
  await surface(p,'team-' + tag);
  const draft = 'Unsent Northstar note';
  await textBox(p,'Message Bramble').fill(draft);
  await teamHQ(p).click();
  await textBox(p,'Message #Team HQ').fill('Private channel draft');
  await choose(p,'Cobalt');
  assert.equal(await textBox(p,'Message Cobalt').inputValue(),'');
  await choose(p,'Bramble');
  assert.equal(await textBox(p,'Message Bramble').inputValue(),draft);
  await button(p,'Open Bramble profile').click();
  await button(p,/Back to chat/i).click();
  await quote.waitFor();
  assert.equal(await textBox(p,'Message Bramble').inputValue(),draft);

  await openBriefing(p);
  await p.getByRole('main',{name:/briefing/i}).waitFor();
  await card(p,'team-note').waitFor();
  await quote.scrollIntoViewIfNeeded();
  await surface(p,'briefing-' + tag);
  await button(quote,'Decline').click();
  const note = textBox(quote,/optional note/i);
  await focus(note);
  await note.press('Escape');
  await focus(button(quote,'Decline'));
  await button(quote,'Decline').click();
  await note.fill('Add the installation date.');
  await button(quote,/confirm decline/i).click();
  await p.getByText(/Declined/i).first().waitFor();
  const approvals = (await snapshot(p)).actionApprovals;
  assert.deepEqual(approvals.map(a=>[a.id,a.status]),[['quote','declined'],['team-note','pending']]);
  await surface(p,'decision-' + tag);
  const review = button(quote,/review in chat/i);
  await review.click();
  await p.getByRole('main',{name:/chat with bramble/i}).waitFor();
  await quote.getByText(/Add the installation date/).first().waitFor();
  assert.equal(await textBox(p,'Message Bramble').inputValue(),draft);
  await openBriefing(p);
  await card(p,'team-note').waitFor();
  await button(card(p,'team-note'),/review in chat/i).click();
  assert.equal(await textBox(p,'Message #Team HQ').inputValue(),'Private channel draft');
  assert.equal(await card(p,'team-note').getAttribute('data-approval-status'),'pending');
  await surface(p,'channel-' + tag);
}

async function hire(p,tag) {
  await p.reload();
  const main = p.getByRole('main');
  await button(main,/hire a minion/i).click();
  const dialog = p.getByRole('dialog');
  await dialog.getByRole('radio',{name:/sales/i}).first().click();
  await surface(p,'hire-' + tag);
  await button(dialog,/next/i).click();
  await dialog.getByLabel(/minion name/i).fill('Robin');
  await button(dialog,/next/i).click();
  await button(dialog,/hire robin/i).click();
  await textBox(p,'Message Robin').waitFor();
  const state = await snapshot(p);
  assert.equal(state.minions[0].roleId,'sales');
  assert.equal(state.minions[0].name,'Robin');
  if (fixture) {
    const draft = 'Note for the first customer call';
    const composer = textBox(p,'Message Robin');
    await composer.fill(draft);
    const setup = button(p,/Set up AI providers/i);
    await setup.waitFor();
    await surface(p,'no-provider-' + tag);
    await setup.click();
    await dialog.getByText(/no ai tool is ready yet/i).waitFor();
    await surface(p,'setup-' + tag);
    await p.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await composer.inputValue(),draft);
    await focus(setup);
  }
}

async function work(p,tag) {
  await seed(p);
  await choose(p,'Cobalt');
  await textBox(p,'Message Cobalt').fill('Prepare our Q4 launch plan');
  await button(p,'Send message').click();
  await p.getByText(/2\/2 completed/i).first().waitFor();
  await surface(p,'delegation-' + tag);
  await choose(p,'Bramble');
  await button(p,'Open Bramble profile').click();
  await p.getByRole('tab',{name:/browser/i}).click();
  await button(p,'Record with Show Me').click();
  const dialog = p.getByRole('dialog');
  await button(dialog,'Start Show Me').click();
  await dialog.getByText(/Export weekly summary/i).waitFor();
  await button(dialog,'Stop & review steps').click();
  await dialog.getByLabel(/workflow name/i).fill('Weekly order review');
  await surface(p,'show-me-' + tag);
  await button(dialog,'Save workflow').click();
  await dialog.waitFor({state:'hidden'});
  await openSchedules(p);
  await button(p,/Morning cash & invoice check/i).click();
  await dialog.getByLabel('Teammate').selectOption('bot-2');
  await surface(p,'schedule-' + tag);
  await button(dialog,'Save schedule').click();
  await dialog.waitFor({state:'hidden'});
  await button(p,'Run now').first().waitFor();
  const before = await snapshot(p);
  assert.equal(before.browserWorkflows.length,1);
  assert.equal(before.automations.length,1);
  await p.reload();
  await openSchedules(p);
  await button(p,'Run now').first().waitFor();
  const after = await snapshot(p);
  assert.deepEqual(after.automations,before.automations);
  assert.deepEqual(after.browserWorkflows,before.browserWorkflows);
  assert.equal(await p.locator('html').evaluate(el=>el.classList.contains('dark')),tag.startsWith('dark'));
  await surface(p,'schedules-' + tag);
  const apps = button(p,/^(open )?(connected )?apps( — Open Connected Apps)?$/i).first();
  await apps.click();
  await p.getByRole('dialog',{name:/connected apps/i}).waitFor();
  await surface(p,'apps-' + tag);
  await p.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await focus(apps);
}

async function navigation(p,tag) {
  await seed(p);
  const hide = button(p,/^(hide|collapse) (the )?(team |side)?(list|sidebar|panel)/i).first();
  const team = p.getByRole('region',{name:/pinned/i});
  const composer = textBox(p,'Message Bramble');
  await composer.fill('The rail must preserve this draft');
  const width = await p.locator('main').evaluate(el=>el.clientWidth);
  await hide.focus();
  await p.keyboard.press('Enter');
  await team.waitFor({state:'hidden'});
  const show = button(p,/^(show|expand) (the )?(team |side)?(list|sidebar|panel)/i).first();
  await focus(show);
  assert.ok((await p.locator('main').evaluate(el=>el.clientWidth)) > width+140);
  await surface(p,'collapsed-' + tag);
  await p.keyboard.press('Space');
  await team.waitFor();
  await focus(hide);
  assert.equal(await composer.inputValue(),'The rail must preserve this draft');
  await button(p,'Search team').click();
  const search = textBox(p,'Search team');
  await search.fill('CFO');
  assert.equal(await p.locator('[data-minion-item]').count(),1);
  await search.press('Escape');
  await search.waitFor({state:'hidden'});
  await focus(button(p,'Search team'));
  await button(p,'Toggle threads').click();
  await button(p,'Close threads panel').waitFor();
  await button(p,'Close threads panel').press('Escape');
  await focus(button(p,'Toggle threads'));
  const settings = button(p,/profile and theme|^(open )?settings$/i).first();
  await settings.click();
  const dark = tag.startsWith('dark');
  await p.getByRole('menuitemradio',{name:dark?'Light':'Dark'}).click();
  const isDark = () => p.locator('html').evaluate(el=>el.classList.contains('dark'));
  assert.equal(await isDark(),!dark);
  assert.equal(await composer.inputValue(),'The rail must preserve this draft');
  await p.reload();
  await composer.waitFor();
  assert.equal(await isDark(),!dark);
  await settings.click();
  await p.getByRole('menuitemradio',{name:'System'}).click();
  assert.equal(await isDark(),dark);
  await p.emulateMedia({colorScheme:dark?'light':'dark'});
  await p.waitForFunction(dark => document.documentElement.classList.contains('dark') !== dark, dark);
  await paint(p);
  assert.deepEqual(await p.evaluate(()=>document.getAnimations()
    .filter(a=>a.playState==='running').map(a=>a.animationName || a.transitionProperty)),[]);
}

async function recovery(p,tag) {
  await seed(p,3,true);
  await p.evaluate(key => {
    const state = JSON.parse(localStorage.getItem(key));
    state.minions[1].name = 'Cobalt – Commercial Partnerships and Accounts';
    const request = state.actionApprovals[0];
    request.threadId = 'deleted-thread';
    const body = 'Keep the price fixed until the end of the month. '.repeat(48);
    request.summaryFields[2].value = body;
    request.argumentsJson = JSON.stringify({ ...JSON.parse(request.argumentsJson), Message: body });
    state.actionApprovals = [request];
    localStorage.setItem(key, JSON.stringify(state));
  },dbKey);
  await p.reload();
  await openBriefing(p);
  const quote = card(p,'quote');
  await quote.waitFor();
  await quote.evaluate(el => el.scrollIntoView({block:'start'}));
  await paint(p);
  const decline = button(quote,'Decline');
  assert.ok(await decline.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), 'Decision controls must stay reachable while reviewing a long message');
  const details = quote.getByRole('region', { name: /details for/i });
  await details.focus();
  await details.press('End');
  await p.waitForFunction(() => document.querySelector('[data-approval-card] [role=region]').scrollTop > 0);
  await paint(p);
  assert.ok(await decline.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), 'Keyboard scrolling must leave this request’s own actions in view');
  await details.press('Home');
  const jump = button(p,/review in chat/i);
  if (await jump.count() && await jump.first().isEnabled()) await jump.first().click();
  await p.getByText(/unavailable|no longer|could not (find|open)|can.t (find|open)|not available|not found/i).first().waitFor();
  await p.getByRole('main',{name:/briefing/i}).waitFor();
  assert.equal((await snapshot(p)).actionApprovals[0].status,'pending');
  await surface(p,'recovery-' + tag);
}

async function checkBreakpoints() {
  const p = await openPage(760,520);
  try {
    await seed(p,3,true);
    for (const name of ['Cobalt','Bramble']) {
      await choose(p,name);
      await textBox(p,'Message '+name).waitFor();
      for (const width of [760,860,900,980,1024,1100,1280]) {
        await p.setViewportSize({width,height:520});
        await paint(p);
        const clipped = await p.locator('main header h1, main header [title]').evaluateAll(els=>
          els.filter(el=>el.tagName==='H1'||el.title==='CEO'||el.title==='Sales Executive')
            .filter(el=>!el.clientWidth||el.scrollWidth>el.clientWidth+1).map(el=>el.innerText));
        assert.deepEqual(clipped,[],name+' header at '+width);
      }
    }
    console.log('14 chat header checks passed');
  } finally {
    await p.close();
  }
}

// Run acceptance suite
try {
  if (!fixture) await measureSwitching();
  if (!process.argv.includes('--timing-only')) {
    if (!fixture) await checkBreakpoints();
    for (const [width,height] of [[1100,720],[760,520]]) {
      for (const theme of ['light','dark']) {
        const tag = theme + '-' + width;
        for (const flow of fixture ? [hire] : [hire,work,decisions,navigation,recovery]) {
          const p = await openPage(width,height,theme);
          try {
            await flow(p,tag);
            console.log(flow.name,tag,'OK');
          } catch (error) {
            console.error(flow.name,tag,errors);
            throw error;
          } finally {
            await p.close();
          }
        }
      }
    }
    console.log(checks,'surface checks passed');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  if (fixture) rmSync(dist, { recursive:true, force:true });
}
