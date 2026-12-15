import { useEffect, useRef, useState, type ReactElement } from 'react';
import { ArrowRight, Bell } from 'lucide-react';
import { awaitAppReady, msUntilNextLocalMidnight } from '../lib/appReady';
import {
  formatBudgetUnits,
  listUsageBudgetAlerts,
  subscribeUsageChanged,
  type BudgetAlert,
} from '../lib/usageApi';
import { Button } from '../ui';

export interface UsageWarningLinkProps {
  onOpenUsageBudgets: () => void;
  restoreFocus?: boolean;
  onFocusSettled?: (focusedLink: boolean) => void;
}

export function UsageWarningLink({
  onOpenUsageBudgets,
  restoreFocus = false,
  onFocusSettled,
}: UsageWarningLinkProps): ReactElement | null {
  const [alerts, setAlerts] = useState<BudgetAlert[]>([]);
  const [loaded, setLoaded] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;
    let midnightTimer: ReturnType<typeof setTimeout> | null = null;

    const load = () => {
      const seq = ++loadSeqRef.current;
      void listUsageBudgetAlerts()
        .then((next) => {
          if (!cancelled && seq === loadSeqRef.current) {
            setAlerts(next);
            setLoaded(true);
          }
        })
        .catch(() => {
          // Keep Briefing usable even if usage alerts fail to load.
          if (!cancelled && seq === loadSeqRef.current) setLoaded(true);
        });
    };

    const scheduleMidnight = () => {
      if (midnightTimer !== null) clearTimeout(midnightTimer);
      midnightTimer = setTimeout(() => {
        if (cancelled) return;
        load();
        scheduleMidnight();
      }, msUntilNextLocalMidnight());
    };

    const onVisibleOrFocus = () => {
      if (cancelled) return;
      if (document.visibilityState === 'visible') {
        load();
      }
    };

    void awaitAppReady().then(() => {
      if (cancelled) return;
      load();
      scheduleMidnight();
      window.addEventListener('focus', onVisibleOrFocus);
      document.addEventListener('visibilitychange', onVisibleOrFocus);
      void subscribeUsageChanged(load).then((fn) => {
        if (cancelled) fn();
        else unsub = fn;
      });
    });

    return () => {
      cancelled = true;
      if (midnightTimer !== null) clearTimeout(midnightTimer);
      window.removeEventListener('focus', onVisibleOrFocus);
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
      unsub?.();
    };
  }, []);

  useEffect(() => {
    if (!restoreFocus || !loaded) return;
    if (alerts.length > 0 && buttonRef.current) {
      buttonRef.current.focus();
      onFocusSettled?.(true);
    } else {
      onFocusSettled?.(false);
    }
  }, [restoreFocus, loaded, alerts.length, onFocusSettled]);

  const first = alerts[0];
  if (!first) return null;
  const summary =
    alerts.length === 1
      ? `1 budget warning · ${first.progress.label} (${formatBudgetUnits(first.progress.metric, first.progress.usedUnits)} of ${formatBudgetUnits(first.progress.metric, first.progress.limitUnits)})`
      : `${alerts.length} budget warnings · ${first.progress.label} and ${alerts.length - 1} more`;

  return (
    <section
      aria-label="Usage budget warnings"
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border-strong bg-surface px-4 py-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg"
          aria-hidden="true"
        >
          <Bell className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-fg-primary truncate">{summary}</p>
          <p className="text-2xs text-fg-muted truncate">
            Warn-only · Review or dismiss in Usage
          </p>
        </div>
      </div>
      <Button
        ref={buttonRef}
        variant="secondary"
        size="sm"
        data-briefing-usage-link="true"
        onClick={onOpenUsageBudgets}
      >
        <span>Review in Usage</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </section>
  );
}
