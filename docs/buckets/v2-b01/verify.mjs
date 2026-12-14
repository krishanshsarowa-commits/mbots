import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = path.dirname(fileURLToPath(import.meta.url));
const entry = pathToFileURL(path.join(root, 'index.html')).href;
const capture = process.argv.includes('--capture');
const shots = path.join(root, 'captures');
if (capture) mkdirSync(shots, { recursive: true });

const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(p => p && existsSync(p));
const browser = await chromium.launch({ executablePath });
const errors = [];
let checks = 0;

async function openFixture(width, height, colorScheme, reducedMotion = 'reduce') {
  const context = await browser.newContext({
    colorScheme, reducedMotion, viewport: { width, height },
    serviceWorkers: 'block', offline: true, deviceScaleFactor: 1
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url === entry || url.startsWith('data:')) return route.continue();
    errors.push('Unexpected resource ' + url);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(3500);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', event => {
    if (event.type() === 'error') errors.push(event.text());
  });
  page.on('popup', popup => { errors.push('Unexpected popup'); void popup.close(); });
  await page.goto(entry);
  return page;
}

async function verifySurface(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const issues = await page.evaluate(() => {
    const bad = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > innerWidth + 1) bad.push('page too wide ' + doc.scrollWidth);
    if (innerWidth >= 760 && doc.scrollHeight > innerHeight + 1) bad.push('page too tall ' + doc.scrollHeight);
    if (/AGENTS\.md|MEMORY\.md|RUN-LOG\.md|minion\.json|comp_live_|SuperSecret|\bcron\b/i.test(document.body.innerText)) {
      bad.push('exposed implementation detail');
    }
    const visible = e => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
    for (const el of document.querySelectorAll('button, a, input, textarea, select, [role=button], [role=switch]')) {
      if (!visible(el)) continue;
      const label = el.getAttribute('aria-label') || el.innerText || el.title || el.getAttribute('aria-labelledby')
        || el.getAttribute('placeholder') || el.labels?.[0]?.textContent;
      if (!label?.trim()) bad.push('unnamed control ' + el.outerHTML.slice(0, 80));
      if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
        bad.push('button overflows ' + label?.trim().slice(0, 48));
      }
    }
    for (const element of document.querySelectorAll('.pane-scroll, .context-scroll, .modal-card, .modal-body, .pane-title, .pane-sub, .app-card-name, .list-item-title, .sticky-approval-bar, .draft-card, .sheet-card, .sheet-table-wrap')) {
      if (!visible(element) || !element.clientWidth) continue;
      const name = element.className;
      if (element.scrollWidth > element.clientWidth + 2) bad.push(name + ' clipped horizontally');
      if (getComputedStyle(element).overflowY === 'hidden' && element.scrollHeight > element.clientHeight + 2) {
        bad.push(name + ' clipped vertically');
      }
    }
    const title = document.querySelector('main h1');
    const toggle = document.querySelector('.pane-header-right');
    if (title && toggle) {
      const a = title.getBoundingClientRect();
      const b = toggle.getBoundingClientRect();
      if (a.bottom > b.top && a.right > b.left) bad.push('title overlaps status');
    }
    const dock = document.querySelector('.sticky-approval-bar');
    if (dock && dock.getBoundingClientRect().bottom > innerHeight + 1) bad.push('decision outside viewport');
    return bad;
  });
  assert.deepEqual(issues, [], name);
  assert.deepEqual(errors, []);
  if (capture && name) await page.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
  checks++;
}

