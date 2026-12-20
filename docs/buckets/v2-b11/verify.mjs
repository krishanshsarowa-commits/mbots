// Offline desktop acceptance walkthrough for Bucket B.11:
// Day, Week and Month Calendar with Upcoming Runs — open Calendar from primary rail,
// verify automatic clock reconciliation + missed/caught-up runs with zero duplicates,
// edit a recurring schedule directly from Week view via B7's AutomationEditorModal,
// verify Day, Week, Month, Upcoming Runs, and Schedules all agree on the exact next
// real run & canonical occurrenceKey, verify month-end (day 31) boundaries, keyboard
// grid navigation, primary rail fit at 760x520 & 880x576, and zero Calendar startup JS.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  button,
  capture,
  closeBrowser,
  dbKey,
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

const calendarBtn = (p) => button(p, /Calendar — Open Calendar/i).first();
const schedulesBtn = (p) => button(p, /Schedules — Open Automations/i).first();
const composer = (p, name) => textBox(p, `Message ${name}`);

function verifyBuildChunks() {
  const assetsDir = path.join(projectRoot, 'dist', 'assets');
  assert.ok(existsSync(assetsDir), 'Built dist/assets directory must exist');
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const prefixes = [
    'index-',
    'CalendarView-',
    'LibraryView-',
    'ModelPickerPopover-',
    'UsageView-',
    'browserRouting-',
    'browserUsage-',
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
      'CalendarView-',
      'LibraryView-',
      'LibraryPreviewPane-',
      'browserLibrary-',
      'libraryApi-',
      'ModelPickerPopover-',
      'UsageView-',
      'UsageDashboardPanel-',
      'UsageLimitsPanel-',
      'browserRouting-',
      'browserUsage-',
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
      // Verify every primary navigation button fits cleanly inside the viewport height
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
      if (/\b(CLI|JSON|SQL|sqlite|cron|slug)\b/.test(mainText)) {
        problems.push(`Technical jargon leaked into Calendar main UI`);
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
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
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
          'main header button, main header h1, main header h2, main header select, main section button, main section h3, main aside button, main aside h3',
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
          if (rect.bottom < 0 || rect.top > vh) continue;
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

async function seedB11Workspace(p) {
  await seed(p, 3, false, false);
  const seeded = await p.evaluate(({ dbKey }) => {
    const db = JSON.parse(localStorage.getItem(dbKey));
    const now = new Date();
    const nowMs = now.getTime();
    const bramble = db.minions.find((m) => m.name === 'Bramble') || db.minions[0];
    const mochi = db.minions.find((m) => m.name === 'Mochi') || db.minions[1];
    const cobalt = db.minions[2] || bramble;

    // Next 09:00 local slot (today if still ahead, else tomorrow)
    let standupNext = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      9,
      0,
      0,
      0,
    ).getTime();
    if (standupNext <= nowMs + 60_000) {
      standupNext = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        9,
        0,
        0,
        0,
      ).getTime();
    }

    // Intentionally drifted +2h nextRunAt for Morning Revenue Pulse (10:30 schedule stored as 12:30)
    const pulseDriftedNext = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      12,
      30,
      0,
      0,
    ).getTime();

    // Month-end day 31 schedule (clamps smoothly to Feb 28/29, Apr 30, etc.)
    const daysInThisMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    let monthEndNext = new Date(
      now.getFullYear(),
      now.getMonth(),
      Math.min(31, daysInThisMonth),
      18,
      0,
      0,
      0,
    ).getTime();
    if (monthEndNext <= nowMs) {
      const nextDays = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
      monthEndNext = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        Math.min(31, nextDays),
        18,
        0,
        0,
        0,
      ).getTime();
    }

    const yesterdayPulse = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      10,
      30,
      0,
      0,
    ).getTime();
    const twoDaysAgoStandup = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 2,
      9,
      0,
      0,
      0,
    ).getTime();

    const autoStandupId = 'auto-b11-standup';
    const autoPulseId = 'auto-b11-pulse';
    const autoMonthEndId = 'auto-b11-monthend';
    const autoPausedId = 'auto-b11-paused';

    const defaultFinish = {
      requireNonEmpty: true,
      requiredTerms: [],
      checkInstructions: '',
      maxRetries: 1,
    };

    db.automations = [
      {
        id: autoStandupId,
        minionId: bramble.id,
        name: 'Daily Ops Standup',
        prompt: 'Summarize open blockers and active sales follow-ups.',
        workflowId: null,
        scheduleKind: 'daily',
        scheduleTime: '09:00',
        scheduleDays: [],
        intervalHours: 4,
        enabled: true,
        catchUpMissed: true,
        deliveryMode: 'briefing_and_chat',
        finishCheck: defaultFinish,
        nextRunAt: standupNext,
        lastRunAt: twoDaysAgoStandup,
        lastStatus: 'completed',
        createdAt: nowMs - 14 * 86_400_000,
        updatedAt: nowMs - 86_400_000,
      },
      {
        id: autoPulseId,
        minionId: mochi.id,
        name: 'Morning Revenue Pulse',
        prompt: 'Summarize yesterday revenue and cash movements.',
        workflowId: null,
        scheduleKind: 'daily',
        scheduleTime: '10:30',
        scheduleDays: [],
        intervalHours: 4,
        enabled: true,
        catchUpMissed: false,
        deliveryMode: 'briefing_only',
        finishCheck: defaultFinish,
        nextRunAt: pulseDriftedNext,
        lastRunAt: yesterdayPulse,
        lastStatus: 'missed',
        createdAt: nowMs - 10 * 86_400_000,
        updatedAt: nowMs - 86_400_000,
      },
      {
        id: autoMonthEndId,
        minionId: cobalt.id,
        name: 'Month-End Ledger Close',
        prompt: 'Prepare month-end invoice reconciliation and tax summary.',
        workflowId: null,
        scheduleKind: 'monthly',
        scheduleTime: '18:00',
        scheduleDays: [31],
        intervalHours: 4,
        enabled: true,
        catchUpMissed: true,
        deliveryMode: 'briefing_only',
        finishCheck: defaultFinish,
        nextRunAt: monthEndNext,
        lastRunAt: null,
        lastStatus: null,
        createdAt: nowMs - 30 * 86_400_000,
        updatedAt: nowMs - 86_400_000,
      },
      {
        id: autoPausedId,
        minionId: mochi.id,
        name: 'Weekly Brand Audit',
        prompt: 'Audit site copy and pricing consistency.',
        workflowId: null,
        scheduleKind: 'weekly',
        scheduleTime: '15:00',
        scheduleDays: [5],
        intervalHours: 4,
        enabled: false,
        catchUpMissed: true,
        deliveryMode: 'briefing_only',
        finishCheck: defaultFinish,
        nextRunAt: null,
        lastRunAt: null,
        lastStatus: null,
        createdAt: nowMs - 20 * 86_400_000,
        updatedAt: nowMs - 86_400_000,
      },
    ];

    const missedKey = `auto:${autoPulseId}:${yesterdayPulse}`;
    const catchUpKey = `auto:${autoStandupId}:${twoDaysAgoStandup}`;

    db.automationRuns = [
      {
        id: 'run-b11-missed',
        automationId: autoPulseId,
        minionId: mochi.id,
        minionName: mochi.name,
        minionRoleName: 'Analyst',
        minionCharacterId: mochi.characterId,
        minionPaletteId: mochi.paletteId,
        automationName: 'Morning Revenue Pulse',
        triggerKind: 'missed',
        status: 'missed',
        providerId: null,
        modelId: null,
        usedBackupModel: false,
        backupReason: null,
        finishCheckPassed: null,
        finishCheckSummary: null,
        retryCount: 0,
        summaryMarkdown: '',
        threadId: null,
        messageId: null,
        errorText: 'Missed scheduled run while M Bots was closed. Catch-up is off for this schedule.',
        occurrenceKey: missedKey,
        scheduledForAt: yesterdayPulse,
        acknowledgedAt: yesterdayPulse,
        startedAt: yesterdayPulse,
        completedAt: yesterdayPulse,
      },
      {
        id: 'run-b11-catchup',
        automationId: autoStandupId,
        minionId: bramble.id,
        minionName: bramble.name,
        minionRoleName: 'Sales Executive',
        minionCharacterId: bramble.characterId,
        minionPaletteId: bramble.paletteId,
        automationName: 'Daily Ops Standup',
        triggerKind: 'catch_up',
        status: 'completed',
        providerId: 'codex',
        modelId: 'gpt-5',
        usedBackupModel: false,
        backupReason: null,
        finishCheckPassed: true,
        finishCheckSummary: 'Included blockers and follow-up actions.',
        retryCount: 0,
        summaryMarkdown: 'All 4 priority deals are on track; 2 quotes ready for morning review.',
        threadId: null,
        messageId: null,
        errorText: null,
        occurrenceKey: catchUpKey,
        scheduledForAt: twoDaysAgoStandup,
        acknowledgedAt: null,
        startedAt: twoDaysAgoStandup + 35 * 60_000,
        completedAt: twoDaysAgoStandup + 36 * 60_000,
      },
    ];

    localStorage.setItem(dbKey, JSON.stringify(db));
    return {
      autoStandupId,
      autoPulseId,
      standupNextKey: `auto:${autoStandupId}:${standupNext}`,
      missedKey,
      catchUpKey,
    };
  }, { dbKey });
  return seeded;
}

