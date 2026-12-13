import type { CSSProperties } from 'react';
import { Cpu, Sparkles, UserPlus } from 'lucide-react';
import { MINION_PALETTES, MinionSprite } from '../minions';
import { useProvidersStore } from '../stores/providersStore';
import { Button } from '../ui';

const HERO_TILE_STYLE = {
  '--tile-light': MINION_PALETTES.indigo.surface,
  '--tile-dark': MINION_PALETTES.indigo.surfaceDark,
} as CSSProperties;

export interface EmptyStateProps {
  onHire: () => void;
  onOpenArchitect?: () => void;
  onOpenProviders?: () => void;
}

export function EmptyState({
  onHire,
  onOpenArchitect,
  onOpenProviders,
}: EmptyStateProps) {
  const providersLoaded = useProvidersStore((state) => state.loaded);
  const hasReadyProvider = useProvidersStore((state) =>
    state.providers.some((p) => p.ready),
  );

  return (
    <main
      aria-label="Workspace"
      className="flex-1 min-w-0 h-full bg-canvas flex items-center justify-center p-8"
    >
      <div className="max-w-md w-full flex flex-col items-center text-center">
        <div
          className="minion-tile mb-6 flex h-28 w-28 items-center justify-center rounded-xl border border-border-subtle shadow-sm transition-transform duration-normal ease-out hover:-translate-y-0.5"
          style={HERO_TILE_STYLE}
        >
          <MinionSprite
            characterId="cobalt"
            paletteId="indigo"
            size={84}
            title="Cobalt pixel minion"
            decorative={false}
          />
        </div>

        <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
          Hire your AI team
        </h1>
        <p className="mt-2 text-sm text-fg-muted">
          Describe your business to build a full team in a minute, or hire one minion at a time.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {onOpenArchitect ? (
            <Button variant="primary" size="lg" onClick={onOpenArchitect}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Build my team with Architect</span>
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

        {providersLoaded && !hasReadyProvider && onOpenProviders ? (
          <button
            type="button"
            onClick={onOpenProviders}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-fg-secondary hover:text-accent transition-colors duration-fast"
          >
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Connect an AI tool to start chatting</span>
          </button>
        ) : null}
      </div>
    </main>
  );
}