const sel = action => '[data-action="' + action + '"]';
const by = (p, action, suffix = '') => p.locator(sel(action) + suffix);
const nav = (p, key) => p.locator('.rail [data-view="' + key + '"]').click();
const button = (scope, label) => scope.getByRole('button', { name: label, exact: true });
const assertCount = async (el, n) => assert.equal(await el.count(), n, String(el));
const status = (p, value) => p.locator('.draft-card[data-status="' + value + '"]').waitFor({state:'visible'});
const assertFocus = el => el.evaluate(element => {
  if (document.activeElement !== element) throw Error('Lost focus on ' + element.outerHTML.slice(0,100));
});
const showList = async p => {
  if (!(await p.locator('aside').isVisible())) await by(p, 'toggle-list').click();
};
const switchBot = async (p, id) => {
  await showList(p);
  await p.locator('.pinned-tile[data-target="' + id + '"]').click();
};
const openApp = (p,id) => p.locator('main [data-app="' + id + '"]');
const permit = (p, permission) => by(p, 'set-perm','[data-bot="bramble"][data-perm="' + permission + '"]');
const waitFrame = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// Compare the actual small drawings, excluding text labels, SVG titles and animation.
async function verifyFaces(page, palette) {
  const faces = page.locator('.expr-cell svg.bot-avatar');
  await assertCount(faces, 21);
  const samples = await faces.evaluateAll(async avatars => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 28;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const drawings = new Set();
    const names = [];
    const colourful = [];
    for (const avatar of avatars) {
      const clone = avatar.cloneNode(true);
      const paths = avatar.querySelectorAll('path, rect, circle, ellipse, polygon, line');
      clone.querySelectorAll('path, rect, circle, ellipse, polygon, line').forEach((shape, i) => {
        const css = getComputedStyle(paths[i]);
        shape.style.fill = css.fill;
        shape.style.stroke = css.stroke;
      });
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
      await img.decode();
      ctx.clearRect(0, 0, 28, 28);
      ctx.filter = getComputedStyle(avatar).filter;
      ctx.drawImage(img, 0, 0, 28, 28);
      drawings.add(canvas.toDataURL());
      const pixels = ctx.getImageData(0, 0, 28, 28).data;
      let colourPixels = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const [r,g,b,a] = pixels.subarray(i, i + 4);
        if (a > 200 && Math.max(r,g,b) - Math.min(r,g,b) > 25) colourPixels++;
      }
      colourful.push(colourPixels > 40);
      names.push(avatar.dataset.bot + '/' + avatar.dataset.expression);
      if (avatar.getAnimations({subtree:true}).length) throw Error('Movement with reduced motion on');
    }
    return { count: drawings.size, names, colourful };
  });
  const states = ['idle','sleeping','thinking','working','waiting','success','error'];
  const expected = ['bramble','cobalt','mochi'].flatMap(id => states.map(state => id + '/' + state));
  assert.deepEqual(samples.names, expected);
  assert.equal(samples.count, 21, 'All 21 faces must still differ at 28px with motion off');
  assert.deepEqual(samples.colourful, Array(21).fill(palette === 'color'));
}

async function checkBramble(page, expression) {
  const faces = page.locator('svg.bot-avatar[data-bot="bramble"]');
  const states = await faces.evaluateAll(rows => rows.map(svg => svg.dataset.expression));
  assert.ok(states.length > 0 && states.every(state => state === expression), 'Bramble should show ' + expression);
}

async function verifyLayouts(page, w, theme) {
  const tag = theme + '-' + w;
  const main = page.locator('main');
  const expectMode = () => page.locator('#app').getAttribute('data-resolved-theme');
  assert.equal(await expectMode(), theme);
  assert.equal(await page.locator('#app').getAttribute('data-reduced-motion'), 'true');
  await status(page, 'waiting');
  const toggle = by(page, 'toggle-list');
  const collapsed = await page.locator('#app').evaluate(el => el.classList.contains('list-collapsed'));
  await toggle.click();
  assert.equal(await page.locator('aside').isVisible(), collapsed);
  if (w < 560) {
    await page.keyboard.press('Escape');
    await assertFocus(toggle);
  } else {
    await toggle.click();
  }
  assert.equal(await page.locator('aside').isVisible(), !collapsed);
  await checkBramble(page, 'waiting');
  await assertCount(page.locator('.pinned-tile .bot-avatar[width="42"]'), 3);
  await assertCount(page.locator('aside .list-item .bot-avatar[width="34"]'), 3);
  await assertCount(main.locator('.bot-avatar[width="28"]'), 1);
  await verifySurface(page, 'team-' + tag);
  await nav(page, 'briefing');
  await status(page, 'waiting');
  await assertCount(page.locator('aside .bot-avatar[width="26"]'), 1);
  await assertCount(main.locator('.bot-avatar[width="30"]'), 2);
  await verifySurface(page, w >= 760 && 'briefing-' + tag);
  await nav(page, 'apps');
  await assertCount(main.locator('.app-card'), 10);
  await verifySurface(page, w >= 760 && 'apps-' + tag);
  await openApp(page,'gmail').click();
  await assertCount(page.locator('[role="dialog"] .bot-avatar[width="28"]'), 3);
  await verifySurface(page, w === 1100 && 'permissions-' + tag);
  await page.keyboard.press('Escape');
  await waitFrame(page);
  await assertFocus(openApp(page,'gmail'));
  await nav(page, 'sheets');
  for (const name of ['faces', 'icons', 'map']) {
    await main.locator('[data-sheet="' + name + '"]').click();
    if (name === 'faces') {
      await assertCount(main.locator('.expr-cell .bot-avatar[width="36"]'), 21);
      await assertCount(main.locator('.sidebar-check-item svg[width="28"]'), 3);
      await verifyFaces(page, 'color');
      await by(page,'avatar-palette','[data-palette="mono"]').click();
      await verifyFaces(page, 'mono');
      await verifySurface(page, w === 1100 && 'faces-mono-' + tag);
      await by(page,'avatar-palette','[data-palette="color"]').click();
    }
    if (name === 'icons') await assertCount(main.locator('.icon-sheet-grid').first().locator('.icon-sheet-tile'), 8);
    if (name === 'map') {
      await assertCount(main.locator('.nav-map-card'), 8);
      await assertCount(main.locator('.nav-map-card.is-live'), 3);
    }
    await verifySurface(page, w === 1100 && name + '-' + tag);
  }
  const other = theme === 'dark' ? 'light' : 'dark';
  await by(page,'set-theme','[data-theme="' + other + '"]').click();
  assert.equal(await expectMode(), other);
  await by(page,'set-theme','[data-theme="system"]').click();
  assert.equal(await expectMode(), theme);
  await page.emulateMedia({colorScheme: other});
  await page.locator('#app[data-resolved-theme="' + other + '"]').waitFor();
  console.log('Surfaces, theme and design sheets OK', tag);
}