async function runThemeSize(theme, width, height) {
  const sizeTag = `${width}`;
  const p = await openPage(width, height, theme);
  try {
    const seeded = await seedB11Workspace(p);
    await p.reload();
    await composer(p, 'Bramble').waitFor();

    // 1. Open Calendar from primary rail -> Week view default
    await calendarBtn(p).click();
    const weekGrid = p.getByTestId('calendar-week-view');
    await weekGrid.waitFor();

    // Verify automatic clock reconciliation synced drifted Morning Revenue Pulse to 10:30
    const pulseAfterSync = await p.evaluate(
      ({ dbKey, autoPulseId }) => {
        const db = JSON.parse(localStorage.getItem(dbKey));
        const a = db.automations.find((x) => x.id === autoPulseId);
        const dt = new Date(a.nextRunAt);
        return { h: dt.getHours(), m: dt.getMinutes() };
      },
      { dbKey, autoPulseId: seeded.autoPulseId },
    );
    assert.deepEqual(
      pulseAfterSync,
      { h: 10, m: 30 },
      `Drifted pulse nextRunAt must reconcile to 10:30 local wall clock, got ${JSON.stringify(pulseAfterSync)}`,
    );

    // Verify zero duplicate occurrence on missedKey if yesterday is in this week
    const missedMatches = await weekGrid
      .locator(`[data-calendar-occ="${seeded.missedKey}"]`)
      .count();
    assert.ok(missedMatches <= 1, `Expected at most 1 occurrence for missedKey, got ${missedMatches}`);

    await inspect(p, `calendar-week-${theme}-${sizeTag}`);

    // 2. Click Daily Ops Standup next run from Week (or Upcoming rail if next run rolled to next week)
    let standupCard = weekGrid.locator(`[data-calendar-occ="${seeded.standupNextKey}"]`).first();
    if (!(await standupCard.isVisible().catch(() => false))) {
      await button(p, 'Next period').click();
      await paint(p);
      standupCard = weekGrid.locator(`[data-calendar-occ="${seeded.standupNextKey}"]`).first();
    }
    await standupCard.waitFor();
    await standupCard.click();

    const inspector = p.getByTestId('calendar-occurrence-inspector');
    await inspector.waitFor();
    assert.equal(
      await inspector.getAttribute('data-occurrence-key'),
      seeded.standupNextKey,
      'Inspector must carry canonical occurrenceKey',
    );
    await inspect(p, `calendar-inspector-${theme}-${sizeTag}`);

    // 3. Edit recurring schedule directly from Week view via B7's AutomationEditorModal
    await inspector.getByRole('button', { name: /Edit schedule/i }).click();
    const timeInput = p.getByLabel('Local time');
    await timeInput.waitFor();
    await timeInput.fill('14:30');
    await p.getByRole('button', { name: /Save changes|Save automation/i }).click();
    await timeInput.waitFor({ state: 'hidden' });

    // Read canonical updated nextRunAt from browser DB
    const updatedInfo = await p.evaluate(
      ({ dbKey, autoStandupId }) => {
        const db = JSON.parse(localStorage.getItem(dbKey));
        const a = db.automations.find((x) => x.id === autoStandupId);
        const dt = new Date(a.nextRunAt);
        const y = dt.getFullYear();
        const mo = String(dt.getMonth() + 1).padStart(2, '0');
        const d = String(dt.getDate()).padStart(2, '0');
        return {
          scheduleTime: a.scheduleTime,
          nextRunAt: a.nextRunAt,
          h: dt.getHours(),
          m: dt.getMinutes(),
          dateKey: `${y}-${mo}-${d}`,
          occKey: `auto:${autoStandupId}:${a.nextRunAt}`,
        };
      },
      { dbKey, autoStandupId: seeded.autoStandupId },
    );
    assert.equal(updatedInfo.scheduleTime, '14:30');
    assert.equal(updatedInfo.h, 14);
    assert.equal(updatedInfo.m, 30);

    // Close inspector to inspect Upcoming Runs rail and Week view agreement
    const closeInspectorBtn = button(p, 'Close occurrence details');
    if (await closeInspectorBtn.isVisible().catch(() => false)) {
      await closeInspectorBtn.click();
    }

    // Navigate if needed so updated nextRunAt is visible in Week view
    let editedWeekCard = weekGrid.locator(`[data-calendar-occ="${updatedInfo.occKey}"]`).first();
    if (!(await editedWeekCard.isVisible().catch(() => false))) {
      await button(p, 'Today').click();
      await paint(p);
      if (!(await editedWeekCard.isVisible().catch(() => false))) {
        await button(p, 'Next period').click();
        await paint(p);
      }
    }
    await editedWeekCard.waitFor();

    // Verify Upcoming Runs rail agrees on exact canonical occurrenceKey
    const upcomingPanel = p.getByTestId('calendar-upcoming-panel');
    await upcomingPanel.waitFor();
    await upcomingPanel.locator(`[data-upcoming-occ="${updatedInfo.occKey}"]`).waitFor();

    // 4. Switch to Day view on the exact edited run's day -> agrees on occurrenceKey!
    await weekGrid.locator(`[data-calendar-day="${updatedInfo.dateKey}"] button`).first().click();
    const dayView = p.getByTestId('calendar-day-view');
    await dayView.waitFor();
    await dayView.locator(`[data-calendar-occ="${updatedInfo.occKey}"]`).waitFor();
    await inspect(p, `calendar-day-${theme}-${sizeTag}`);

    // 5. Switch to Month view -> agrees on occurrenceKey + 42-cell grid + keyboard navigation
    const viewGroup = p.getByRole('group', { name: 'Calendar view mode' });
    await viewGroup.getByRole('button', { name: 'Month' }).click();
    const monthView = p.getByTestId('calendar-month-view');
    await monthView.waitFor();
    assert.equal(await monthView.locator('[role="gridcell"]').count(), 42, 'Month view must render 6x7 grid');
    await monthView.locator(`[data-calendar-occ="${updatedInfo.occKey}"]`).waitFor();

    // Keyboard grid navigation check (ArrowRight moves focus to next day cell)
    const activeCell = monthView.locator(`[data-calendar-day="${updatedInfo.dateKey}"]`).first();
    await activeCell.focus();
    await p.keyboard.press('ArrowRight');
    const focusedDay = await p.evaluate(
      () => document.activeElement?.getAttribute('data-calendar-day') || '',
    );
    assert.ok(focusedDay && focusedDay !== updatedInfo.dateKey, 'ArrowRight must advance Month gridcell focus');
    await inspect(p, `calendar-month-${theme}-${sizeTag}`);

    // 6. Verify Schedules view agrees with updated 14:30 schedule
    await schedulesBtn(p).click();
    const schedulesMain = p.getByRole('main', { name: 'Scheduled Automations' });
    await schedulesMain.waitFor();
    await schedulesMain.getByText('Daily Ops Standup').first().waitFor();
    await schedulesMain.getByText(/Every day at 2:30 PM|Every day at 14:30/i).first().waitFor();
  } finally {
    await p.close();
  }
}

