// Offline acceptance walkthrough. All provider accounts and sign-ins here are simulated.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { button, capture, closeBrowser, dbKey, errors, fixture, openPage, paint, seed, textBox } from '../desktop-fixture.mjs';

const shots = fileURLToPath(new URL('captures/', import.meta.url));
if (capture) mkdirSync(shots, {recursive:true});
const settings = p => button(p,/profile and theme|^(open )?settings$/i).first();
const workspace = p => p.getByRole('main',{name:'AI Providers'});
const dialog = p => p.getByRole('dialog').last();
const account = (p, name) => p.locator('article').filter({has:p.getByRole('heading',{name,exact:true})});
const draft = 'Keep this proposal until we choose the account.';
const work = 'Codex · Work';
const original = 'Codex (System)';
const composer = p => textBox(p,'Message Bramble');
const readDb = p => p.evaluate(key=>JSON.parse(localStorage.getItem(key)),dbKey);
const enter = async element => {
  await element.focus();
  await element.press('Enter');
};
async function focusCheck(el) {
  await el.evaluate(e=>new Promise((resolve,reject)=>{
    const start=performance.now();
    const check=()=>document.activeElement===e?resolve():performance.now()-start>1300?
      reject(new Error('Focus landed on '+document.activeElement.outerHTML.slice(0,140))):requestAnimationFrame(check);
    check();
  }));
}
async function openProviders(p) {
  await enter(settings(p));
  await enter(p.getByRole('menuitem',{name:/AI Providers/}));
  await workspace(p).waitFor();
  await account(p,original).waitFor();
  await paint(p);
}
async function closeProviders(p) {
  await p.keyboard.press('Escape');
  await workspace(p).waitFor({state:'hidden'});
  await focusCheck(settings(p));
  assert.equal(await composer(p).inputValue(),draft);
}

