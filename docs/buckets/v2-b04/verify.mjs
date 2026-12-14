// Run after npm run build. All accounts, messages and connection results are offline fixtures.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { button, capture, closeBrowser, dbKey, errors, openPage, paint, seed, textBox } from '../desktop-fixture.mjs';

const shots = path.join(path.dirname(fileURLToPath(import.meta.url)), 'captures');
const state = p => p.evaluate(key=>JSON.parse(localStorage.getItem(key)),dbKey);
const rail = p => button(p,/^(open )?(connected )?apps( — Open Connected Apps)?$/i).first();
const workspace = p => p.getByRole('main',{name:/connected apps/i});
const modal = p => p.getByRole('dialog').last();
const goBriefing = p => button(p,/open morning briefing/i).first().click();
const card = (p,id) => p.locator('[data-approval-card="'+id+'"]');
const mode = (db,appId,bot='bot-0') =>
  db.minionAppPermissions.find(r=>r.appId===appId && r.minionId===bot)?.accessMode ?? 'off';
const completed = db => db.actionApprovals.filter(a=>a.status==='completed');
const expectFocus = async loc => {
  await paint(loc.page());
  assert.ok(await loc.evaluate(el=>document.activeElement===el),'Focus did not return to '+loc);
};
const focusViaKeys = async loc => {
  await loc.focus();
  await loc.press('Enter');
};
const draft = 'Keep this unsent note for Northstar Studio.';
const testKey = 'demo_offline_MB04_9812';
const longName = 'Northstar Studio Operations · Supplier inventory and price sheet review';
let surfaces=0;

async function check(p,name) {
  const toast = button(p,'Dismiss notification');
  while (await toast.count()) await toast.first().click();
  await paint(p);
  const issues=await p.evaluate(secret=>{
    const problems=[];
    if (document.body.innerText.includes(secret) || Object.values(localStorage).some(v=>v.includes(secret)))
      problems.push('Unmasked fixture credential');
    if (document.documentElement.scrollWidth>innerWidth+1 || document.documentElement.scrollHeight>innerHeight+1)
      problems.push('Page overflow');
    for (const el of document.querySelectorAll('main, nav, aside, [role=dialog], button, [role=group], [role=radiogroup]')) {
      if (!el.checkVisibility({visibilityProperty:true}) || !el.clientWidth) continue;
      const label=el.getAttribute('aria-label') || el.title || el.innerText || el.getAttribute('aria-labelledby');
      if (el.matches('button') && !label?.trim()) problems.push('Unnamed button');
      if (el.scrollWidth>el.clientWidth+2 && getComputedStyle(el).overflowX!=='auto')
        problems.push('Horizontal clipping on '+(label||el.tagName).slice(0,55));
      if (el.matches('main, nav, [role=dialog]')) {
        const r=el.getBoundingClientRect();
        if (r.left< -1 || r.top< -1 || r.right>innerWidth+1 || r.bottom>innerHeight+1)
          problems.push(el.tagName+' outside viewport');
      }
    }
    return problems;
  },testKey);
  if (name && capture) await p.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'});
  assert.deepEqual(issues,[],name);
  assert.deepEqual(errors,[]);
  surfaces++;
}

async function openApps(p) {
  await p.mouse.move(0,0);
  await focusViaKeys(rail(p));
  await workspace(p).waitFor();
  assert.equal(await rail(p).getAttribute('aria-current'),'page');
  assert.equal(await p.getByRole('dialog').count(),0);
}

async function closeApps(p) {
  await p.keyboard.press('Escape');
  await workspace(p).waitFor({state:'hidden'});
  await expectFocus(rail(p));
}

