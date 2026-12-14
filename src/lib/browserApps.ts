// Browser preview only. Desktop credentials and tool discovery stay in Rust.
import type {
  ActionApproval, AppToolSummary, AppAccessMode, BrowserRuntime, ComposioConfigStatus,
  ConnectComposioAppInput, ConnectComposioAppResult, ConnectedApp, DirectMcpAppInput,
  MinionAppPermission, StarterAppCatalogItem,
} from './api';
import { isBrowserApproval } from './approvalOrigin';

const BROWSER_STARTER_APPS: readonly StarterAppCatalogItem[] = [
  {
    slug: 'gmail',
    toolkit: 'gmail',
    name: 'Gmail',
    category: 'email',
    iconKey: 'mail',
    description: 'Read inbox threads and draft or send customer emails with your approval.',
    sampleReadAction: 'Search recent customer threads',
    sampleGatedAction: 'Send email reply (approval card)',
  },
  {
    slug: 'google-calendar',
    toolkit: 'googlecalendar',
    name: 'Google Calendar',
    category: 'calendar',
    iconKey: 'calendar',
    description: 'Check upcoming meetings and book or reschedule invites with your approval.',
    sampleReadAction: 'List this week’s meetings',
    sampleGatedAction: 'Send calendar invite (approval card)',
  },
  {
    slug: 'slack',
    toolkit: 'slack',
    name: 'Slack',
    category: 'messaging',
    iconKey: 'message',
    description: 'Follow channel updates and post team messages with your approval.',
    sampleReadAction: 'Read recent channel messages',
    sampleGatedAction: 'Post message to channel (approval card)',
  },
  {
    slug: 'notion',
    toolkit: 'notion',
    name: 'Notion',
    category: 'docs',
    iconKey: 'book',
    description: 'Search company docs and create or update pages with your approval.',
    sampleReadAction: 'Search wiki and notes',
    sampleGatedAction: 'Create or edit Notion page (approval card)',
  },
  {
    slug: 'hubspot',
    toolkit: 'hubspot',
    name: 'HubSpot',
    category: 'crm',
    iconKey: 'briefcase',
    description: 'Look up contacts and deals, and update pipeline stages with your approval.',
    sampleReadAction: 'Look up leads and pipeline',
    sampleGatedAction: 'Update deal or contact (approval card)',
  },
  {
    slug: 'stripe',
    toolkit: 'stripe',
    name: 'Stripe',
    category: 'payments',
    iconKey: 'credit-card',
    description: 'Review balances and invoices; refunds, charges, and payouts always pause for approval.',
    sampleReadAction: 'Check revenue and open invoices',
    sampleGatedAction: 'Issue refund or invoice (approval card)',
  },
  {
    slug: 'quickbooks',
    toolkit: 'quickbooks',
    name: 'QuickBooks',
    category: 'accounting',
    iconKey: 'receipt',
    description: 'Inspect cash flow, bills, and expenses; creating or paying entries requires approval.',
    sampleReadAction: 'Review profit and unpaid bills',
    sampleGatedAction: 'Create invoice or bill (approval card)',
  },
  {
    slug: 'google-sheets',
    toolkit: 'googlesheets',
    name: 'Google Sheets',
    category: 'spreadsheets',
    iconKey: 'table',
    description: 'Read KPI spreadsheets and append or update rows with your approval.',
    sampleReadAction: 'Read tracker rows',
    sampleGatedAction: 'Update spreadsheet cells (approval card)',
  },
];

