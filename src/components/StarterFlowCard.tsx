import type { ReactElement } from 'react';
import {
  ArrowUpRight,
  CheckSquare,
  Clock,
  FileText,
  Inbox,
  ListChecks,
  Mail,
  PackageCheck,
  PenLine,
  Sparkles,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import type { StarterAutomationTemplate } from '../lib/api';
import { formatScheduleSummary } from '../lib/scheduleFormat';

interface StarterFlowMeta {
  stepLabel: string;
  outputLabel: string;
  StepIcon: LucideIcon;
  OutputIcon: LucideIcon;
  roleLabel: string;
}

const STARTER_FLOW_META: Record<string, StarterFlowMeta> = {
  'morning-cash-check': {
    stepLabel: 'Review invoices',
    outputLabel: 'Cash brief',
    StepIcon: FileText,
    OutputIcon: Mail,
    roleLabel: 'CFO',
  },
  'daily-sales-followup': {
    stepLabel: 'Review leads',
    outputLabel: 'Outreach drafts',
    StepIcon: TrendingUp,
    OutputIcon: Mail,
    roleLabel: 'Sales',
  },
  'weekly-portal-check': {
    stepLabel: 'Check deliveries',
    outputLabel: 'Action list',
    StepIcon: PackageCheck,
    OutputIcon: ListChecks,
    roleLabel: 'Ops',
  },
  'friday-exec-recap': {
    stepLabel: 'Review week',
    outputLabel: 'Priorities',
    StepIcon: CheckSquare,
    OutputIcon: FileText,
    roleLabel: 'CEO',
  },
  'support-inbox-triage': {
    stepLabel: 'Triage requests',
    outputLabel: 'Reply drafts',
    StepIcon: Inbox,
    OutputIcon: Mail,
    roleLabel: 'Support',
  },
  'weekly-content-draft': {
    stepLabel: 'Review ideas',
    outputLabel: 'Post draft',
    StepIcon: Sparkles,
    OutputIcon: PenLine,
    roleLabel: 'Marketing',
  },
};

export interface StarterFlowCardProps {
  template: StarterAutomationTemplate;
  onSelect: (template: StarterAutomationTemplate) => void;
}

/**
 * Single-button Nothing OS starter schedule card:
 * - Visual mini node-flow diagram (red trigger → neutral step → inverted output) is aria-hidden
 *   so assistive tech reads one crisp accessible card label (name, cadence, purpose).
 */
export function StarterFlowCard({ template, onSelect }: StarterFlowCardProps): ReactElement {
  const meta: StarterFlowMeta = STARTER_FLOW_META[template.id] ?? {
    stepLabel: 'Review work',
    outputLabel: 'Briefing',
    StepIcon: Sparkles,
    OutputIcon: FileText,
    roleLabel: template.roleHint.toUpperCase(),
  };
  const { StepIcon, OutputIcon } = meta;
  const cadence = formatScheduleSummary(
    template.scheduleKind,
    template.scheduleTime,
    template.scheduleDays,
    4,
  );

  return (
    <button
      type="button"
      data-starter-card={template.id}
      onClick={() => onSelect(template)}
      className="group flex flex-col justify-between text-left rounded-xl border border-border-subtle bg-surface p-3.5 shadow-xs hover:border-border-strong hover:bg-surface-2 transition-colors duration-fast focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* Decorative static mini-flow diagram on subtle dot grid (hidden from AT to avoid repetition) */}
      <div
        aria-hidden="true"
        className="mb-3 rounded-lg border border-border-subtle/80 bg-canvas mbots-dot-grid px-3 py-4"
      >
        <div className="flex items-center justify-between gap-1">
          {/* Red trigger node */}
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--action-red)] text-white shadow-xs">
            <Clock className="h-4 w-4" />
          </span>

          <span className="h-px flex-1 bg-border-strong" />

          {/* Neutral step node */}
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2 py-1.5 text-[11px] font-mono text-fg-primary shadow-xs min-w-0">
            <StepIcon className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
            <span className="truncate">{meta.stepLabel}</span>
          </span>

          <span className="h-px flex-1 min-w-[8px] bg-border-strong" />

          {/* Inverted output node */}
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-2 py-1.5 text-[11px] font-mono font-semibold text-accent-fg shadow-xs min-w-0">
            <OutputIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{meta.outputLabel}</span>
          </span>
        </div>
      </div>

      {/* Readable text description exposed to both sighted users and assistive technology */}
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <span className="font-mono text-sm font-semibold text-fg-primary leading-snug">
            {template.name}
          </span>
          <ArrowUpRight
            aria-hidden="true"
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-fg-primary"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-fg-secondary">
          <span
            aria-hidden="true"
            className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--action-red)]"
          />
          <span>{cadence}</span>
          <span className="text-fg-muted">·</span>
          <span className="text-fg-muted">{meta.roleLabel}</span>
        </div>
        <p className="text-xs leading-relaxed text-fg-secondary line-clamp-2">
          {template.prompt}
        </p>
      </div>
    </button>
  );
}