async function reviewData(p) {
  await seed(p,50,true);
  await p.evaluate(key=>{
    const db=JSON.parse(localStorage.getItem(key));
    const gmail=db.connectedApps[0];
    db.composioMaskedKey='demo••••9812';
    db.connectedApps.push(
      {...gmail,id:'chat',name:'Slack',slug:'slack',iconKey:'message',category:'messaging',
        tools:[],status:'needs_auth',lastError:'Sign in again to continue.'},
      {...gmail,id:'payments',name:'Stripe',slug:'stripe',iconKey:'credit-card',category:'payments',
        tools:[{name:'stripe_get_balance',title:'Get Balance',description:'Look up balance',riskLevel:'read'}]},
      {...gmail,id:'db',kind:'mcp_stdio',name:'Local SQLite',slug:'local-sqlite',category:'custom',
        iconKey:'terminal',tools:[],configJson:JSON.stringify({command:'example-sqlite',args:[]})},
      {...gmail,id:'erp',kind:'mcp_http',name:'Northstar ERP',slug:'northstar-erp',category:'custom',
        iconKey:'plug',tools:[],configJson:JSON.stringify({url:'https://erp.example/mcp'})}
    );
    for (const [minionId,appId] of [['bot-1','payments'],['bot-2','payments'],['bot-2','db']]) {
      db.minionAppPermissions.push({minionId,appId,accessMode:'read_only',updatedAt:Date.now()});
    }
    localStorage.setItem(key,JSON.stringify(db));
  },dbKey);
  await p.reload();
  await button(p,/^Bramble(, needs approval)?$/i).first().click();
  await card(p,'quote').waitFor();
  await textBox(p,'Message Bramble').fill(draft);
}

async function permissions(p) {
  await button(workspace(p),/permissions.*gmail|gmail.*permissions/i).first().click();
  await modal(p).getByText('Bramble',{exact:true}).first().waitFor();
}

async function layout(p) {
  await reviewData(p);
  await openApps(p);
  const view=workspace(p);
  const groups=p.getByRole('region',{name:'Integration groups'});
  for (const [name,count] of [['Connected',3],['Available',5],['Custom',2],['All integrations',10]]) {
    const group=button(groups,new RegExp('^'+name+' '+count+'\\b'));
    await group.click();
    assert.equal(await group.getAttribute('aria-pressed'),'true');
    assert.equal(await view.locator('article').count(),count);
  }
  await button(view,'Hide app groups').click();
  assert.equal(await groups.isVisible(),false);
  await button(view,'Show app groups').click();
  await groups.waitFor();
  const failures=[];
  for (const [width,height] of [[760,520],[899,520],[900,520],[980,520],[1024,720],[1100,720],[1280,720]]) {
    await p.setViewportSize({width,height});
    await paint(p);
    const issues=await p.evaluate(()=>{
      const rows=Array.from(document.querySelectorAll('main article'));
      const problems=[];
      const columns=new Set(rows.map(el=>el.getBoundingClientRect().left)).size;
      if ((innerWidth===760 && columns!==1) || (innerWidth===1100 && columns!==2)) problems.push('Unexpected columns '+columns);
      if (document.documentElement.scrollHeight>innerHeight+1) problems.push('Page scrolls outside app list');
      for (const el of document.querySelectorAll('article .truncate, article button, article .shrink-0')) {
        if (el.scrollWidth>el.clientWidth+1) problems.push(el.textContent.trim()+' clipped');
      }
      return problems;
    });
    if (issues.length) failures.push({width,issues});
  }
  assert.deepEqual(failures,[]);
  await closeApps(p);
}

async function changeAccess(p,level) {
  const bot = modal(p).getByRole('group',{name:'Gmail access for Bramble'});
  await focusViaKeys(button(bot,level));
  await bot.getByRole('button',{name:level,exact:true,pressed:true}).waitFor();
  const db=await state(p);
  const id=db.connectedApps.find(a=>a.kind==='composio' && a.slug==='gmail').id;
  assert.equal(mode(db,id),{'Can act':'ask_to_act','Read only':'read_only','Off':'off'}[level]);
  await button(modal(p),'Done').click();
  await modal(p).waitFor({state:'hidden'});
}

async function blocked(request) {
  const approve=button(request,/approve &/i);
  await approve.waitFor();
  assert.equal(await approve.isEnabled(),false);
  assert.equal(await button(request,'Decline').isEnabled(),true);
  await request.getByText(/read.only|permission|access|disconnected/i).first().waitFor();
}

async function decline(request) {
  await button(request,'Decline').click();
  await button(request,/confirm decline/i).click();
  await request.getByText('Declined',{exact:true}).waitFor();
}

