// Pure local-wall-clock calendar projection & browser-preview mirror of src-tauri/src/scheduler.rs.
// Kept strictly lazy (imported only from CalendarView / calendarApi).
import type {
  Automation,
  BrowserRuntime,
  CalendarOccurrence,
  CalendarRangeSnapshot,
  CalendarViewMode,
  ScheduleKind,
} from './api';
import { formatScheduleSummary } from './scheduleFormat';

export function formatOccurrenceKey(automationId: string, scheduledForAt: number): string {
  return `auto:${automationId}:${scheduledForAt}`;
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

export function parseHhMm(raw: string | null | undefined): [number, number] {
  const [hRaw, mRaw] = (raw || '08:00').trim().split(':');
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
    return [h, m];
  }
  return [8, 0];
}

export function localDateKey(msOrDate: number | Date): string {
  const d = typeof msOrDate === 'number' ? new Date(msOrDate) : msOrDate;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateKey(key: string): Date {
  const [yRaw, mRaw, dRaw] = key.split('-');
  const y = Number(yRaw) || new Date().getFullYear();
  const m = (Number(mRaw) || 1) - 1;
  const d = Number(dRaw) || 1;
  return new Date(y, m, d, 0, 0, 0, 0);
}

export function addLocalDays(dateKey: string, deltaDays: number): string {
  const d = parseDateKey(dateKey);
  d.setDate(d.getDate() + deltaDays);
  return localDateKey(d);
}

export function addLocalMonths(dateKey: string, deltaMonths: number): string {
  const d = parseDateKey(dateKey);
  const targetDay = d.getDate();
  const baseMonthIndex = d.getMonth() + deltaMonths;
  const targetYear = d.getFullYear() + Math.floor(baseMonthIndex / 12);
  const targetMonth = ((baseMonthIndex % 12) + 12) % 12;
  const clamped = Math.min(targetDay, daysInMonth(targetYear, targetMonth + 1));
  return localDateKey(new Date(targetYear, targetMonth, clamped, 0, 0, 0, 0));
}

export function startOfWeekMonday(dateKey: string): Date {
  const d = parseDateKey(dateKey);
  const wd = d.getDay(); // 0=Sun..6=Sat
  const diff = wd === 0 ? -6 : 1 - wd;
  d.setDate(d.getDate() + diff);
  return d;
}

export function getRangeForView(
  viewMode: CalendarViewMode,
  anchorDateKey: string,
): { startMs: number; endMs: number; days: string[]; monthYear: { year: number; month: number } } {
  const anchor = parseDateKey(anchorDateKey);
  if (viewMode === 'day') {
    const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 0, 0, 0, 0);
    const end = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 23, 59, 59, 999);
    return {
      startMs: start.getTime(),
      endMs: end.getTime(),
      days: [localDateKey(start)],
      monthYear: { year: start.getFullYear(), month: start.getMonth() + 1 },
    };
  }
  if (viewMode === 'week') {
    const mon = startOfWeekMonday(anchorDateKey);
    const days: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const cur = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i, 0, 0, 0, 0);
      days.push(localDateKey(cur));
    }
    const sunEnd = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6, 23, 59, 59, 999);
    return {
      startMs: mon.getTime(),
      endMs: sunEnd.getTime(),
      days,
      monthYear: { year: anchor.getFullYear(), month: anchor.getMonth() + 1 },
    };
  }
  // Month: 6-row × 7-col grid starting on Monday of the week containing the 1st of the month.
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 0, 0, 0, 0);
  const gridStart = startOfWeekMonday(localDateKey(firstOfMonth));
  const days: string[] = [];
  for (let i = 0; i < 42; i += 1) {
    const cur = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i,
      0,
      0,
      0,
      0,
    );
    days.push(localDateKey(cur));
  }
  const gridEnd = new Date(
    gridStart.getFullYear(),
    gridStart.getMonth(),
    gridStart.getDate() + 41,
    23,
    59,
    59,
    999,
  );
  return {
    startMs: gridStart.getTime(),
    endMs: gridEnd.getTime(),
    days,
    monthYear: { year: anchor.getFullYear(), month: anchor.getMonth() + 1 },
  };
}