function previewToolsForSlug(slug: string, name: string): AppToolSummary[] {
  switch (slug) {
    case 'gmail':
      return [
        { name: 'gmail_list_messages', title: 'List Messages', description: 'Search and read inbox threads', riskLevel: 'read' },
        { name: 'gmail_get_thread', title: 'Read Thread', description: 'Open an email thread', riskLevel: 'read' },
        { name: 'gmail_send_email', title: 'Send Email', description: 'Send an email from your Gmail account', riskLevel: 'send' },
      ];
    case 'stripe':
      return [
        { name: 'stripe_get_balance', title: 'Get Balance', description: 'Check current account balance', riskLevel: 'read' },
        { name: 'stripe_list_invoices', title: 'List Invoices', description: 'Review recent customer invoices', riskLevel: 'read' },
        { name: 'stripe_create_invoice', title: 'Create Invoice', description: 'Issue and send an invoice to a customer', riskLevel: 'money' },
        { name: 'stripe_create_refund', title: 'Create Refund', description: 'Refund a customer payment', riskLevel: 'money' },
      ];
    case 'slack':
      return [
        { name: 'slack_list_channels', title: 'List Channels', description: 'Read channel list and topics', riskLevel: 'read' },
        { name: 'slack_post_message', title: 'Post Message', description: 'Post a message to a Slack channel', riskLevel: 'send' },
      ];
    case 'hubspot':
      return [
        { name: 'hubspot_search_contacts', title: 'Search Contacts', description: 'Look up CRM contacts and companies', riskLevel: 'read' },
        { name: 'hubspot_update_deal', title: 'Update Deal', description: 'Update deal stage or value', riskLevel: 'write' },
      ];
    case 'quickbooks':
      return [
        { name: 'quickbooks_list_invoices', title: 'List Invoices', description: 'Inspect open invoices and receivables', riskLevel: 'read' },
        { name: 'quickbooks_create_invoice', title: 'Create Invoice', description: 'Create a customer invoice', riskLevel: 'money' },
      ];
    default:
      return [
        { name: `${slug}_list_items`, title: `List ${name} Items`, description: `Read records from ${name}`, riskLevel: 'read' },
        { name: `${slug}_update_item`, title: `Update ${name}`, description: `Update records in ${name}`, riskLevel: 'write' },
      ];
  }
}

export async function listStarterApps(): Promise<StarterAppCatalogItem[]> {
  return [...BROWSER_STARTER_APPS];
}

export async function getComposioStatus({ readBrowserDb }: BrowserRuntime): Promise<ComposioConfigStatus> {
  const key = readBrowserDb().composioMaskedKey;
  return { configured: Boolean(key), maskedKey: key };
}