async function northstar(p,tag) {
  await reviewData(p);
  await openApps(p);
  const view=workspace(p);
  await view.getByText(/needs attention/i).first().waitFor();
  await check(p,'apps-'+tag);
  const search=p.getByPlaceholder(/search apps/i);
  await search.fill('  NorTHStar  ');
  assert.equal(await view.getByText('Northstar ERP',{exact:true}).count(),1);
  await search.fill('erp.example');
  assert.equal(await view.getByText('Northstar ERP',{exact:true}).count(),0,'Private configuration leaked into search');
  await search.fill('');
  await permissions(p);
  await check(p,'permissions-'+tag);
  await changeAccess(p,'Read only');
  await closeApps(p);
  assert.equal(await textBox(p,'Message Bramble').inputValue(),draft);
  await blocked(card(p,'quote'));
  await check(p,'blocked-'+tag);
  await goBriefing(p);
  await blocked(card(p,'quote'));
  await blocked(card(p,'team-note'));
  await decline(card(p,'quote'));
  await button(card(p,'quote'),/review in chat/i).click();
  await card(p,'quote').getByText('Declined',{exact:true}).waitFor();
  assert.equal(await textBox(p,'Message Bramble').inputValue(),draft);
  assert.equal(completed(await state(p)).length,0);
  await openApps(p);
  await permissions(p);
  await changeAccess(p,'Can act');
  await closeApps(p);
  await goBriefing(p);
  assert.equal(await button(card(p,'team-note'),/approve &/i).isEnabled(),true);
  await decline(card(p,'team-note'));
  await button(card(p,'team-note'),/review in chat/i).click();
  await textBox(p,'Message #Team HQ').waitFor();
  assert.equal(completed(await state(p)).length,0);
  await button(p,/^Bramble$/i).first().click();
  await textBox(p,'Message Bramble').fill('Send the revised Northstar follow-up email.');
  await button(p,'Send message').click();
  const fresh=p.locator('[data-approval-card][data-approval-status="pending"]');
  await fresh.waitFor();
  assert.equal(await fresh.count(),1);
  const freshId=await fresh.getAttribute('data-approval-card');
  assert.ok(!['quote','team-note'].includes(freshId));
  await button(fresh,/approve &/i).click();
  await card(p,freshId).getByText('Approved & completed').waitFor();
  assert.deepEqual(completed(await state(p)).map(a=>a.id),[freshId]);
  await p.reload();
  await textBox(p,'Message Bramble').waitFor();
  assert.equal(mode(await state(p),'test-mail'),'ask_to_act');
  assert.equal(completed(await state(p)).length,1);
}

async function connections(p,tag) {
  await reviewData(p);
  await openApps(p);
  const view=workspace(p);
  await button(view,/reconnect.*slack|slack.*reconnect/i).first().click();
  await button(modal(p),'Reconnect').click();
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).connectedApps
    .some(a=>a.id==='chat' && a.status==='connected'), dbKey);
  if (await modal(p).count()) await p.keyboard.press('Escape');
  assert.equal((await state(p)).connectedApps.filter(a=>a.slug==='slack').length,1);
  await button(view,/add custom/i).click();
  await modal(p).getByLabel('App name').fill(longName);
  await modal(p).getByLabel(/server url/i).fill('https://stock.example/mcp');
  await check(p,'custom-'+tag);
  await button(modal(p),/connect & discover tools/i).click();
  await p.waitForFunction(([key,name])=>JSON.parse(localStorage.getItem(key)).connectedApps.some(a=>a.name===name),[dbKey,longName]);
  if (await modal(p).count()) await p.keyboard.press('Escape');
  await p.reload();
  await textBox(p,'Message Bramble').waitFor();
  await openApps(p);
  const apps=(await state(p)).connectedApps;
  assert.equal(apps.find(a=>a.name===longName).kind,'mcp_http');
  assert.equal(apps.find(a=>a.id==='chat').status,'connected');
  await p.getByPlaceholder(/search apps/i).fill('supplier inventory');
  await view.getByText(longName,{exact:true}).first().waitFor();
  await check(p,'search-'+tag);
  await p.getByPlaceholder(/search apps/i).fill('');
  await permissions(p);
  await button(modal(p),/disconnect/i).click();
  await modal(p).getByText(/Bramble/).first().waitFor();
  await check(p,'disconnect-'+tag);
  await button(modal(p),/cancel/i).click();
  assert.equal(mode(await state(p),'test-mail'),'ask_to_act');
  await button(modal(p),/disconnect/i).click();
  await button(modal(p),/confirm disconnect|disconnect gmail/i).click();
  await p.waitForFunction(key=>!JSON.parse(localStorage.getItem(key)).connectedApps.some(a=>a.id==='test-mail'),dbKey);
  assert.equal(mode(await state(p),'test-mail'),'off');
  assert.equal(mode(await state(p),'payments','bot-1'),'read_only');
  await button(view,/connect gmail/i).first().click();
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).connectedApps.some(a=>a.slug==='gmail'),dbKey);
  const reconnected=await state(p);
  const gmail=reconnected.connectedApps.find(a=>a.slug==='gmail');
  assert.notEqual(gmail.id,'test-mail');
  assert.equal(reconnected.minionAppPermissions.filter(r=>r.appId===gmail.id).length,0);
  if (await modal(p).count()) await p.keyboard.press('Escape');
  await closeApps(p);
  await goBriefing(p);
  await blocked(card(p,'quote'));
  assert.equal(completed(await state(p)).length,0);
}

