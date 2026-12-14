import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppIcon } from './AppIcon';

const BUILTIN_APPS = [
  { slug: 'gmail', legacyKey: 'mail', name: 'Gmail' },
  { slug: 'google-calendar', legacyKey: 'calendar', name: 'Google Calendar' },
  { slug: 'slack', legacyKey: 'message', name: 'Slack' },
  { slug: 'notion', legacyKey: 'book', name: 'Notion' },
  { slug: 'hubspot', legacyKey: 'briefcase', name: 'HubSpot' },
  { slug: 'stripe', legacyKey: 'credit-card', name: 'Stripe' },
  { slug: 'quickbooks', legacyKey: 'receipt', name: 'QuickBooks' },
  { slug: 'google-sheets', legacyKey: 'table', name: 'Google Sheets' },
] as const;

describe('AppIcon', () => {
  it('keeps custom Gmail distinct', () => {
    const builtInView = render(
      <AppIcon iconKey="mail" slug="gmail" kind="composio" name="Gmail" className="h-10 w-10" />,
    );
    const customView = render(
      <AppIcon iconKey="mail" slug="gmail" kind="mcp_http" name="Gmail" className="h-10 w-10" />,
    );

    const builtIn = builtInView.container.firstElementChild as HTMLElement;
    const custom = customView.container.firstElementChild as HTMLElement;

    expect(custom.textContent).toBe('G');
    expect(custom.innerHTML).not.toBe(builtIn.innerHTML);
  });

  it('renders eight distinct local marks for production slugs and matches legacy icon keys', () => {
    const markHtmlBySlug = new Map<string, string>();

    for (const entry of BUILTIN_APPS) {
      const bySlug = render(
        <AppIcon
          iconKey="plug"
          slug={entry.slug}
          kind="composio"
          name={entry.name}
          className="h-10 w-10"
        />,
      );
      const byLegacy = render(
        <AppIcon iconKey={entry.legacyKey} name={entry.name} className="h-10 w-10" />,
      );

      const slugSvg = bySlug.container.querySelector('svg');
      const legacySvg = byLegacy.container.querySelector('svg');

      expect(slugSvg).not.toBeNull();
      expect(legacySvg).not.toBeNull();
      expect(slugSvg?.getAttribute('aria-hidden')).toBe('true');
      expect(slugSvg?.innerHTML).toBe(legacySvg?.innerHTML);
      markHtmlBySlug.set(entry.slug, slugSvg!.innerHTML);
    }

    expect(new Set(markHtmlBySlug.values()).size).toBe(8);
  });

  it('derives initials for custom Direct MCP connections including Unicode and falls back to plug when missing', () => {
    const sqlite = render(
      <AppIcon iconKey="terminal" kind="mcp_stdio" name="Local SQLite" className="h-10 w-10" />,
    );
    expect(sqlite.container.textContent).toBe('LS');

    const erp = render(
      <AppIcon iconKey="globe" kind="mcp_http" name="Northstar ERP" className="h-10 w-10" />,
    );
    expect(erp.container.textContent).toBe('NE');

    const unicodeSingle = render(
      <AppIcon iconKey="globe" kind="mcp_http" name="Éclair" className="h-10 w-10" />,
    );
    expect(unicodeSingle.container.textContent).toBe('É');

    const unicodeMulti = render(
      <AppIcon iconKey="globe" kind="mcp_http" name="東京 倉庫" className="h-10 w-10" />,
    );
    expect(unicodeMulti.container.textContent).toBe('東倉');

    const missingName = render(
      <AppIcon iconKey="terminal" kind="mcp_stdio" name="   " className="h-10 w-10" />,
    );
    expect(missingName.container.textContent).toBe('');
    expect(missingName.container.querySelector('path')).not.toBeNull();

    const noName = render(<AppIcon iconKey="plug" kind="mcp_http" className="h-10 w-10" />);
    expect(noName.container.textContent).toBe('');
    expect(noName.container.querySelector('path')).not.toBeNull();
  });

  it('renders a distinct monochrome globe mark for Minion Browser', () => {
    const globe = render(<AppIcon iconKey="globe" name="Minion Browser" className="h-4 w-4" />);
    const plug = render(<AppIcon iconKey="plug" className="h-4 w-4" />);
    const gmail = render(<AppIcon iconKey="mail" slug="gmail" className="h-4 w-4" />);

    const globeSvg = globe.container.querySelector('svg');
    expect(globeSvg).not.toBeNull();
    expect(globeSvg?.textContent).toBe('');
    expect(globeSvg?.innerHTML).not.toBe(plug.container.querySelector('svg')?.innerHTML);
    expect(globeSvg?.innerHTML).not.toBe(gmail.container.querySelector('svg')?.innerHTML);
  });
});
