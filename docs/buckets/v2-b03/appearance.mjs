// Run against the built frontend. All settings and data live in a disposable browser context.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { button, capture, closeBrowser, dbKey, errors, openPage, paint, seed, textBox } from '../desktop-fixture.mjs';

const captures = fileURLToPath(new URL('captures/',import.meta.url));
if (capture) mkdirSync(captures,{recursive:true});
const motion = p => p.evaluate(() => [...new Set(Array.from(document.querySelectorAll('svg.bot-avatar'))
  .filter(svg=>svg.getAnimations({subtree:true}).some(a=>a.playState==='running'))
  .map(svg=>svg.dataset.expression))]);
const data = p => p.evaluate(key=>JSON.parse(localStorage.getItem(key)).minions
  .map(({id,characterId,paletteId})=>[id,characterId,paletteId]),dbKey);
const reduced = p => p.locator('html').getAttribute('data-reduced-motion');
const palette = p => p.locator('html').getAttribute('data-avatar-palette');
async function verify(p,tag) {
  const now=Date.now();
  await p.clock.install({time:now});
  await seed(p,50,true);
  const identities=await data(p);
  const menu=p.getByRole('menu',{name:'Profile and settings'});
  const settings=button(p,/profile and theme|^(open )?settings$/i).first();
  const option = name=>p.getByRole('menuitemradio',{name,exact:true});
  const open=async ()=>{
    await settings.press('Enter');
    await menu.waitFor();
    await paint(p);
    assert.ok(await menu.evaluate(m=>{
      const r=m.getBoundingClientRect();
      return r.x>=0 && r.y>=0 && r.right<=innerWidth && r.bottom<=innerHeight && m.scrollWidth<=m.clientWidth;
    }),'Settings panel outside window');
  };
  const choose=async name=>{
    await open();
    await option(name).press('Space');
    await menu.waitFor({state:'hidden'});
    assert.ok(await settings.evaluate(el=>el===document.activeElement));
  };
  const appearance=async name=>{
    await open();
    await p.keyboard.press('End');
    assert.ok(await option('Static').evaluate(el=>el===document.activeElement));
    await p.keyboard.press('ArrowUp');
    assert.ok(await option('Standard').evaluate(el=>el===document.activeElement));
    assert.equal(await option(name).getAttribute('aria-checked'),'true');
    if (capture) await p.screenshot({path:captures+(name==='Mono'?'mono-':'')+'settings-'+tag+'.png'});
    await p.keyboard.press('Escape');
    await menu.waitFor({state:'hidden'});
  };
  assert.equal(await palette(p),'color');
  assert.equal(await reduced(p),'true');
  assert.deepEqual(await motion(p),[]);
  await appearance('Colour');
  await choose('Mono');
  await choose('Static');
  await appearance('Mono');
  await p.emulateMedia({reducedMotion:'no-preference'});
  await p.reload();
  await textBox(p,'Message Bramble').waitFor();
  await paint(p);
  assert.deepEqual(await data(p),identities);
  assert.equal(await palette(p),'mono');
  assert.equal(await reduced(p),'true');
  const renderFilters=()=>p.locator('svg.bot-avatar').evaluateAll(svgs=>[...new Set(svgs.map(svg=>getComputedStyle(svg).filter))]);
  assert.deepEqual(await renderFilters(),['grayscale(1)']);
  await choose('Colour');
  assert.deepEqual(await renderFilters(),['none']);
  const stack=p.locator('[data-channel-item] svg.bot-avatar');
  assert.ok(await stack.count());
  assert.ok(await stack.evaluateAll(svgs=>svgs.every(s=>s.dataset.expression==='idle'&&s.dataset.static==='true')));
  await p.clock.pauseAt(new Date(now+60000));
  const send=async()=>{
    await textBox(p,'Message Bramble').fill('Prepare Tuesday priorities');
    await button(p,'Send message').evaluate(el=>el.click());
    await button(p,'Stop generating').waitFor();
    await p.clock.runFor(36);
  };
  // Use a bot with no pending requests, so both active expressions can appear.
  await seedFreeBot(p);
  await send();
  await p.clock.runFor(55);
  assert.deepEqual(await motion(p),[]);
  await p.clock.runFor(500);
  await p.clock.resume();
  await choose('Standard');
  assert.equal(await reduced(p),'false');
  await p.clock.pauseAt(new Date(now+120000));
  await send();
  assert.deepEqual(await motion(p),['thinking']);
  await p.clock.runFor(55);
  assert.deepEqual(await motion(p),['working']);
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.clock.runFor(15);
  await p.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='true',undefined,{polling:40});
  assert.deepEqual(await motion(p),[]);
  await p.clock.runFor(500);
  await p.clock.resume();
  await p.emulateMedia({reducedMotion:'no-preference'});
  await paint(p);
  assert.deepEqual(await motion(p),[]);
  assert.deepEqual(await data(p),identities);
}
async function seedFreeBot(p) {
  await p.evaluate(key=>{
    const db=JSON.parse(localStorage.getItem(key));
    db.actionApprovals=[];
    localStorage.setItem(key,JSON.stringify(db));
  },dbKey);
  await p.reload();
  await textBox(p,'Message Bramble').waitFor();
  await p.clock.runFor(120);
}
try {
  const quick=process.argv.includes('--quick');
  for (const [w,h] of quick?[[760,520]]:[[760,520],[1100,720]]) {
    for(const theme of quick?['dark']:['dark','light']){
      const p=await openPage(w,h,theme);
      try {
        await verify(p,theme+'-'+w);
        assert.deepEqual(errors,[]);
        console.log(theme,w,'keyboard, persistence, colour, motion and static stacks passed');
      } finally { await p.close(); }
    }
  }
} finally { await closeBrowser(); }