export async function setComposioApiKey({ readBrowserDb, writeBrowserDb }: BrowserRuntime, apiKey: string): Promise<ComposioConfigStatus> {
  const trimmed = apiKey.trim();
  const masked = !trimmed
    ? null
    : trimmed.length <= 12
      ? '••••••'
      : `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
  const db = readBrowserDb();
  writeBrowserDb({
    ...db,
    composioMaskedKey: masked,
    connectedApps: db.connectedApps.map((app) =>
      app.kind === 'composio' && (!masked || masked !== db.composioMaskedKey)
        ? { ...app, status: 'needs_auth', tools: [], lastError: null, updatedAt: Date.now() }
        : app,
    ),
  });
  return { configured: Boolean(masked), maskedKey: masked };
}

export async function listConnectedApps({ readBrowserDb }: BrowserRuntime): Promise<ConnectedApp[]> {
  return [...readBrowserDb().connectedApps];
}

export async function connectComposioApp({ readBrowserDb, writeBrowserDb, slugifyName, randomHexId }: BrowserRuntime,
  input: ConnectComposioAppInput,
): Promise<ConnectComposioAppResult> {
  const db = readBrowserDb();
  if (!db.composioMaskedKey) {
    throw new Error('Save your Composio API key first to connect starter business apps.');
  }
  const slug = slugifyName(input.name || input.toolkit);
  const now = Date.now();
  const tools = previewToolsForSlug(slug, input.name);
  const existing = db.connectedApps.find((a) => a.slug === slug && a.kind === 'composio');
  const app: ConnectedApp = existing
    ? {
        ...existing,
        name: input.name.trim(),
        category: input.category ?? existing.category,
        iconKey: input.iconKey ?? existing.iconKey,
        status: 'connected',
        tools,
        lastTestedAt: now,
        lastError: null,
        updatedAt: now,
      }
    : {
        id: randomHexId(),
        kind: 'composio',
        slug,
        name: input.name.trim(),
        category: input.category ?? 'custom',
        iconKey: input.iconKey ?? 'plug',
        status: 'connected',
        configJson: JSON.stringify({ toolkit: input.toolkit }),
        tools,
        lastTestedAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
  writeBrowserDb({
    ...db,
    connectedApps: existing
      ? db.connectedApps.map((a) => (a.id === app.id ? app : a))
      : [...db.connectedApps, app],
  });
  return { app, signInOpened: false };
}

export async function saveDirectMcpApp({ readBrowserDb, writeBrowserDb, slugifyName, randomHexId }: BrowserRuntime, input: DirectMcpAppInput): Promise<ConnectedApp> {
  const name = input.name.trim();
  if (!name) throw new Error('App name is required.');
  if (input.kind === 'mcp_http') {
    const url = (input.url ?? '').trim();
    if (!/^https?:\/\/\S+/i.test(url)) {
      throw new Error('Server address must start with https:// or http://.');
    }
  } else if (!(input.command ?? '').trim()) {
    throw new Error('Enter a valid command name or path.');
  }

  const db = readBrowserDb();
  const now = Date.now();
  const existing = input.id ? db.connectedApps.find((a) => a.id === input.id) : undefined;
  if (input.id && !existing) throw new Error('This connection was removed.');
  const base = slugifyName(name);
  const reserved = BROWSER_STARTER_APPS.some(a => a.slug === base) ||
    db.connectedApps.some(a => a.slug === base);
  const slug = existing?.slug ?? (reserved ? base + '-' + randomHexId().slice(0, 6) : base);
  const configJson = existing && !input.replaceSecrets ? existing.configJson :
    input.kind === 'mcp_http'
      ? JSON.stringify({
          url: (input.url ?? '').trim(),
          hasSecretHeaders: Object.keys(input.headers ?? {}).length > 0,
          headerNames: Object.keys(input.headers ?? {}),
        })
      : JSON.stringify({
          command: (input.command ?? '').trim(),
          args: input.args ?? [],
          hasSecretEnv: Object.keys(input.env ?? {}).length > 0,
          envNames: Object.keys(input.env ?? {}),
        });
  const tools = previewToolsForSlug(slug, name);
  const app: ConnectedApp = existing
    ? {
        ...existing,
        name,
        category: input.category ?? existing.category,
        iconKey: input.iconKey ?? existing.iconKey,
        status: 'connected',
        configJson,
        tools,
        lastTestedAt: now,
        lastError: null,
        updatedAt: now,
      }
    : {
        id: randomHexId(),
        kind: input.kind,
        slug,
        name,
        category: input.category ?? 'custom',
        iconKey: input.iconKey ?? 'plug',
        status: 'connected',
        configJson,
        tools,
        lastTestedAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
  writeBrowserDb({
    ...db,
    connectedApps: existing
      ? db.connectedApps.map((a) => (a.id === app.id ? app : a))
      : [...db.connectedApps, app],
  });
  return app;
}

export async function testConnectedApp({ readBrowserDb, writeBrowserDb }: BrowserRuntime, appId: string): Promise<ConnectedApp> {
  const db = readBrowserDb();
  const existing = db.connectedApps.find((a) => a.id === appId);
  if (!existing) throw new Error('Connected app was not found.');
  if (existing.kind === 'composio' && !db.composioMaskedKey) {
    throw new Error('Save your Composio API key first.');
  }
  const now = Date.now();
  const updated: ConnectedApp = {
    ...existing,
    status: 'connected',
    tools: existing.tools.length > 0 ? existing.tools : previewToolsForSlug(existing.slug, existing.name),
    lastTestedAt: now,
    lastError: null,
    updatedAt: now,
  };
  writeBrowserDb({
    ...db,
    connectedApps: db.connectedApps.map((a) => (a.id === appId ? updated : a)),
  });
  return updated;
}

export async function deleteConnectedApp({ readBrowserDb, writeBrowserDb }: BrowserRuntime, appId: string): Promise<void> {
  const db = readBrowserDb();
  writeBrowserDb({
    ...db,
    connectedApps: db.connectedApps.filter((a) => a.id !== appId),
    minionAppPermissions: db.minionAppPermissions.filter((p) => p.appId !== appId),
  });
}

export async function listAllMinionAppPermissions({ readBrowserDb }: BrowserRuntime): Promise<MinionAppPermission[]> {
  return [...readBrowserDb().minionAppPermissions];
}

export async function setMinionAppPermission({ readBrowserDb, writeBrowserDb }: BrowserRuntime,
  minionId: string,
  appId: string,
  accessMode: AppAccessMode,
): Promise<MinionAppPermission | null> {
  const db = readBrowserDb();
  const remaining = db.minionAppPermissions.filter(
    (p) => !(p.minionId === minionId && p.appId === appId),
  );
  if (accessMode === 'off') {
    writeBrowserDb({ ...db, minionAppPermissions: remaining });
    return null;
  }
  const perm: MinionAppPermission = {
    minionId,
    appId,
    accessMode,
    updatedAt: Date.now(),
  };
  writeBrowserDb({ ...db, minionAppPermissions: [...remaining, perm] });
  return perm;
}

export async function listThreadApprovals({ readBrowserDb }: BrowserRuntime, threadId: string): Promise<ActionApproval[]> {
  return readBrowserDb().actionApprovals.filter((a) => a.threadId === threadId);
}

export async function listChannelApprovals({ readBrowserDb }: BrowserRuntime, channelId: string): Promise<ActionApproval[]> {
  return readBrowserDb().actionApprovals.filter((a) => a.channelId === channelId);
}

export async function listPendingApprovals({ readBrowserDb }: BrowserRuntime): Promise<ActionApproval[]> {
  return readBrowserDb().actionApprovals.filter(
    (a) => a.status === 'pending' || a.status === 'approved' || a.status === 'running',
  );
}

export async function decideActionApproval({ readBrowserDb, writeBrowserDb, emitBrowserApprovalEvent, browserPendingApprovalResolvers }: BrowserRuntime,
  approvalId: string,
  approved: boolean,
  note?: string | null,
): Promise<ActionApproval> {
  const db = readBrowserDb();
  const existing = db.actionApprovals.find((a) => a.id === approvalId);
  if (!existing) throw new Error('Approval card was not found.');
  if (existing.status !== 'pending') return existing;

  const now = Date.now();
  let revokedReason: string | null = null;
  if (approved) {
    if (isBrowserApproval(existing)) {
      if (
        !existing.minionId ||
        db.minionBrowserSettings[existing.minionId]?.accessMode !== 'interactive'
      ) {
        revokedReason = 'Browser permission changed. Action cancelled.';
      }
    } else {
      const app = existing.appId
        ? db.connectedApps.find((a) => a.id === existing.appId)
        : undefined;
      const perm =
        existing.minionId && existing.appId
          ? db.minionAppPermissions.find(
              (p) => p.minionId === existing.minionId && p.appId === existing.appId,
            )
          : undefined;
      if (!app || app.status !== 'connected') {
        revokedReason = `${existing.appName} is no longer connected. Action cancelled.`;
      } else if (perm?.accessMode !== 'ask_to_act') {
        revokedReason = `${existing.minionName} no longer has Can act access for ${app.name}. Action cancelled.`;
      }
    }
  }

  const revoked = revokedReason !== null;
  const cleanNote = note?.trim() ? note.trim() : null;
  const updated: ActionApproval = {
    ...existing,
    status: revoked ? 'cancelled' : approved ? 'completed' : 'declined',
    decisionNote: cleanNote,
    resultSummary: revoked
      ? revokedReason
      : approved
        ? `${existing.actionTitle} completed in ${existing.appName}.`
        : cleanNote
          ? `Declined by owner: ${cleanNote}`
          : 'Declined by owner.',
    decidedAt: now,
    completedAt: now,
  };
  writeBrowserDb({
    ...db,
    actionApprovals: db.actionApprovals.map((a) => (a.id === approvalId ? updated : a)),
  });
  emitBrowserApprovalEvent({ kind: 'updated', approval: updated });

  const resolver = browserPendingApprovalResolvers.get(approvalId);
  if (resolver) {
    browserPendingApprovalResolvers.delete(approvalId);
    resolver(approved && !revoked, cleanNote);
  }
  return updated;
}
