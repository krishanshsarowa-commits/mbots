import { Cpu, Sparkles, UserPlus } from 'lucide-react';
import { useProvidersStore } from '../stores/providersStore';
import { Avatar, Button } from '../ui';

export interface EmptyStateProps {
  onHire: () => void;
  onOpenArchitect?: () => void;
  onOpenProviders?: () => void;
  onOpenMuse?: () => void;
}

export function EmptyState({
  onHire,
  onOpenArchitect,
  onOpenProviders,
  onOpenMuse,
}: EmptyStateProps) {
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const hasReadyProvider = useProvidersStore((state) =>
    state.accounts.length > 0
      ? state.accounts.some((a) => a.enabled && a.ready)
      : state.providers.some((p) => p.ready),
  );

  return (
    <main
      aria-label="Workspace"
      className="flex-1 min-w-0 h-full bg-canvas flex items-center justify-center overflow-y-auto p-5"
    >
      <div className="max-w-md w-full flex flex-col items-center text-center">
        <div className="mb-6 flex items-end justify-center" aria-hidden="true">
          <Avatar characterId="mochi" paletteId="lilac" expression="idle" staticFace size="lg" className="-rotate-12" />
          <Avatar characterId="cobalt" paletteId="amber" expression="idle" staticFace size="xl" className="z-10 -mx-1" />
          <Avatar characterId="bramble" paletteId="sky" expression="idle" staticFace size="lg" className="rotate-12" />
        </div>

        <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
          Hire your AI team
        </h1>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-fg-secondary">
          Tell the Architect what fills your week. In about a minute, you’ll have a team to review, personalize and hire.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {onOpenArchitect ? (
            <Button variant="primary" size="lg" onClick={onOpenArchitect}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Build my team with the Architect</span>
            </Button>
          ) : null}

          <Button
            variant={onOpenArchitect ? 'secondary' : 'primary'}
            size="lg"
            onClick={onHire}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>Hire a minion</span>
          </Button>
        </div>

        {onOpenMuse ? (
          <button
            type="button"
            data-testid="empty-open-muse"
            onClick={onOpenMuse}
            className="mt-4 inline-flex items-center gap-2 rounded-full border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-medium text-fg-primary hover:bg-hover transition-colors duration-fast"
          >
            <span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />
            <span>Prefer a simpler assistant? Open M Muse</span>
          </button>
        ) : null}

        {providersLoaded && !hasReadyProvider && onOpenProviders ? (
          <button
            type="button"
            onClick={onOpenProviders}
            className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-danger-border bg-danger-subtle px-3 py-1.5 text-xs font-medium text-danger-ink hover:border-danger transition-colors duration-fast"
          >
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Connect an AI tool to start chatting</span>
          </button>
        ) : null}
      </div>
    </main>
  );
}
