import { useBotActivityStore } from '../stores/botActivityStore';
import { Button } from '../ui';

/** Clear only this live alert. The original failure remains in the conversation. */
export function DismissBotAlert({ minionId, alertId }: {
  minionId: string | null;
  alertId: string;
}) {
  const active = useBotActivityStore((state) => state.activeErrorIds[alertId]);
  if (!minionId || !active) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => useBotActivityStore.getState().acknowledgeError(minionId, alertId)}
    >
      Dismiss alert
    </Button>
  );
}
