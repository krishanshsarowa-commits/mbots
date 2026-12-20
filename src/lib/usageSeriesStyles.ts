import type { CliProviderId } from './api';
import { PROVIDER_LABELS } from '../stores/providersStore';

export interface ProviderStrokeStyle {
  stroke: string;
  dashArray?: string;
  strokeWidth: number;
  label: string;
}

/**
 * Stable per-provider line identity shared across Hero legend & SVG chart:
 * - Codex: Nothing Red solid
 * - Antigravity: Primary ink dashed
 * - OpenCode: Secondary ink dotted
 * - Claude Code: Primary ink dash-dot
 */
export function getProviderStrokeStyle(providerId: CliProviderId): ProviderStrokeStyle {
  switch (providerId) {
    case 'codex':
      return {
        stroke: 'var(--action-red)',
        dashArray: undefined,
        strokeWidth: 2,
        label: PROVIDER_LABELS.codex,
      };
    case 'antigravity':
      return {
        stroke: 'var(--text-primary)',
        dashArray: '6 4',
        strokeWidth: 1.8,
        label: PROVIDER_LABELS.antigravity,
      };
    case 'opencode':
      return {
        stroke: 'var(--text-secondary)',
        dashArray: '2 3',
        strokeWidth: 1.8,
        label: PROVIDER_LABELS.opencode,
      };
    case 'claude':
      return {
        stroke: 'var(--text-primary)',
        dashArray: '8 3 2 3',
        strokeWidth: 1.7,
        label: PROVIDER_LABELS.claude,
      };
  }
}