/**
 * Resolves a local wall-clock `(year, month1..12, day, hour, minute)` to `{ ms, clockAdjusted }`.
 * Mirrors Rust `resolve_local_datetime`:
 * - Normal wall clock -> `{ ms, clockAdjusted: false }`
 * - Spring-forward DST gap (JS shifts hour forward automatically) -> `{ ms, clockAdjusted: true }`
 * - Fall-back ambiguous hour -> earliest pass deterministically (`clockAdjusted: false`).
 */
export function resolveLocalWallTime(
  year: number,
  month1To12: number,
  day: number,
  hour: number,
  minute: number,
): { ms: number; clockAdjusted: boolean } {
  const candidate = new Date(year, month1To12 - 1, day, hour, minute, 0, 0);
  const clockAdjusted =
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== month1To12 - 1 ||
    candidate.getDate() !== day ||
    candidate.getHours() !== hour ||
    candidate.getMinutes() !== minute;
  if (!clockAdjusted) {
    // Check whether an hour earlier has the exact same local HH:MM (fall-back DST second pass).
    const earlier = new Date(candidate.getTime() - 3_600_000);
    if (
      earlier.getFullYear() === year &&
      earlier.getMonth() === month1To12 - 1 &&
      earlier.getDate() === day &&
      earlier.getHours() === hour &&
      earlier.getMinutes() === minute
    ) {
      return { ms: earlier.getTime(), clockAdjusted: false };
    }
  }
  return { ms: candidate.getTime(), clockAdjusted };
}

export function computeNextRunWithAdjustment(
  scheduleKind: ScheduleKind,
  scheduleTime: string,
  scheduleDays: number[],
  intervalHours: number,
  fromMs: number,
): { ms: number; clockAdjusted: boolean } | null {
  const clampedHours = Math.max(1, Math.min(24, intervalHours || 4));
  if (scheduleKind === 'interval_hours') {
    return { ms: fromMs + clampedHours * 3_600_000, clockAdjusted: false };
  }
  const [hour, minute] = parseHhMm(scheduleTime);
  const base = new Date(fromMs);

  if (scheduleKind === 'daily') {
    for (let offset = 0; offset <= 2; offset += 1) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, 12, 0, 0, 0);
      const res = resolveLocalWallTime(d.getFullYear(), d.getMonth() + 1, d.getDate(), hour, minute);
      if (res.ms > fromMs) return res;
    }
    return null;
  }

  if (scheduleKind === 'weekdays') {
    for (let offset = 0; offset <= 7; offset += 1) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, 12, 0, 0, 0);
      const wd = d.getDay();
      if (wd === 0 || wd === 6) continue;
      const res = resolveLocalWallTime(d.getFullYear(), d.getMonth() + 1, d.getDate(), hour, minute);
      if (res.ms > fromMs) return res;
    }
    return null;
  }

  if (scheduleKind === 'weekly') {
    const validDays = scheduleDays.filter((x) => x >= 0 && x <= 6);
    const days = validDays.length > 0 ? validDays : [1];
    for (let offset = 0; offset <= 14; offset += 1) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, 12, 0, 0, 0);
      if (!days.includes(d.getDay())) continue;
      const res = resolveLocalWallTime(d.getFullYear(), d.getMonth() + 1, d.getDate(), hour, minute);
      if (res.ms > fromMs) return res;
    }
    return null;
  }

  if (scheduleKind === 'monthly') {
    const targetDay = Math.max(1, Math.min(31, scheduleDays[0] ?? 1));
    let year = base.getFullYear();
    let month = base.getMonth() + 1;
    for (let i = 0; i < 4; i += 1) {
      const effectiveDay = Math.min(targetDay, daysInMonth(year, month));
      const res = resolveLocalWallTime(year, month, effectiveDay, hour, minute);
      if (res.ms > fromMs) return res;
      if (month === 12) {
        month = 1;
        year += 1;
      } else {
        month += 1;
      }
    }
    return null;
  }

  return null;
}