let checks=0;
async function inspect(p,name) {
  await p.mouse.move(0,0);
  const toast=button(p,'Dismiss notification');
  while(await toast.count()) await toast.first().click();
  await paint(p);
  const issues=await p.evaluate(()=>{
    const problems=[];
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) problems.push('Check motion preference');
    if (document.documentElement.scrollWidth>innerWidth+1 || document.documentElement.scrollHeight>innerHeight+1)
      problems.push('Page overflow');
    for (const el of document.querySelectorAll('main,nav,aside,[role=dialog],button,[role=radiogroup],article,[role=region]')) {
      if (!el.checkVisibility({visibilityProperty:true}) || !el.clientWidth) continue;
      const label=el.getAttribute('aria-label') || el.title || el.innerText || el.getAttribute('aria-labelledby');
      if (el.matches('button') && !label?.trim()) problems.push('Unnamed button');
      if (el.scrollWidth>el.clientWidth+2 && getComputedStyle(el).overflowX!=='auto')
        problems.push('Clipped '+(label||el.tagName).slice(0,55));
      if (el.matches('main,nav,[role=dialog]')) {
        const r=el.getBoundingClientRect();
        if (r.left< -1 || r.top< -1 || r.right>innerWidth+1 || r.bottom>innerHeight+1)
          problems.push(el.tagName+' outside viewport');
      }
    }
    return problems;
  });
  if (name && capture) await p.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'});
  assert.deepEqual(issues,[],name);
  assert.deepEqual(errors,[]);
  checks++;
}
async function journey(theme,width,height) {
  const p=await openPage(width,height,theme);
  p.setDefaultTimeout(9000);
  const check = name=>inspect(p,name && [name,theme,width].join('-'));
  try {
    if(fixture) {
      await p.reload();
      await openProviders(p);
      assert.equal(await workspace(p).locator('article').count(),4);
      for(const card of await workspace(p).locator('article').all()) assert.match(await card.innerText(),/Not installed/);
      await enter(button(p,'Re-check').first());
      await check('setup');
      return;
    }
    await seed(p,50);
    await composer(p).fill(draft);
    await openProviders(p);
    assert.equal(await workspace(p).locator('article').count(),4);
    assert.match(await account(p,'OpenCode (System)').innerText(),/Signed out/);
    await button(p,'Sign in to OpenCode (System)').waitFor();
    await check('providers');
    await enter(button(p,'Hide provider filters'));
    await check();
    await enter(button(p,'Show provider filters'));
    const add=button(p,'Add account');
    await enter(add);
    const create=button(p,'Create account');
    assert.ok(await create.isDisabled());
    await textBox(p,'Account name').fill(work);
    await textBox(p,/Default model/).fill('gpt-5');
    await check('add');
    await enter(create);
    await button(p,'Sign in to '+work).waitFor();
    await focusCheck(add);
    await enter(button(p,'Sign in to '+work));
    await button(p,'Set '+work+' as default').waitFor();
    await enter(button(p,'Set '+work+' as default'));
    await button(p,'Set '+original+' as default').waitFor();
    const list=p.getByRole('searchbox',{name:'Search accounts'});
    await list.fill('Codex');
    assert.equal(await workspace(p).locator('article').count(),2);
    assert.match(await account(p,work).innerText(),/Default/);
    await enter(button(p,'Test '+work));
    await button(p,'Dismiss check result for '+work).waitFor();
    await check('work');
    await enter(button(p,'Dismiss check result for '+work));
    await enter(button(p,'Set '+original+' as default'));
    await enter(button(p,'Disable '+work));
    await button(p,'Enable '+work).waitFor();
    assert.match(await account(p,work).innerText(),/Disabled/);
    await enter(button(p,'Enable '+work));
    await button(p,'Disable '+work).waitFor();
    await enter(button(p,'Configure '+work));
    await enter(button(dialog(p),'Advanced setup'));
    assert.equal(await textBox(dialog(p),/Default model/).inputValue(),'gpt-5');
    await check('advanced');
    await p.keyboard.press('Escape');
    await focusCheck(button(p,'Configure '+work));
    await list.fill('');
    await enter(add);
    await p.getByRole('radio',{name:/Antigravity/}).click();
    await p.getByRole('region',{name:'Single account recovery guidance'}).waitFor();
    assert.equal(await create.count(),0);
    await check('guide');
    await enter(button(p,'Done'));
    await focusCheck(add);
    const backup=p.getByRole('combobox',{name:'Backup AI account'});
    await backup.selectOption({label:work});
    const record=(await readDb(p)).providerAccounts.find(a=>a.name===work);
    assert.equal(await backup.inputValue(),record.id);
    await closeProviders(p);
    const profile=button(p,'Open Bramble profile');
    await enter(profile);
    const pickAccount=async(triggerBtn,acctName,dialogRe=/Choose (backup )?AI account/i)=>{
      await triggerBtn.click();
      const pop=p.getByRole('dialog',{name:dialogRe});
      await pop.waitFor();
      await pop.getByRole('button',{name:acctName,exact:true}).click();
      await pop.getByRole('button',{name:'Apply',exact:true}).click();
      await pop.waitFor({state:'hidden'});
    };
    const primary=button(p,'AI account and model for Bramble');
    const secondary=button(p,'Backup AI account and model for Bramble');
    await pickAccount(primary,original);
    await pickAccount(primary,work);
    await pickAccount(secondary,original);
    await primary.scrollIntoViewIfNeeded();
    await check('profile');
    const bot=(await readDb(p)).minions.find(m=>m.name==='Bramble');
    assert.equal(bot.providerAccountId,record.id);
    assert.equal(bot.backupProviderAccountId,'sys-codex');
    await enter(button(p,'Back to chat'));
    await profile.waitFor();
    const picker=button(p,'AI account for Bramble');
    assert.match(await picker.getAttribute('title') || '',new RegExp(work.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
    await pickAccount(picker,original);
    await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).minions.find(m=>m.name==='Bramble').providerAccountId==='sys-codex',dbKey);
    await pickAccount(picker,work);
    await p.waitForFunction(({key,id})=>JSON.parse(localStorage.getItem(key)).minions.find(m=>m.name==='Bramble').providerAccountId===id,{key:dbKey,id:record.id});
    assert.equal(await composer(p).inputValue(),draft);
    await check('chat');
    await p.evaluate(({key,id})=>{
      const db=JSON.parse(localStorage.getItem(key));
      const a=db.providerAccounts.find(a=>a.id===id);
      a.simulatedIssue='expired';
      a.simulatedSignedIn=false;
      localStorage.setItem(key,JSON.stringify(db));
    },{key:dbKey,id:record.id});
    await p.reload();
    await enter(button(p,/Fix in AI Providers|Set up AI Providers/).first());
    await button(p,'Sign in to '+work).waitFor();
    assert.equal(await p.getByRole('dialog',{name:'Configure '+work}).count(),0);
    await button(p,'Sign in to '+work).scrollIntoViewIfNeeded();
    assert.match(await account(p,work).innerText(),/expired/i);
    await check('repair');
    await enter(button(p,'Sign in to '+work));
    await button(p,'Set '+work+' as default').waitFor();
    await p.keyboard.press('Escape');
    await account(p,work).waitFor({state:'hidden'});
    await composer(p).fill(draft);
    await openProviders(p);
    await enter(button(p,'Configure '+work));
    await enter(button(dialog(p),'Advanced setup'));
    await enter(button(p,'Remove account'));
    await button(p,'Confirm remove').waitFor();
    assert.match(await dialog(p).innerText(),/Bramble/);
    await check('remove');
    await enter(button(p,'Confirm remove'));
    await account(p,work).waitFor({state:'detached'});
    assert.ok(!(await readDb(p)).providerAccounts.some(a=>a.id===record.id));
    assert.equal((await readDb(p)).minions.find(m=>m.name==='Bramble').providerAccountId,null);
    await closeProviders(p);
    await check();
  } catch (err) {
    console.error((await p.locator('body').ariaSnapshot()).split('\n').filter(l=>!l.includes('Teammate')).slice(-45).join('\n'));
    throw err;
  } finally { await p.context().close(); }
}
try {
  for (const [w,h] of [[760,520],[1100,720]]) for(const theme of ['dark','light']) {
    await journey(theme,w,h);
    console.log(w,theme,checks+' cumulative surface checks');
  }
  assert.deepEqual(errors,[]);
} finally { await closeBrowser(); }
