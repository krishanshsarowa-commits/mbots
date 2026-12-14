// Run after npm run build. Exercise the release frontend using its offline adapter.
// --baseline checks the original B.02 flow without requiring expressive faces.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { button, capture, closeBrowser, dbKey, errors, failedSend, fixture, openPage, paint, seed, textBox } from '../desktop-fixture.mjs';

const baseline = process.argv.includes('--baseline');
const mono = process.argv.includes('--mono');
const root = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(root, 'captures');
if (capture && !baseline) mkdirSync(shots, { recursive: true });
const row = (p, name) => p.locator('[data-minion-item]').filter({ has: p.getByText(name, { exact: true }) });
const pin = (p, name) => p.getByRole('region', { name: /pinned/i }).getByText(name, { exact: true }).locator('..');
const message = p => textBox(p, 'Message Bramble');
const db = p => p.evaluate(key => JSON.parse(localStorage.getItem(key)), dbKey);
const click = locator => locator.evaluate(el => {
  if (el.disabled) throw Error(el.innerText + ' disabled');
  el.click();
});

async function captureView(p, name) {
  assert.deepEqual(errors, []);
  if (!capture || baseline) return;
  await p.screenshot({ path: path.join(shots, (mono ? 'mono-' : '') + name + '.png') });
}

async function start(p, count, pending) {
  await seed(p, count, pending);
  // Seed one disposable connector, with no real credentials or network.
  await p.evaluate(key => {
    const state = JSON.parse(localStorage.getItem(key));
    state.connectedApps.push({
      id: 'test-mail', kind: 'composio', slug: 'gmail', name: 'Gmail', iconKey: 'gmail',
      category: 'email', status: 'connected', tools: [], configJson: '{}',
      lastTestedAt: null, lastError: null, createdAt: Date.now(), updatedAt: Date.now()
    });
    state.minionAppPermissions.push({
      minionId: 'bot-0', appId: 'test-mail', accessMode: 'ask_to_act', updatedAt: Date.now()
    });
    localStorage.setItem(key, JSON.stringify(state));
  }, dbKey);
  await p.reload();
  await message(p).waitFor();
  await paint(p);
  if (mono) {
    await chooseSetting(p, 'Mono');
    assert.equal(await p.locator('html').getAttribute('data-avatar-palette'), 'mono');
  }
}

async function chooseSetting(p, name) {
  const settings = button(p,/profile and theme|^(open )?settings$/i).first();
  await settings.click();
  const pick = p.getByRole('menuitemradio', { name, exact:true });
  await pick.waitFor();
  await pick.press('Enter');
  await p.getByRole('menu').waitFor({state:'hidden'});
  assert.ok(await settings.evaluate(el=>el===document.activeElement));
}

async function expectFace(p, name, expected) {
  if (baseline) return;
  // Both the pinned and team representations must agree on the same live bot.
  const targets = [row(p, name)];
  if (['Bramble', 'Cobalt', 'Mochi'].includes(name)) targets.push(pin(p, name));
  for (const el of targets) {
    const states = await el.locator('[data-expression]').evaluateAll(list => list.map(node => node.dataset.expression));
    assert.deepEqual(states, [expected], name + ' in ' + el + ' should be ' + expected);
  }
  if (expected === 'waiting') {
    const labels = p.locator('[data-minion-item] [data-bot-status="waiting"], [data-channel-item] [data-bot-status="waiting"]');
    assert.ok(await labels.count());
    assert.ok(await labels.evaluateAll(list => list.every(label => {
      const text = label.lastElementChild;
      return text.innerText === 'Waiting for approval' && text.scrollWidth <= text.clientWidth + 1 &&
        label.getBoundingClientRect().right <= label.parentElement.getBoundingClientRect().right + 1;
    })), 'Clipped approval status');
  }
}