export function isValidWallClockSlot(auto: Automation, tsMs: number): boolean {
  if (auto.scheduleKind === 'interval_hours') return true;
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return false;
  const [hour, minute] = parseHhMm(auto.scheduleTime);
  const wd = d.getDay();
  let dayOk = false;
  if (auto.scheduleKind === 'daily') {
    dayOk = true;
  } else if (auto.scheduleKind === 'weekdays') {
    dayOk = wd >= 1 && wd <= 5;
  } else if (auto.scheduleKind === 'weekly') {
    const days = auto.scheduleDays.length > 0 ? auto.scheduleDays : [1];
    dayOk = days.includes(wd);
  } else if (auto.scheduleKind === 'monthly') {
    const targetDay = Math.max(1, Math.min(31, auto.scheduleDays[0] ?? 1));
    dayOk = d.getDate() === Math.min(targetDay, daysInMonth(d.getFullYear(), d.getMonth() + 1));
  }
  if (!dayOk) return false;
  const resolved = resolveLocalWallTime(d.getFullYear(), d.getMonth() + 1, d.getDate(), hour, minute);
  return resolved.ms === tsMs;
}

export function reconcileBrowserScheduleClockChanges(
  runtime: BrowserRuntime,
  nowMs: number,
): number {
  const db = runtime.readBrowserDb();
  let reconciled = 0;
  let changed = false;
  const nextAutomations = db.automations.map((auto) => {
    if (!auto.enabled) return auto;
    const expected = computeNextRunWithAdjustment(
      auto.scheduleKind,
      auto.scheduleTime,
      auto.scheduleDays,
      auto.intervalHours,
      nowMs,
    );
    if (!expected) return auto;
    if (auto.nextRunAt === null) {
      reconciled += 1;
      changed = true;
      return { ...auto, nextRunAt: expected.ms };
    }
    if (auto.nextRunAt > nowMs) {
      const wallOk = isValidWallClockSlot(auto, auto.nextRunAt);
      const jumpedBack =
        auto.scheduleKind !== 'interval_hours' &&
        auto.nextRunAt > expected.ms &&
        (auto.lastRunAt === null || auto.lastRunAt < expected.ms - 60_000);
      if (!wallOk || jumpedBack) {
        reconciled += 1;
        changed = true;
        return { ...auto, nextRunAt: expected.ms };
      }
    }
    return auto;
  });
  if (changed) {
    runtime.writeBrowserDb({ ...db, automations: nextAutomations });
  }
  return reconciled;
}

export function projectAutomationSlots(
  auto: Automation,
  rangeStartMs: number,
  rangeEndMs: number,
  nowMs: number,
  maxItems = 240,
): Array<{ ms: number; isNextRun: boolean; clockAdjusted: boolean }> {
  if (!auto.enabled || rangeEndMs < rangeStartMs || maxItems <= 0) return [];
  const firstFallback = computeNextRunWithAdjustment(
    auto.scheduleKind,
    auto.scheduleTime,
    auto.scheduleDays,
    auto.intervalHours,
    nowMs,
  );
  const firstReal = auto.nextRunAt ?? firstFallback?.ms ?? null;
  if (firstReal === null || firstReal > rangeEndMs) return [];

  const firstDate = new Date(firstReal);
  const [h, m] = parseHhMm(auto.scheduleTime);
  const firstAdjusted =
    auto.scheduleKind === 'interval_hours'
      ? false
      : resolveLocalWallTime(
          firstDate.getFullYear(),
          firstDate.getMonth() + 1,
          firstDate.getDate(),
          h,
          m,
        ).clockAdjusted;

  const out: Array<{ ms: number; isNextRun: boolean; clockAdjusted: boolean }> = [];
  let curMs = firstReal;
  let curAdj = firstAdjusted;
  let isFirst = true;
  let guard = 0;

  while (curMs <= rangeEndMs && out.length < maxItems && guard < 1000) {
    guard += 1;
    if (curMs >= rangeStartMs) {
      out.push({ ms: curMs, isNextRun: isFirst, clockAdjusted: curAdj });
    }
    isFirst = false;
    const next =
      auto.scheduleKind === 'interval_hours'
        ? { ms: curMs + Math.max(1, Math.min(24, auto.intervalHours || 4)) * 3_600_000, clockAdjusted: false }
        : computeNextRunWithAdjustment(
            auto.scheduleKind,
            auto.scheduleTime,
            auto.scheduleDays,
            auto.intervalHours,
            curMs,
          );
    if (!next || next.ms <= curMs) break;
    curMs = next.ms;
    curAdj = next.clockAdjusted;
  }
  return out;
}

