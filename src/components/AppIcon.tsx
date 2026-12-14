import type { ReactElement } from 'react';
import type { AppKind } from '../lib/api';
import { cn } from '../ui';

export interface AppIconProps {
  iconKey: string;
  slug?: string;
  kind?: AppKind;
  name?: string;
  className?: string;
  /** Render the subtle secondary disc surface (used for compact secondary icons). */
  muted?: boolean;
  /** Render the selective red attention dot on top-right when an app needs repair. */
  attention?: boolean;
}

type BuiltInMark =
  | 'gmail'
  | 'google-calendar'
  | 'slack'
  | 'notion'
  | 'hubspot'
  | 'stripe'
  | 'quickbooks'
  | 'google-sheets';

const BUILTIN_ALIAS_MAP: Record<string, BuiltInMark> = {
  gmail: 'gmail',
  mail: 'gmail',
  'google-calendar': 'google-calendar',
  googlecalendar: 'google-calendar',
  gcal: 'google-calendar',
  calendar: 'google-calendar',
  slack: 'slack',
  message: 'slack',
  notion: 'notion',
  book: 'notion',
  hubspot: 'hubspot',
  briefcase: 'hubspot',
  stripe: 'stripe',
  'credit-card': 'stripe',
  quickbooks: 'quickbooks',
  receipt: 'quickbooks',
  'google-sheets': 'google-sheets',
  googlesheets: 'google-sheets',
  gsheets: 'google-sheets',
  table: 'google-sheets',
};

function isDirectMcpKind(kind?: AppKind): boolean {
  return kind === 'mcp_http' || kind === 'mcp_stdio';
}

function resolveBuiltInMark(slug?: string, iconKey?: string): BuiltInMark | null {
  const cleanSlug = slug?.trim().toLowerCase();
  if (cleanSlug && Object.hasOwn(BUILTIN_ALIAS_MAP, cleanSlug)) {
    return BUILTIN_ALIAS_MAP[cleanSlug]!;
  }
  const cleanKey = iconKey?.trim().toLowerCase();
  if (cleanKey && Object.hasOwn(BUILTIN_ALIAS_MAP, cleanKey)) {
    return BUILTIN_ALIAS_MAP[cleanKey]!;
  }
  return null;
}

function extractCustomInitials(name?: string): string | null {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return null;
  const tokens = trimmed
    .split(/[\s/_-]+/)
    .map((part) => Array.from(part).find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? '')
    .filter(Boolean);
  if (tokens.length === 0) return null;
  if (tokens.length === 1) return tokens[0]!.toLocaleUpperCase();
  return (tokens[0]! + tokens[1]!).toLocaleUpperCase();
}

