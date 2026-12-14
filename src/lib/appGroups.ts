import type { ConnectedApp, StarterAppCatalogItem } from './api';

export interface GroupedApps {
  connected: ConnectedApp[];
  available: StarterAppCatalogItem[];
  custom: ConnectedApp[];
}

const appSummaries: Record<string, string> = {
  gmail: 'Inbox and email drafts',
  'google-calendar': 'Meetings and invitations',
  slack: 'Channels and messages',
  notion: 'Company notes and briefs',
  hubspot: 'Contacts and sales pipeline',
  stripe: 'Payments and refunds',
  quickbooks: 'Invoices and payments',
  'google-sheets': 'Shared tables and reports',
};

export function starterSummary(item: StarterAppCatalogItem): string {
  return appSummaries[item.slug] ?? item.description;
}

export function isAppAttention(app: ConnectedApp): boolean {
  return app.status === 'needs_auth' || app.status === 'error' || app.status === 'disabled';
}

export function getCustomPublicDescription(app: ConnectedApp): string {
  return app.kind === 'mcp_http' ? 'Direct MCP · Remote URL' : 'Direct MCP · Local command';
}

export function parseDirectSummary(app: ConnectedApp): string {
  try {
    const parsed = JSON.parse(app.configJson) as {
      url?: string;
      command?: string;
    };
    if (app.kind === 'mcp_http' && parsed.url) return new URL(parsed.url).origin;
    if (app.kind === 'mcp_stdio' && parsed.command) {
      const file = parsed.command.split(/[\\/]/).pop();
      if (file) return file;
    }
  } catch {
    // ignore malformed config
  }
  return app.kind === 'mcp_http' ? 'Remote MCP server' : 'Local MCP command';
}

export function groupApps(
  catalogue: StarterAppCatalogItem[],
  apps: ConnectedApp[],
  query: string,
): GroupedApps {
  const normalizedQuery = query.trim().toLowerCase();
  const catalogueBySlug = new Map<string, StarterAppCatalogItem>();
  for (const item of catalogue) {
    catalogueBySlug.set(item.slug, item);
  }

  // Join built-in starter apps by slug strictly for Composio connections.
  const composioBySlug = new Map<string, ConnectedApp>();
  const extraComposio: ConnectedApp[] = [];
  const customAll: ConnectedApp[] = [];

  for (const app of apps) {
    if (app.kind === 'composio') {
      if (catalogueBySlug.has(app.slug) && !composioBySlug.has(app.slug)) {
        composioBySlug.set(app.slug, app);
      } else {
        extraComposio.push(app);
      }
    } else {
      // Keep Direct MCP connections in Custom by ID, never joined with built-in slugs.
      customAll.push(app);
    }
  }

  const connectedAll: ConnectedApp[] = [];
  const availableAll: StarterAppCatalogItem[] = [];
  for (const item of catalogue) {
    const existing = composioBySlug.get(item.slug);
    if (existing) {
      connectedAll.push(existing);
    } else {
      availableAll.push(item);
    }
  }
  connectedAll.push(...extraComposio);

  if (!normalizedQuery) {
    return {
      connected: connectedAll,
      available: availableAll,
      custom: customAll,
    };
  }

  const matches = (...fields: string[]): boolean =>
    fields.some((field) => field.toLowerCase().includes(normalizedQuery));

  return {
    connected: connectedAll.filter((app) => {
      const cat = catalogueBySlug.get(app.slug);
      return cat ? matches(app.name, cat.description, starterSummary(cat)) : matches(app.name);
    }),
    available: availableAll.filter((item) => matches(item.name, item.description, starterSummary(item))),
    custom: customAll.filter((app) => matches(app.name, getCustomPublicDescription(app))),
  };
}
