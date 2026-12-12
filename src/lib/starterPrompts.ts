import type { PermissionLevel } from './api';

export interface PermissionOption {
  value: PermissionLevel;
  label: string;
  shortLabel: string;
  description: string;
}

export const PERMISSION_OPTIONS: readonly PermissionOption[] = [
  {
    value: 'full',
    label: 'Full access',
    shortLabel: 'Full access',
    description: 'Can run commands and edit files directly without pausing for approval.',
  },
  {
    value: 'auto_edits',
    label: 'Auto-accept edits',
    shortLabel: 'Auto-edits',
    description: 'Can edit files in their workspace, while keeping system commands restricted.',
  },
  {
    value: 'ask',
    label: 'Ask first',
    shortLabel: 'Ask',
    description: 'Plan-only read mode: proposes actions and waits before changing files.',
  },
];

export function getPermissionMeta(level: PermissionLevel): PermissionOption {
  return PERMISSION_OPTIONS.find((opt) => opt.value === level) ?? PERMISSION_OPTIONS[0]!;
}

const ROLE_STARTER_PROMPTS: Record<string, readonly string[]> = {
  ceo: [
    'Help me pick our top 3 priorities for this week',
    'Draft a short quarterly strategy memo for the business',
    'What key risks should I watch over the next 30 days?',
  ],
  cfo: [
    'Build a simple monthly cash-flow and runway table template',
    'Help me evaluate pricing tiers to improve gross margin',
    'List the recurring costs a small business should audit first',
  ],
  sales: [
    'Draft a warm outbound email to our ideal customer profile',
    'Give me 3 strong responses to a "too expensive" objection',
    'Outline a 5-stage sales pipeline I can track weekly',
  ],
  marketing: [
    'Give me 3 sharp headline options for our homepage',
    'Plan a 2-week product launch content calendar',
    'Write a clear, no-hype customer announcement email',
  ],
  hr: [
    'Draft a clear job description and interview scorecard',
    'Create a smooth first-week onboarding checklist',
    'Suggest simple team rituals for a small remote crew',
  ],
  support: [
    'Write an empathetic reply to a frustrated customer',
    'Draft a clear FAQ section for common billing questions',
    'Create a fast triage checklist for incoming support tickets',
  ],
  ops: [
    'Turn our weekly routine into a repeatable checklist',
    'Draft a vendor evaluation table to compare 3 suppliers',
    'Spot bottlenecks in how we onboard new clients',
  ],
  analyst: [
    'Recommend the 5 weekly KPIs a small business should track',
    'Design a simple retention experiment and success metric',
    'Help me structure a concise monthly performance review',
  ],
};

const DEFAULT_STARTER_PROMPTS: readonly string[] = [
  'Introduce yourself and tell me how you can help this week',
  'Suggest 3 quick wins you can take off my plate today',
  'Ask me 5 questions so you can remember our business context',
];

export function getStarterPromptsForRole(roleId: string | undefined): readonly string[] {
  if (roleId && ROLE_STARTER_PROMPTS[roleId]) {
    return ROLE_STARTER_PROMPTS[roleId];
  }
  return DEFAULT_STARTER_PROMPTS;
}

export function formatRelativeTime(timestampMs: number | null): string {
  if (!timestampMs) return '';
  const diffMs = Date.now() - timestampMs;
  if (diffMs < 45_000) return 'now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d`;
  return new Date(timestampMs).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}