function renderBuiltInGlyph(mark: BuiltInMark, ink: string): ReactElement {
  switch (mark) {
    case 'gmail':
      return (
        <path
          d="M5 16V7.9Q5 6.15 6.6 7L12 11.1L17.4 7Q19 6.15 19 7.9V16Q19 17 18 17H16V11.6L12 14.6L8 11.6V17H6Q5 17 5 16Z"
          fill={ink}
        />
      );
    case 'slack':
      return (
        <>
          <rect x="10.2" y="5.8" width="1.9" height="5.2" rx="0.95" fill={ink} />
          <circle cx="8.3" cy="10.0" r="1.05" fill={ink} />
          <rect x="13.0" y="10.2" width="5.2" height="1.9" rx="0.95" fill={ink} />
          <circle cx="14.0" cy="8.3" r="1.05" fill={ink} />
          <rect x="11.9" y="13.0" width="1.9" height="5.2" rx="0.95" fill={ink} />
          <circle cx="15.7" cy="14.0" r="1.05" fill={ink} />
          <rect x="5.8" y="11.9" width="5.2" height="1.9" rx="0.95" fill={ink} />
          <circle cx="10.0" cy="15.7" r="1.05" fill={ink} />
        </>
      );
    case 'google-calendar':
      return (
        <>
          <rect
            x="6.2"
            y="6.8"
            width="11.6"
            height="11.0"
            rx="2.0"
            fill="none"
            stroke={ink}
            strokeWidth="1.6"
          />
          <path
            d="M9.0 5.3 V7.8 M15.0 5.3 V7.8 M6.4 10.3 H17.6"
            stroke={ink}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <circle cx="9.4" cy="13.0" r="0.95" fill={ink} />
          <circle cx="12.0" cy="13.0" r="0.95" fill={ink} />
          <circle cx="14.6" cy="13.0" r="0.95" fill={ink} />
          <circle cx="9.4" cy="15.4" r="0.95" fill={ink} />
          <circle cx="12.0" cy="15.4" r="0.95" fill={ink} />
        </>
      );
    case 'notion':
      return (
        <>
          <rect
            x="6.4"
            y="6.0"
            width="11.2"
            height="12.0"
            rx="1.8"
            fill="none"
            stroke={ink}
            strokeWidth="1.6"
          />
          <path
            d="M9.4 15.0 V9.0 L14.6 15.0 V9.0"
            fill="none"
            stroke={ink}
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'hubspot':
      return (
        <>
          <circle cx="12.6" cy="12.2" r="2.7" fill="none" stroke={ink} strokeWidth="1.65" />
          <path
            d="M12.6 9.5 V7.2 M10.3 13.5 L8.1 15.0 M14.8 10.8 L16.7 9.4"
            stroke={ink}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="12.6" cy="6.2" r="1.25" fill={ink} />
          <circle cx="7.2" cy="15.6" r="1.45" fill={ink} />
          <circle cx="17.5" cy="8.8" r="1.15" fill={ink} />
        </>
      );
    case 'stripe':
      return (
        <path
          d="M15.4 8.6 C14.6 7.9 13.4 7.5 11.9 7.5 C9.8 7.5 8.5 8.5 8.5 9.9 C8.5 11.4 9.9 11.9 12.1 12.4 C14.3 12.9 15.6 13.5 15.6 15.0 C15.6 16.5 14.1 17.5 11.8 17.5 C10.1 17.5 8.8 17.0 7.9 16.1"
          fill="none"
          stroke={ink}
          strokeWidth="2.0"
          strokeLinecap="round"
        />
      );
    case 'quickbooks':
      return (
        <>
          <circle cx="9.6" cy="12.2" r="2.6" fill="none" stroke={ink} strokeWidth="1.65" />
          <path d="M12.2 12.2 V17.4" stroke={ink} strokeWidth="1.65" strokeLinecap="round" />
          <path d="M14.4 7.2 V14.8" stroke={ink} strokeWidth="1.65" strokeLinecap="round" />
          <circle cx="16.4" cy="12.2" r="2.1" fill="none" stroke={ink} strokeWidth="1.65" />
        </>
      );
    case 'google-sheets':
      return (
        <>
          <path
            d="M7.2 5.8 H13.6 L16.8 9.0 V18.2 H7.2 Z"
            fill="none"
            stroke={ink}
            strokeWidth="1.55"
            strokeLinejoin="round"
          />
          <path
            d="M13.4 5.9 V9.2 H16.7 M9.2 12.0 H14.8 M9.2 14.8 H14.8 M11.8 10.6 V16.4"
            stroke={ink}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </>
      );
  }
}

function renderPlugGlyph(ink: string): ReactElement {
  return (
    <path
      d="M9.6 7.4 V10.2 M14.4 7.4 V10.2 M8.2 10.2 H15.8 V12.3 C15.8 14.2 14.2 15.6 12 15.6 C9.8 15.6 8.2 14.2 8.2 12.3 Z M12 15.6 V18.0"
      fill="none"
      stroke={ink}
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

function renderGlobeGlyph(ink: string): ReactElement {
  return (
    <>
      <circle cx="12" cy="12" r="6.2" fill="none" stroke={ink} strokeWidth="1.45" />
      <ellipse cx="12" cy="12" rx="2.8" ry="6.1" fill="none" stroke={ink} strokeWidth="1.3" />
      <path d="M6.1 12 H17.9 M7.2 8.8 H16.8 M7.2 15.2 H16.8" stroke={ink} strokeWidth="1.25" />
    </>
  );
}

export function AppIcon({
  iconKey,
  slug,
  kind,
  name,
  className = 'h-4 w-4',
  muted = false,
  attention = false,
}: AppIconProps): ReactElement {
  const disc = muted ? 'var(--app-disc)' : 'var(--app-disc-active)';
  const ink = muted ? 'var(--app-glyph)' : 'var(--app-glyph-active)';
  const alertDot = attention ? (
    <circle
      cx="19.6"
      cy="4.8"
      r="3.4"
      fill="var(--danger)"
      stroke="var(--bg-surface)"
      strokeWidth="1.3"
    />
  ) : null;

  // Resolve Direct MCP by kind first so custom tools can never masquerade as a built-in app.
  const custom = isDirectMcpKind(kind);
  const builtIn = custom ? null : resolveBuiltInMark(slug, iconKey);
  if (builtIn) {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        data-app-icon={builtIn}
        className={cn('shrink-0 block', className)}
      >
        <circle cx="12" cy="12" r="11.2" fill={disc} stroke="var(--border-subtle)" strokeWidth="0.9" />
        {renderBuiltInGlyph(builtIn, ink)}
        {alertDot}
      </svg>
    );
  }

  const cleanKey = iconKey.trim().toLowerCase();
  if (!custom && cleanKey === 'globe') {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        data-app-icon="globe"
        className={cn('shrink-0 block', className)}
      >
        <circle cx="12" cy="12" r="11.2" fill={disc} stroke="var(--border-subtle)" strokeWidth="0.9" />
        {renderGlobeGlyph(ink)}
        {alertDot}
      </svg>
    );
  }

  const fallbackInitials = extractCustomInitials(name);
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      data-app-icon="custom"
      className={cn('shrink-0 block', className)}
    >
      <circle
        cx="12"
        cy="12"
        r="10.8"
        fill={disc}
        stroke="var(--border-strong)"
        strokeWidth="1.2"
        strokeDasharray="2.4 2.0"
      />
      {fallbackInitials ? (
        <text
          x="12"
          y="15.2"
          textAnchor="middle"
          fill={ink}
          fontFamily="var(--font-mono), ui-monospace, monospace"
          fontSize={fallbackInitials.length === 1 ? '9.2' : '8.2'}
          fontWeight="700"
          letterSpacing="0.04em"
        >
          {fallbackInitials}
        </text>
      ) : (
        renderPlugGlyph(ink)
      )}
      {alertDot}
    </svg>
  );
}