export function getBrowserTimezoneInfo(nowMs: number): { label: string; offsetMinutes: number } {
  const d = new Date(nowMs);
  const offsetMinutes = -d.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hh = Math.floor(abs / 60);
  const mm = abs % 60;
  const utcStr = mm === 0 ? `UTC${sign}${hh}` : `UTC${sign}${hh}:${String(mm).padStart(2, '0')}`;
  try {
    const iana = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (iana) return { label: `${iana} · ${utcStr}`, offsetMinutes };
  } catch {
    // fallback below
  }
  return { label: `Local · ${utcStr}`, offsetMinutes };
}

export function buildBrowserCalendarRange(
  runtime: BrowserRuntime,
  rangeStartMs: number,
  rangeEndMs: number,
  nowMs = Date.now(),
): CalendarRangeSnapshot {
  const maxSpan = 95 * 86_400_000;
  const safeStart = Math.min(rangeStartMs, rangeEndMs);
  const safeEnd = Math.min(Math.max(rangeStartMs, rangeEndMs), safeStart + maxSpan);

  const clockReconciledCount = reconcileBrowserScheduleClockChanges(runtime, nowMs);
  const db = runtime.readBrowserDb();
  const minionMap = new Map(db.minions.map((m) => [m.id, m]));
  const roleMap = new Map(db.roles.map((r) => [r.id, r.name]));
  const autoMap = new Map(db.automations.map((a) => [a.id, a]));

  const claimedKeys = new Set<string>();
  const occurrences: CalendarOccurrence[] = [];

  for (const run of db.automationRuns) {
    if (run.triggerKind === 'briefing') continue;
    const scheduledAt = run.scheduledForAt ?? run.startedAt;
    const isActive = run.status === 'running' || run.status === 'needs_approval';
    if (!isActive && (scheduledAt < safeStart || scheduledAt > safeEnd)) continue;

    const occKey = run.occurrenceKey ?? `run:${run.id}`;
    claimedKeys.add(occKey);
    const linkedAuto = run.automationId ? autoMap.get(run.automationId) ?? null : null;
    occurrences.push({
      occurrenceKey: occKey,
      kind: 'run',
      automationId: run.automationId,
      runId: run.id,
      minionId: run.minionId,
      minionName: run.minionName,
      minionRoleName: run.minionRoleName,
      minionCharacterId: run.minionCharacterId,
      minionPaletteId: run.minionPaletteId,
      title: run.automationName,
      scheduleKind: linkedAuto?.scheduleKind ?? null,
      scheduleTime: linkedAuto?.scheduleTime ?? null,
      scheduleSummary: linkedAuto
        ? formatScheduleSummary(
            linkedAuto.scheduleKind,
            linkedAuto.scheduleTime,
            linkedAuto.scheduleDays,
            linkedAuto.intervalHours,
          )
        : null,
      scheduledForAt: scheduledAt,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      status: run.status,
      triggerKind: run.triggerKind,
      isNextRun: false,
      clockAdjusted: false,
      clockNote: null,
      catchUpMissed: linkedAuto?.catchUpMissed ?? false,
      summaryMarkdown: run.summaryMarkdown.trim() ? run.summaryMarkdown : null,
      errorText: run.errorText,
      threadId: run.threadId,
      workflowId: linkedAuto?.workflowId ?? null,
      selectionMode: run.selectionMode ?? null,
      selectionReason: run.selectionReason ?? null,
      fallbackState: run.fallbackState ?? null,
      knowledgeCitations: run.knowledgeCitations ?? [],
    });
  }

  const makeProjected = (
    auto: Automation,
    slotMs: number,
    isNextRun: boolean,
    clockAdjusted: boolean,
  ): CalendarOccurrence => {
    const minion = minionMap.get(auto.minionId);
    const roleName = minion ? roleMap.get(minion.roleId) ?? 'Teammate' : 'Teammate';
    return {
      occurrenceKey: formatOccurrenceKey(auto.id, slotMs),
      kind: 'scheduled',
      automationId: auto.id,
      runId: null,
      minionId: auto.minionId,
      minionName: minion?.name ?? 'Teammate',
      minionRoleName: roleName,
      minionCharacterId: minion?.characterId ?? 'cobalt',
      minionPaletteId: minion?.paletteId ?? 'indigo',
      title: auto.name,
      scheduleKind: auto.scheduleKind,
      scheduleTime: auto.scheduleTime,
      scheduleSummary: formatScheduleSummary(
        auto.scheduleKind,
        auto.scheduleTime,
        auto.scheduleDays,
        auto.intervalHours,
      ),
      scheduledForAt: slotMs,
      startedAt: null,
      completedAt: null,
      status: 'scheduled',
      triggerKind: 'scheduled',
      isNextRun,
      clockAdjusted,
      clockNote: clockAdjusted
        ? 'Adjusted for daylight saving time so this schedule still runs.'
        : null,
      catchUpMissed: auto.catchUpMissed,
      summaryMarkdown: null,
      errorText: null,
      threadId: null,
      workflowId: auto.workflowId,
      selectionMode: null,
      selectionReason: null,
      fallbackState: null,
      knowledgeCitations: [],
    };
  };

  for (const auto of db.automations) {
    if (!auto.enabled) continue;
    const slots = projectAutomationSlots(auto, safeStart, safeEnd, nowMs, 240);
    for (const slot of slots) {
      const key = formatOccurrenceKey(auto.id, slot.ms);
      if (claimedKeys.has(key)) continue;
      occurrences.push(makeProjected(auto, slot.ms, slot.isNextRun, slot.clockAdjusted));
    }
  }

  // Merge one-time CRM follow-ups from localStorage preview store without importing browserCrm
  // so Calendar stays cleanly chunk-isolated from CRM.
  interface StoredPreviewFollowup {
    id: string;
    occurrenceKey: string;
    dealId?: string | null;
    companyId?: string | null;
    contactId?: string | null;
    minionId?: string | null;
    minionNameSnapshot?: string | null;
    minionRoleSnapshot?: string | null;
    dueAt: number;
    status: string;
    recipientName?: string;
    recipientEmail?: string;
    subject?: string;
    body?: string;
    draftRevision?: number;
    stoppedReason?: string;
    stoppedAt?: number | null;
    deliveredAt?: number | null;
    lastError?: string | null;
  }
  interface StoredPreviewCrmSlice {
    companies?: Array<{ id: string; name: string }>;
    contacts?: Array<{ id: string; fullName: string; consentStatus?: string }>;
    deals?: Array<{ id: string; title: string; stageId?: string; archived?: boolean }>;
    stages?: Array<{ id: string; outcome?: string }>;
    followups?: StoredPreviewFollowup[];
  }
  let crmSlice: StoredPreviewCrmSlice | null = null;
  try {
    const rawCrm = window.localStorage.getItem('mbots-v2-crm-preview-v1');
    if (rawCrm) crmSlice = JSON.parse(rawCrm) as StoredPreviewCrmSlice;
  } catch {
    crmSlice = null;
  }
  const crmCompanies = new Map((crmSlice?.companies ?? []).map((c) => [c.id, c]));
  const crmContacts = new Map((crmSlice?.contacts ?? []).map((c) => [c.id, c]));
  const crmDeals = new Map((crmSlice?.deals ?? []).map((d) => [d.id, d]));
  const crmStages = new Map((crmSlice?.stages ?? []).map((s) => [s.id, s]));

  const makeFollowupOcc = (f: StoredPreviewFollowup): CalendarOccurrence => {
    const ct = f.contactId ? crmContacts.get(f.contactId) : undefined;
    const dl = f.dealId ? crmDeals.get(f.dealId) : undefined;
    const co = f.companyId ? crmCompanies.get(f.companyId) : undefined;
    const dlStage = dl?.stageId ? crmStages.get(dl.stageId) : undefined;
    let effectiveStatus = f.status;
    if (effectiveStatus === 'scheduled' && f.dueAt <= nowMs) {
      if (ct?.consentStatus === 'opted_out' || dl?.archived || dlStage?.outcome === 'won' || dlStage?.outcome === 'lost') {
        effectiveStatus = 'stopped';
      } else {
        effectiveStatus = 'pending_approval';
      }
    }
    const calStatus: CalendarOccurrence['status'] =
      effectiveStatus === 'pending_approval' || effectiveStatus === 'approved'
        ? 'needs_approval'
        : effectiveStatus === 'delivered'
          ? 'completed'
          : effectiveStatus === 'stopped'
            ? 'stopped'
            : effectiveStatus === 'rejected' || effectiveStatus === 'failed'
              ? 'failed'
              : 'scheduled';
    const minion = f.minionId ? minionMap.get(f.minionId) : undefined;
    const roleName = minion
      ? roleMap.get(minion.roleId) ?? 'CRM Follow-up'
      : f.minionRoleSnapshot || 'CRM Follow-up';
    const targetLabel = dl?.title ?? co?.name ?? ct?.fullName ?? 'CRM follow-up';
    const title = (f.subject ?? '').trim() || `Follow-up: ${f.recipientName || f.recipientEmail || 'Contact'}`;
    return {
      occurrenceKey: f.occurrenceKey || `followup:${f.id}`,
      kind: 'followup',
      automationId: null,
      runId: null,
      minionId: minion?.id ?? null,
      minionName: minion?.name ?? f.minionNameSnapshot ?? 'Owner',
      minionRoleName: roleName,
      minionCharacterId: minion?.characterId ?? 'bramble',
      minionPaletteId: minion?.paletteId ?? 'sky',
      title,
      scheduleKind: 'one_time',
      scheduleTime: null,
      scheduleSummary: `One-time follow-up · ${targetLabel} · draft v${f.draftRevision ?? 1}`,
      scheduledForAt: f.dueAt,
      startedAt: f.deliveredAt ?? null,
      completedAt: f.deliveredAt ?? f.stoppedAt ?? null,
      status: calStatus,
      triggerKind: 'followup',
      isNextRun: false,
      clockAdjusted: false,
      clockNote: null,
      catchUpMissed: false,
      summaryMarkdown: f.body ?? null,
      errorText: f.stoppedReason?.trim() ? f.stoppedReason : f.lastError ?? null,
      threadId: null,
      workflowId: null,
      selectionMode: null,
      selectionReason: null,
      fallbackState: null,
      knowledgeCitations: [],
      followupId: f.id,
      dealId: f.dealId ?? null,
      contactId: f.contactId ?? null,
      companyId: f.companyId ?? null,
      recipientEmail: f.recipientEmail ?? null,
      draftRevision: f.draftRevision ?? 1,
    };
  };

  for (const f of crmSlice?.followups ?? []) {
    if (f.dueAt < safeStart || f.dueAt > safeEnd) continue;
    const key = f.occurrenceKey || `followup:${f.id}`;
    if (claimedKeys.has(key)) continue;
    claimedKeys.add(key);
    occurrences.push(makeFollowupOcc(f));
  }

  occurrences.sort(
    (a, b) =>
      a.scheduledForAt - b.scheduledForAt ||
      a.title.toLowerCase().localeCompare(b.title.toLowerCase()) ||
      a.occurrenceKey.localeCompare(b.occurrenceKey),
  );

  const upcomingEnd = nowMs + 31 * 86_400_000;
  const upcoming: CalendarOccurrence[] = [];
  for (const auto of db.automations) {
    if (!auto.enabled) continue;
    const startFrom = auto.nextRunAt !== null ? Math.min(auto.nextRunAt, nowMs) : nowMs;
    const slots = projectAutomationSlots(auto, startFrom, upcomingEnd, nowMs, 12);
    for (const slot of slots) {
      const key = formatOccurrenceKey(auto.id, slot.ms);
      if (claimedKeys.has(key)) continue;
      upcoming.push(makeProjected(auto, slot.ms, slot.isNextRun, slot.clockAdjusted));
    }
  }
  const upcomingSeen = new Set(upcoming.map((u) => u.occurrenceKey));
  for (const f of crmSlice?.followups ?? []) {
    if (!['scheduled', 'pending_approval', 'approved', 'rejected'].includes(f.status)) continue;
    if (f.dueAt < nowMs - 7 * 86_400_000 || f.dueAt > upcomingEnd) continue;
    const key = f.occurrenceKey || `followup:${f.id}`;
    if (upcomingSeen.has(key)) continue;
    upcomingSeen.add(key);
    upcoming.push(makeFollowupOcc(f));
  }
  upcoming.sort(
    (a, b) =>
      a.scheduledForAt - b.scheduledForAt ||
      a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
  );

  const tz = getBrowserTimezoneInfo(nowMs);
  return {
    rangeStartMs: safeStart,
    rangeEndMs: safeEnd,
    nowMs,
    timezoneLabel: tz.label,
    utcOffsetMinutes: tz.offsetMinutes,
    clockReconciledCount,
    occurrences,
    upcoming: upcoming.slice(0, 40),
  };
}