async function clockFlow(p, tag) {
  const now = Date.now();
  await p.clock.install({ time: now });
  await start(p, 50, false);
  const saved = (await db(p)).minions.map(bot => [bot.id, bot.characterId, bot.paletteId]);
  assert.equal(saved.length, 50);
  assert.equal(saved[0][1], saved[3][1]);
  await p.clock.pauseAt(new Date(now + 60000));
  const advance = ms => p.clock.runFor(ms);
  const send = async prompt => {
    await message(p).fill(prompt);
    await click(button(p, 'Send message'));
    await button(p, 'Stop generating').waitFor();
  };

  await expectFace(p, 'Bramble', 'idle');
  await captureView(p, 'resting-' + tag);
  await send('Prepare a short list of priorities for Northstar Studio');
  await advance(40); // The adapter emits a thinking event at 30 ms.
  await expectFace(p, 'Bramble', 'thinking');
  await captureView(p, 'thinking-' + tag);
  await expectFace(p, 'Teammate 4', 'idle');
  await advance(55); // Reply text follows at 60 ms.
  await expectFace(p, 'Bramble', 'working');
  if (!baseline) assert.equal(await p.getByText('Thinking…',{exact:true}).count(),0);
  await expectFace(p, 'Teammate 4', 'idle');
  await captureView(p, 'working-' + tag);
  await click(button(p, 'Stop generating'));
  await advance(400);
  assert.equal((await db(p)).messagesByThreadId['main-0'].at(-1).status, 'stopped');
  await expectFace(p, 'Bramble', 'idle');
  await captureView(p, 'stopped-' + tag);

  await send('Send a follow-up email to Northstar Studio');
  await advance(80);
  const request = p.locator('[data-approval-card][data-approval-status="pending"]');
  await request.waitFor();
  await expectFace(p, 'Bramble', 'waiting');
  await click(button(request, 'Decline'));
  await textBox(request, /optional note/i).fill('Add the installation date.');
  await click(button(request, /confirm decline/i));
  await advance(80);
  const declined = await db(p);
  assert.equal(declined.actionApprovals.at(-1).status, 'declined');
  // The adapter confirms the assistant replied, even though the send was declined.
  assert.equal(declined.messagesByThreadId['main-0'].at(-1).status, 'completed');
  await expectFace(p, 'Bramble', 'idle');
  await advance(300);
  await expectFace(p, 'Bramble', 'idle');

  await send('Summarise our priorities for Thursday');
  await advance(240);
  const finished = (await db(p)).messagesByThreadId['main-0'].at(-1);
  assert.equal(finished.status, 'completed');
  await expectFace(p, 'Bramble', 'success');
  await captureView(p, 'completed-' + tag);
  const elapsed = () => p.evaluate(end => Date.now() - end, finished.completedAt);
  await advance(1999 - await elapsed());
  await expectFace(p, 'Bramble', 'success');
  await advance(2);
  await expectFace(p, 'Bramble', 'idle');
  await p.clock.fastForward(900000 - await elapsed() - 1);
  await expectFace(p, 'Bramble', 'idle');
  await advance(2);
  await expectFace(p, 'Bramble', 'sleeping');
  await captureView(p, 'sleeping-' + tag);
  await send('Send the updated Northstar email');
  await advance(80);
  await request.waitFor();
  await expectFace(p, 'Bramble', 'waiting');
  await expectFace(p, 'Teammate 4', 'sleeping');
  await captureView(p, 'wake-' + tag);
  await p.clock.resume();
  await p.reload();
  await message(p).waitFor();
  await paint(p);
  await expectFace(p, 'Bramble', 'waiting');
  await expectFace(p, 'Teammate 4', 'idle');
  assert.deepEqual((await db(p)).minions.map(bot => [bot.id, bot.characterId, bot.paletteId]), saved);
  assert.deepEqual(errors, []);
}

async function pendingFlow(p, tag) {
  await start(p, 50, true);
  await expectFace(p, 'Bramble', 'waiting');
  await pin(p, 'Cobalt').click();
  await textBox(p, 'Message Cobalt').fill('Prepare our Q4 launch plan');
  await button(p, 'Send message').click();
  await p.getByText(/2\/2 completed/i).first().waitFor();
  await button(p, 'Send message').waitFor();
  await expectFace(p, 'Bramble', 'waiting');
  await expectFace(p, 'Cobalt', 'success');
  await captureView(p, 'concurrent-' + tag);
  await button(p, /open morning briefing/i).first().click();
  const first = p.locator('[data-approval-card="quote"]');
  await button(first, 'Decline').click();
  await button(first, /confirm decline/i).click();
  await p.locator('[data-approval-card="quote"][data-approval-status="declined"]').waitFor();
  await expectFace(p, 'Bramble', 'waiting');
  const second = p.locator('[data-approval-card="team-note"]');
  await button(second, /review in chat/i).click();
  await textBox(p, 'Message #Team HQ').waitFor();
  await button(second, 'Decline').click();
  await button(second, /confirm decline/i).click();
  await p.locator('[data-approval-card="team-note"][data-approval-status="declined"]').waitFor();
  await expectFace(p, 'Bramble', 'idle');
  assert.deepEqual((await db(p)).actionApprovals.map(card => card.status), ['declined', 'declined']);
  await captureView(p, 'declined-' + tag);
}