async function setup(p,tag) {
  await seed(p,50);
  const composer=textBox(p,'Message Bramble');
  await composer.fill(draft);
  await openApps(p);
  assert.equal(await button(workspace(p),/connect gmail/i).first().isEnabled(),false);
  await p.getByLabel(/composio api key/i).fill(testKey);
  await button(p,/save & verify/i).click();
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).composioMaskedKey==='demo••••9812',dbKey);
  if (await modal(p).count()) await p.keyboard.press('Escape');
  if (!(await state(p)).connectedApps.length) await button(workspace(p),/connect gmail/i).first().click();
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).connectedApps.some(a=>a.slug==='gmail'),dbKey);
  if (await modal(p).count()) await p.keyboard.press('Escape');
  const db=await state(p);
  assert.equal(db.minionAppPermissions.length,0);
  await permissions(p);
  await changeAccess(p,'Read only');
  await closeApps(p);
  assert.equal(await composer.inputValue(),draft);
  await button(p,'Open Bramble profile').click();
  await p.getByRole('tab',{name:/apps/i}).click();
  const manage=button(p,/manage connected apps/i);
  await manage.waitFor();
  const saved=p.getByRole('group',{name:'Gmail access for Bramble'})
    .getByRole('button',{name:'Read only',pressed:true});
  await saved.waitFor();
  await paint(p);
  assert.ok(await saved.evaluate(el=>{
    const {top,bottom} = el.getBoundingClientRect();
    return top>=0 && bottom<=innerHeight;
  }),'Profile must reveal the saved access level');
  await check(p,'profile-'+tag);
  await focusViaKeys(manage);
  await modal(p).waitFor();
  await p.keyboard.press('Escape');
  await expectFocus(manage);
  await button(p,/back to chat/i).click();
  assert.equal(await composer.inputValue(),draft);
  await composer.fill('Send Northstar a follow-up email.');
  await button(p,'Send message').click();
  await p.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).messagesByThreadId['main-0']
    .some(m=>m.role==='assistant' && m.status==='completed'),dbKey);
  assert.equal((await state(p)).actionApprovals.length,0);
  await check(p);
}

try {
  if (capture) mkdirSync(shots,{recursive:true});
  const sample=await openPage(760,520);
  try {
    await layout(sample);
    console.log('Seven layout widths and all filters passed');
  } finally {
    await sample.close();
  }
  for (const [width,height] of [[1100,720],[760,520]]) {
    for (const theme of ['dark','light']) {
      const tag=theme+'-'+width;
      for (const flow of [northstar,connections,setup]) {
        const p=await openPage(width,height,theme);
        try {
          await flow(p,tag);
          console.log(flow.name,tag,'OK');
        } catch (error) {
          console.error(flow.name,tag,errors, (await p.locator('body').ariaSnapshot()).slice(-2800));
          throw error;
        } finally {
          await p.close();
        }
      }
    }
  }
  assert.deepEqual(errors,[]);
  console.log(surfaces,'surfaces checked');
} finally {
  await closeBrowser();
}
