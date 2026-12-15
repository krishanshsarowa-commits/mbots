// Shared readiness gate so lazy Usage and Briefing surfaces never query usage/budgets
// before App completes initial paint and calls reportReady().
let readyPromise: Promise<void> | null = null;
let resolveReadyFn: (() => void) | null = null;
let readySettled = false;

export function markAppReadyPending(): void {
  if (readySettled || readyPromise) return;
  readyPromise = new Promise<void>((resolve) => {
    resolveReadyFn = resolve;
  });
}

export function markAppReadyComplete(): void {
  readySettled = true;
  if (resolveReadyFn) {
    const fn = resolveReadyFn;
    resolveReadyFn = null;
    fn();
  }
}

export function awaitAppReady(): Promise<void> {
  if (readySettled || !readyPromise) return Promise.resolve();
  return readyPromise;
}

export function resetAppReadyForTests(): void {
  readyPromise = null;
  resolveReadyFn = null;
  readySettled = false;
}

export function msUntilNextLocalMidnight(nowMs: number = Date.now()): number {
  const d = new Date(nowMs);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 1, 0);
  return Math.max(1000, next.getTime() - nowMs);
}