async function failureFlow(p, tag) {
  await start(p, 50, true);
  await button(p, /open morning briefing/i).first().click();
  const quote = p.locator('[data-approval-card="quote"]');
  await button(quote, 'Approve & run').click();
  await quote.getByText(/could not deliver this email/).waitFor();
  await p.waitForFunction(() => window.__lateApprovalDelivered);
  await paint(p);
  assert.equal(await quote.getAttribute('data-approval-status'), 'error');
  await expectFace(p, 'Bramble', 'waiting'); // Another, unrelated request is still open.
  const other = p.locator('[data-approval-card="team-note"]');
  await button(other, 'Decline').click();
  await button(other, /confirm decline/i).click();
  await p.locator('[data-approval-card="team-note"][data-approval-status="declined"]').waitFor();
  await button(quote, /review in chat/i).click();
  await message(p).waitFor();
  await quote.getByText(/could not deliver this email/).waitFor();
  await expectFace(p, 'Bramble', 'error');
  const dismiss = button(p,'Dismiss notification');
  await dismiss.evaluateAll(buttons=>buttons.forEach(el=>el.click()));
  await quote.evaluate(el=>el.scrollIntoView({block:'end'}));
  await paint(p);
  await captureView(p, 'failure-' + tag);

  if (!baseline) {
    await button(quote, 'Dismiss alert').click();
    await expectFace(p, 'Bramble', 'idle');
    await quote.getByText(/could not deliver this email/).waitFor();
  }

  // A fresh request must go through approval again and keep the failed record.
  await message(p).fill('Please retry the Northstar email using the same draft.');
  await button(p, 'Send message').click();
  const retry = p.locator('[data-approval-card][data-approval-status="pending"]');
  await retry.waitFor();
  const [original,, next] = (await db(p)).actionApprovals;
  assert.notEqual(original.id, next.id);
  assert.equal(next.status, 'pending');
  assert.deepEqual(next.summaryFields, original.summaryFields);
  await expectFace(p, 'Bramble', 'waiting');
  await button(retry, 'Approve & run').click();
  await p.locator('[data-approval-status="completed"]').waitFor();
  await expectFace(p, 'Bramble', 'success');
  assert.equal(await quote.getAttribute('data-approval-status'), 'error');
  assert.deepEqual((await db(p)).actionApprovals.map(card => card.status), ['error','declined','completed']);
  await p.locator('[data-approval-status="completed"]').evaluate(el=>el.scrollIntoView({block:'end'}));
  await dismiss.evaluateAll(buttons=>buttons.forEach(el=>el.click()));
  await paint(p);
  await captureView(p, 'retry-' + tag);
}

async function disconnectedFlow(p, tag) {
  const time = Date.now();
  await p.clock.install({time});
  await start(p,50,false);
  await p.getByText('Setup needed',{exact:true}).first().waitFor();
  await p.clock.pauseAt(new Date(time+60000));
  await p.clock.fastForward(1800000);
  await expectFace(p,'Bramble','idle');
  assert.equal(await p.locator('[data-expression="sleeping"]').count(),0);
  await captureView(p,'setup-' + tag);
}

try {
  const sizes = process.argv.includes('--quick') ? [[760,520]] : [[1100,720],[760,520]];
  for (const [width,height] of sizes) {
    for (const theme of (process.argv.includes('--quick') ? ['dark'] : ['light','dark'])) {
      for (const flow of (fixture ? [disconnectedFlow] : failedSend ? [failureFlow] : [clockFlow,pendingFlow])) {
        const p = await openPage(width, height, theme);
        try {
          await flow(p, theme + '-' + width);
          console.log(flow.name, theme, width, baseline ? 'B.02 fixture verified' : 'passed');
        } finally {
          await p.close();
        }
      }
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await closeBrowser();
}
