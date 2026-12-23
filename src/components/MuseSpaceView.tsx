import {
  ArrowLeft,
  ArrowUpRight,
  Briefcase,
  CalendarClock,
  CheckSquare,
  FolderOpen,
  Pin,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import type { MuseSpaceView as MuseSpaceData, MuseSpaceWidgetItem } from '../lib/museApi';
import { Button, IconButton, cn } from '../ui';
import type { MuseJumpTarget } from './MuseWorkspace';

export interface MuseSpaceViewProps {
  space: MuseSpaceData;
  busy: boolean;
  onBack: () => void;
  onTogglePin: (spaceId: string) => void;
  onDelete: (spaceId: string) => void;
  onToggleChecklistItem: (widgetId: string, itemId: string) => void;
  onAskAboutSpace: (prompt: string) => void;
  onJump: (target: MuseJumpTarget) => void;
}

function SpaceHeaderIcon({ iconKey }: { iconKey: string }) {
  switch (iconKey) {
    case 'briefcase':
      return <Briefcase className="h-4 w-4" aria-hidden="true" />;
    case 'calendar':
      return <CalendarClock className="h-4 w-4" aria-hidden="true" />;
    case 'folder':
      return <FolderOpen className="h-4 w-4" aria-hidden="true" />;
    case 'shield':
      return <ShieldAlert className="h-4 w-4" aria-hidden="true" />;
    case 'bot':
      return <Users className="h-4 w-4" aria-hidden="true" />;
    default:
      return <Sparkles className="h-4 w-4" aria-hidden="true" />;
  }
}

export function MuseSpaceView({
  space,
  busy,
  onBack,
  onTogglePin,
  onDelete,
  onToggleChecklistItem,
  onAskAboutSpace,
  onJump,
}: MuseSpaceViewProps) {
  const handleItemJump = (item: MuseSpaceWidgetItem) => {
    if (!item.targetKind) return;
    if (item.targetKind === 'crm') {
      onJump({ kind: 'crm', dealId: item.targetId ?? undefined });
    } else if (item.targetKind === 'library') {
      onJump({ kind: 'library', itemId: item.targetId ?? undefined });
    } else if (item.targetKind === 'automations') {
      onJump({ kind: 'automations' });
    } else if (item.targetKind === 'team') {
      onJump({ kind: 'team', minionId: item.targetId ?? undefined });
    } else if (item.targetKind === 'apps') {
      onJump({ kind: 'apps' });
    } else {
      onJump({ kind: 'team' });
    }
  };

  return (
    <div
      data-testid="muse-space-view"
      data-space-id={space.id}
      className="mx-auto w-full max-w-4xl space-y-4"
    >
      {/* Space Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border-strong bg-surface p-4">
        <div className="flex items-start gap-3 min-w-0">
          <Button
            variant="ghost"
            size="sm"
            data-testid="muse-space-back"
            onClick={onBack}
            className="shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back</span>
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-fg-primary">
                <SpaceHeaderIcon iconKey={space.iconKey} />
              </span>
              <h1 className="text-lg font-semibold tracking-tight text-fg-primary truncate">
                {space.title}
              </h1>
              {space.pinned ? (
                <span className="rounded-full border border-border-strong bg-subtle px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                  Pinned
                </span>
              ) : null}
            </div>
            {space.description ? (
              <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
                {space.description}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            variant="primary"
            size="sm"
            data-testid="muse-space-ask"
            disabled={busy}
            onClick={() =>
              onAskAboutSpace(
                `Review my "${space.title}" Space and suggest the top next moves.`,
              )
            }
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ask M Muse</span>
          </Button>
          <IconButton
            aria-label={space.pinned ? `Unpin ${space.title}` : `Pin ${space.title}`}
            size="sm"
            data-testid="muse-space-pin-toggle"
            disabled={busy}
            onClick={() => onTogglePin(space.id)}
          >
            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton
            aria-label={`Delete ${space.title}`}
            size="sm"
            data-testid="muse-space-delete"
            disabled={busy}
            onClick={() => onDelete(space.id)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {/* Live Declarative Widgets */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {space.widgets.map((widget) => {
          const fullWidth = widget.widgetKind === 'kpi_strip';
          return (
            <section
              key={widget.id}
              data-testid="muse-space-widget"
              data-widget-kind={widget.widgetKind}
              aria-label={widget.title}
              className={cn(
                'rounded-2xl border border-border-subtle bg-surface p-4 space-y-3',
                fullWidth && 'md:col-span-2',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                  {widget.title}
                </h2>
                <span className="font-mono text-[10px] text-fg-secondary">Live</span>
              </div>

              {widget.widgetKind === 'kpi_strip' ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {widget.metrics.map((metric) => (
                    <div
                      key={metric.label}
                      className={cn(
                        'rounded-xl border px-3 py-2.5',
                        metric.tone === 'attention'
                          ? 'border-danger-border bg-danger-subtle'
                          : 'border-border-subtle bg-canvas',
                      )}
                    >
                      <div
                        className={cn(
                          'font-mono text-[10px] uppercase tracking-wide',
                          metric.tone === 'attention'
                            ? 'text-danger-ink'
                            : 'text-fg-secondary',
                        )}
                      >
                        {metric.label}
                      </div>
                      <div
                        className={cn(
                          'mt-1 text-sm font-semibold',
                          metric.tone === 'attention'
                            ? 'text-danger-ink'
                            : 'text-fg-primary',
                        )}
                      >
                        {metric.value}
                      </div>
                    </div>
                  ))}
                </div>
              ) : widget.items.length === 0 ? (
                <p className="rounded-xl border border-border-subtle bg-canvas px-3 py-3 text-xs text-fg-secondary">
                  {widget.emptyText}
                </p>
              ) : widget.widgetKind === 'checklist' ? (
                <ul className="space-y-1.5">
                  {widget.items.map((item) => {
                    const checked = Boolean(item.done);
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          data-testid="muse-checklist-item"
                          onClick={() => onToggleChecklistItem(widget.id, item.id)}
                          className="w-full flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-canvas px-3 py-2 text-left hover:border-border-strong transition-colors duration-fast"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {checked ? (
                              <CheckSquare className="h-4 w-4 shrink-0 text-fg-primary" aria-hidden="true" />
                            ) : (
                              <Square className="h-4 w-4 shrink-0 text-fg-secondary" aria-hidden="true" />
                            )}
                            <span
                              className={cn(
                                'text-xs font-medium truncate',
                                checked ? 'line-through text-fg-secondary' : 'text-fg-primary',
                              )}
                            >
                              {item.title}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-fg-secondary">
                            {item.badge}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <ul className="space-y-1.5">
                  {widget.items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleItemJump(item)}
                        className="w-full flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-canvas px-3 py-2 text-left hover:border-border-strong transition-colors duration-fast"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-fg-primary">
                            {item.title}
                          </div>
                          {item.subtitle ? (
                            <div className="truncate text-[11px] text-fg-secondary">
                              {item.subtitle}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-fg-primary">
                            {item.badge}
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-fg-secondary" aria-hidden="true" />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