async function verifyFlow(p, w) {
  const draft = 'Private note & <unshared> draft';
  const text = p.locator('#composer-input');
  const panel = p.locator('main');
  const modal = p.getByRole('dialog');
  const send = by(p,'approve-proposal');
  const reset = () => by(p,'reset-all').click();
  const jump = () => button(panel,'Review in chat').filter({visible:true}).last().click();
  const read = () => p.locator('.draft-body').innerText();
  const body = await read();
  assert.match(body, /14,800/);
  for (const value of ['owner@studio-foundry.example', 'elena@northstar-studio.example']) {
    assert.ok((await p.locator('.draft-card').innerText()).includes(value));
  }

  // Reach the file from the scrolling pane while the decision stays visible.
  await by(p,'open-attachment').click();
  assert.ok((await modal.innerText()).includes('Studio Pro'));
  await verifySurface(p);
  await p.keyboard.press('Shift+Tab');
  await assertFocus(button(modal,'Close preview'));
  await p.keyboard.press('Escape');
  await waitFrame(p);
  await assertFocus(by(p,'open-attachment'));
  await text.fill(draft);
  await switchBot(p,'cobalt');
  assert.equal(await text.inputValue(),'');
  await text.fill('Weekly plan');
  await switchBot(p,'mochi');
  await showList(p);
  await by(p,'select-target','[data-target="team-hq"]').click();
  await switchBot(p,'bramble');
  assert.equal(await text.inputValue(), draft);
  assert.equal(await read(), body);
  await p.selectOption('#bramble-mode','working');
  const motion = button(p.locator('.topbar'), 'Motion');
  if (await motion.getAttribute('aria-pressed') === 'true') await motion.click();
  await waitFrame(p);
  assert.equal(await p.locator('#app').evaluate(el => el.getAnimations({subtree:true}).some(a => a.playState === 'running')), false);
  await motion.click();
  assert.equal(await motion.getAttribute('aria-pressed'), 'true');
  await waitFrame(p);
  assert.ok(await p.locator('main .pane-header .bot-anim-work').first().evaluate(el => el.getAnimations().length > 0));
  if (w !== 1100) await motion.click();
  await status(p,'working');
  await checkBramble(p, 'working');
  await assertCount(send, 0);
  await verifySurface(p);
  await by(p,'bramble-mode').click();
  await status(p,'waiting');
  await nav(p,'briefing');
  await panel.locator('[data-filter="completed"]').click();
  await assertCount(send,0);
  await panel.locator('[data-filter="approval"]').click();
  await by(p,'decline-proposal').click();
  await status(p,'declined');
  await assertCount(send,0);
  await verifySurface(p);
  await jump();
  await status(p,'declined');
  await checkBramble(p, 'idle');
  assert.equal(await text.inputValue(), draft);
  await text.press('Enter');
  await status(p,'declined');
  assert.equal(await read(),body);
  assert.ok((await panel.innerText()).includes(draft));
  await by(p,'revise-proposal').click();
  await status(p,'waiting');
  assert.notEqual(await read(), body);
  assert.equal(await p.locator('.draft-card .draft-tag').innerText(), 'Draft v2');
  assert.ok(!(await read()).includes(draft));
  await p.selectOption('#bramble-mode','error');
  await status(p,'error');
  await checkBramble(p, 'error');
  await verifySurface(p);
  assert.match(await panel.getByRole('alert').innerText(), /timed out/);
  await button(panel, 'Retry send').click();
  await status(p,'approved');
  await checkBramble(p, 'success');
  await nav(p,'briefing');
  await status(p,'approved');
  await assertCount(send, 0);
  await verifySurface(p);
  await reset();
  await status(p,'waiting');
  assert.equal(await read(),body);
  assert.equal(await text.inputValue(),'');
  console.log('Approval, handoff, revision, retry and reset OK', w);

  await nav(p,'apps');
  const search = p.locator('#apps-search');
  await search.fill('gmail');
  await assertCount(panel.locator('.app-card'), 1);
  await openApp(p,'gmail').click();
  await permit(p,'read_only').click();
  assert.equal(await permit(p,'read_only').getAttribute('aria-pressed'),'true');
  await verifySurface(p);
  await button(modal,'Done').click();
  await waitFrame(p);
  await assertFocus(openApp(p,'gmail'));
  for (const view of ['team','briefing']) {
    await nav(p,view);
    assert.ok(await send.isDisabled());
    await assertCount(button(panel,'Manage Gmail access'),1);
    await verifySurface(p);
  }
  await button(panel, 'Manage Gmail access').click();
  await permit(p,'off').click();
  await p.keyboard.press('Escape');
  assert.ok(await send.isDisabled());
  await button(panel, 'Manage Gmail access').click();
  await permit(p,'can_act').click();
  await p.keyboard.press('Escape');
  assert.ok(await send.isEnabled());
  await nav(p,'apps');
  await search.fill('');
  await openApp(p,'gmail').click();
  await button(modal,'Disconnect').click();
  await nav(p,'team');
  assert.ok(await send.isDisabled());
  await button(panel, 'Reconnect Gmail').click();
  assert.equal(await permit(p,'off').getAttribute('aria-pressed'),'true');
  await permit(p,'can_act').click();
  await button(modal,'Done').click();
  assert.ok(await send.isEnabled());

  await nav(p,'apps');
  await openApp(p,'slack').click();
  await by(p,'slack-sim-fail').click();
  assert.match(await modal.innerText(),/timed out/);
  await verifySurface(p);
  await by(p,'reconnect-app').click();
  assert.match(await modal.innerText(),/connected again/);
  await p.keyboard.press('Escape');
  await openApp(p,'gcal').click();
  assert.equal(await openApp(p,'gcal').getAttribute('data-action'),'open-app-modal');
  await by(p,'open-add-custom').click();
  const name = 'Desk <ERP> "test"';
  await p.locator('#custom-name').fill(name);
  await button(modal,'Add connection').click();
  const added = panel.locator('.app-card-top').filter({hasText:name});
  await added.click();
  assert.equal(await modal.locator('h2').innerText(),name);
  await verifySurface(p);
  await p.keyboard.press('Escape');
  await reset();
  await status(p,'waiting');
  await send.click();
  assert.ok(await send.isDisabled() || await p.locator('[data-status="approved"]').count());
  await reset();
  await p.waitForTimeout(620); // Longer than the simulated delivery.
  await status(p,'waiting');
  await nav(p,'apps');
  await assertCount(panel.locator('.app-card'),10);
  await nav(p,'sheets');
  await by(p,'avatar-palette','[data-palette="mono"]').click();
  await reset();
  await status(p,'waiting');
  assert.ok(await p.locator('svg.bot-avatar').evaluateAll(faces =>
    faces.length && faces.every(face => getComputedStyle(face).filter === 'grayscale(1)')));
  console.log('Permissions, search, disconnect, recovery, custom connection and reset during send OK',w);
}

try {
  for (const [w, h] of [[1100,720],[760,520],[712,610],[360,632]]) {
    for (const mode of ['light','dark']) {
      const page = await openFixture(w, h, mode);
      try {
        await verifyLayouts(page, w, mode);
      } finally {
        await page.context().close();
      }
    }
  }
  for (const [w,h] of [[1100,720], [760,520], [712,610], [360,632]]) {
    const p = await openFixture(w,h,'light',w === 1100 ? 'no-preference' : 'reduce');
    await verifyFlow(p,w);
    await p.context().close();
  }
  assert.deepEqual(errors, []);
  console.log(checks, 'offline surface checks passed, no unexpected resource requests or script errors.');
} finally {
  await browser.close();
}