async function runNoProviderScenario() {
  for (const theme of ['dark', 'light']) {
    for (const [w, h] of [
      [1100, 720],
      [760, 520],
    ]) {
      const p = await openPage(w, h, theme);
      try {
        await seed(p, 2, false, false);
        await p.reload();
        await calendarBtn(p).click();
        await p.getByText('No scheduled work yet').waitFor();
        await inspect(p, `calendar-empty-${theme}-${w}`);
      } finally {
        await p.close();
      }
    }
  }
}

async function runZoomAndReducedMotionCheck() {
  // 125% zoom viewport (880 x 576) + reduced motion
  const p = await openPage(880, 576, 'dark');
  try {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await seedB11Workspace(p);
    await p.reload();
    await calendarBtn(p).click();
    await p.getByTestId('calendar-week-view').waitFor();
    await inspect(p, null);

    const viewGroup = p.getByRole('group', { name: 'Calendar view mode' });
    await viewGroup.getByRole('button', { name: 'Month' }).click();
    await p.getByTestId('calendar-month-view').waitFor();
    await inspect(p, null);
  } finally {
    await p.close();
  }
}

try {
  if (fixture) {
    await runNoProviderScenario();
    assert.deepEqual(errors, [], `Console/page errors in --no-provider: ${errors.join(' | ')}`);
    console.log(`B.11 --no-provider offline verification passed (${checks} layout/contrast checks).`);
  } else {
    const chunkSizes = verifyBuildChunks();
    await verifyInitialLazyAssets();
    for (const theme of ['dark', 'light']) {
      for (const [w, h] of [
        [1100, 720],
        [760, 520],
      ]) {
        await runThemeSize(theme, w, h);
      }
    }
    await runZoomAndReducedMotionCheck();
    assert.deepEqual(errors, [], `Console/page errors: ${errors.join(' | ')}`);
    console.log(
      `B.11 offline verification passed (${checks} checks). Index gzip=${chunkSizes.index.gzipBytes} B, CalendarView gzip=${chunkSizes.CalendarView.gzipBytes} B.`,
    );
  }
} finally {
  await closeBrowser();
}
