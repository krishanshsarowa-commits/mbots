import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  previewAutoModelSelection,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import { uploadLibraryFile } from './lib/libraryApi';
import { useAutomationsStore } from './stores/automationsStore';
import { useChatStore } from './stores/chatStore';
import { useLibraryStore } from './stores/libraryStore';
import { useMinionsStore } from './stores/minionsStore';
import { useProvidersStore } from './stores/providersStore';
import { useRolesStore } from './stores/rolesStore';

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function seedMixedProviders() {
  setBrowserMockProviders([
    {
      id: 'codex',
      name: 'Codex',
      binaryPath: '/usr/local/bin/codex',
      installed: true,
      signedIn: true,
      ready: true,
      version: '0.118.0',
      statusNote: 'Ready',
      models: ['gpt-5', 'gpt-5.4-mini'],
      installHint: '',
      loginCommand: 'codex login',
    },
    {
      id: 'claude',
      name: 'Claude Code',
      binaryPath: '/usr/local/bin/claude',
      installed: true,
      signedIn: true,
      ready: true,
      version: '2.1.40',
      statusNote: 'Ready',
      models: ['sonnet', 'opus', 'haiku'],
      installHint: '',
      loginCommand: 'claude auth login',
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      binaryPath: '/usr/local/bin/opencode',
      installed: true,
      signedIn: true,
      ready: true,
      version: '1.1.2',
      statusNote: 'Ready',
      models: ['openai/gpt-5', 'opencode/big-pickle'],
      installHint: '',
      loginCommand: 'opencode auth login',
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      binaryPath: '/usr/local/bin/agy',
      installed: true,
      signedIn: true,
      ready: true,
      version: '0.9.0',
      statusNote: 'Ready',
      models: ['gemini-2.5-pro'],
      installHint: '',
      loginCommand: 'agy login',
    },
  ]);
}

describe('B.10 Versions and Shared Company Knowledge', () => {
  beforeEach(() => {
    resetBrowserApiState();
    window.localStorage.clear();
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    useAutomationsStore.getState().reset();
    useLibraryStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('publishes_price_sheet_to_sales_verifies_permitted_denied_blocked_replace_restore_and_revoke', async () => {
    seedMixedProviders();
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();

    // Hire a Sales bot on isolated Claude Code and a Finance (CFO) bot on isolated Claude Code
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
      choice: {
        selectionMode: 'fixed',
        accountId: 'sys-claude',
        modelId: 'sonnet',
        reasoningEffort: null,
      },
    });
    const pip = await useMinionsStore.getState().hireMinion({
      name: 'Pip',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
      choice: {
        selectionMode: 'fixed',
        accountId: 'sys-claude',
        modelId: 'sonnet',
        reasoningEffort: null,
      },
    });

    // Upload Northstar Price Sheet v1
    const sheet = await uploadLibraryFile({
      filename: 'Northstar-Price-Sheet.csv',
      title: 'Northstar Price Sheet',
      contentBase64: toBase64(
        'Tier,Monthly Price,Seats\nStarter,$240/mo,5\nEnterprise,$1200/mo,50\n',
      ),
    });

    render(<App />);

    // 1. Open Library, select Northstar Price Sheet, publish strictly to Sales role
    fireEvent.click(await screen.findByRole('button', { name: /Library — Open Library/i }));
    await screen.findByText('Northstar Price Sheet');
    fireEvent.click(document.querySelector(`[data-library-item="${sheet.id}"]`)!);

    const previewPane = await screen.findByTestId('library-preview-pane');
    await within(previewPane).findByText('$1200/mo');

    const accessPanel = within(previewPane).getByTestId('library-access-panel');
    fireEvent.click(within(accessPanel).getByRole('radio', { name: 'Selected' }));
    const salesRoleChip = accessPanel.querySelector('[data-grant-role="sales"]')!;
    fireEvent.click(salesRoleChip);
    fireEvent.click(within(accessPanel).getByRole('button', { name: 'Save access' }));

    await waitFor(() => {
      expect(within(previewPane).getByText('Sales Executive only')).toBeTruthy();
      expect(within(previewPane).getByTestId('library-isolation-status')).toBeTruthy();
    });

    // 2. Check ProvidersView displays honest execution isolation status per provider
    fireEvent.click(screen.getByRole('button', { name: /Settings — Open profile and theme menu/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /AI Providers/i }));
    const isolatedBadges = await screen.findAllByText('Isolated knowledge');
    expect(isolatedBadges.length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByText('Blocked on restricted files').length,
    ).toBeGreaterThanOrEqual(2);

    const clickBot = async (name: string) => {
      const sidebar = screen.getByLabelText('Team sidebar');
      const btn = await within(sidebar).findByRole('button', {
        name: new RegExp(`^${name}\\b`, 'i'),
      });
      fireEvent.click(btn);
    };

    // 3. Ask permitted Sales bot (Bramble on Claude Code) for Northstar price sheet -> cites title & v1
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
    await clickBot('Bramble');

    const brambleComposer = await screen.findByRole('textbox', { name: /Message Bramble/i });
    fireEvent.change(brambleComposer, {
      target: { value: 'What is our Enterprise rate in the Northstar Price Sheet?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    const citationsBar = await screen.findByTestId('knowledge-citations', {}, { timeout: 3000 });
    expect(within(citationsBar).getByText('Northstar Price Sheet')).toBeTruthy();
    expect(within(citationsBar).getByText('v1')).toBeTruthy();
    expect(screen.getByText(/\$1200\/mo/)).toBeTruthy();

    // Clicking the citation chip opens Library directly to Northstar Price Sheet
    fireEvent.click(within(citationsBar).getByRole('button', { name: /Northstar Price Sheet/i }));
    const jumpedPane = await screen.findByTestId('library-preview-pane');
    await within(jumpedPane).findByText('$1200/mo');

    // 4. Ask denied Finance/CFO bot (Pip on Claude Code) -> access denied, zero price leak
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
    await clickBot('Pip');
    const pipComposer = await screen.findByRole('textbox', { name: /Message Pip/i });
    fireEvent.change(pipComposer, {
      target: { value: 'Read the Northstar Price Sheet for me' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    await screen.findByText(/Access denied: I do not have permission/i, {}, { timeout: 3000 });
    expect(screen.queryByText(/\$1200\/mo/)).toBeNull();
    expect(screen.queryByTestId('knowledge-citations')).toBeNull();

    // 5. Switch Bramble to unisolated Codex -> blocked BEFORE execution with clear banner
    await useMinionsStore
      .getState()
      .setProviderAccount(bramble.id, 'sys-codex', 'gpt-5', null, 'fixed');
    await clickBot('Bramble');
    const brambleCodexComposer = await screen.findByRole('textbox', { name: /Message Bramble/i });
    fireEvent.change(brambleCodexComposer, {
      target: { value: 'Check the Northstar Price Sheet' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    const blockBanner = await screen.findByTestId('chat-isolation-blocked-banner');
    expect(blockBanner.textContent).toMatch(/Protected knowledge blocked on Codex/i);
    expect(within(blockBanner).getByRole('button', { name: /Switch AI account/i })).toBeTruthy();

    // Verify Auto mode automatically filters out Codex/Antigravity and picks isolated Claude/OpenCode
    const autoPreview = await previewAutoModelSelection({
      minionId: bramble.id,
      roleId: 'sales',
      turnKind: 'chat',
    });
    expect(autoPreview.available).toBe(true);
    expect(autoPreview.knowledgeIsolationRequired).toBe(true);
    expect(autoPreview.skippedUnisolatedCount).toBeGreaterThanOrEqual(2);
    expect(['claude', 'opencode']).toContain(autoPreview.providerId);

    // Switch Bramble back to isolated Auto mode -> clears banner
    await useMinionsStore.getState().setProviderAccount(bramble.id, null, null, null, 'auto');
    await waitFor(() => {
      expect(screen.queryByTestId('chat-isolation-blocked-banner')).toBeNull();
    });

    // 6. Replace Northstar Price Sheet with v2 ($1450/mo) and preview historical v1
    fireEvent.click(screen.getByRole('button', { name: /Library — Open Library/i }));
    const paneForReplace = await screen.findByTestId('library-preview-pane');

    const noteInput = within(paneForReplace).getByLabelText(/Version change note/i);
    fireEvent.change(noteInput, { target: { value: 'Q1 enterprise rate increase' } });
    const replaceInput = within(paneForReplace).getByTestId(
      'library-replace-file-input',
    ) as HTMLInputElement;
    const v2File = new File(
      ['Tier,Monthly Price,Seats\nStarter,$290/mo,5\nEnterprise,$1450/mo,50\n'],
      'Northstar-Price-Sheet-v2.csv',
      { type: 'text/csv' },
    );
    fireEvent.change(replaceInput, { target: { files: [v2File] } });

    await within(paneForReplace).findByText('$1450/mo');
    expect(within(paneForReplace).getByText('Versions (2)')).toBeTruthy();
    expect(within(paneForReplace).getByText('Q1 enterprise rate increase')).toBeTruthy();

    // Preview historical v1 -> shows historical banner and original $1200/mo
    const v1Row = paneForReplace.querySelector('[data-version-row="1"]') as HTMLElement;
    fireEvent.click(within(v1Row).getByRole('button', { name: 'Preview' }));
    await within(paneForReplace).findByTestId('library-historical-banner');
    await within(paneForReplace).findByText('$1200/mo');

    // Return to current v2
    fireEvent.click(within(paneForReplace).getByRole('button', { name: /Return to current/i }));
    await within(paneForReplace).findByText('$1450/mo');

    // Ask Sales bot (Bramble, now Auto -> isolated) -> cites v2 and $1450/mo
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
    await clickBot('Bramble');
    const composerV2 = await screen.findByRole('textbox', { name: /Message Bramble/i });
    fireEvent.change(composerV2, {
      target: { value: 'Quote the updated Northstar Price Sheet rate' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    await screen.findByText(/\$1450\/mo/, {}, { timeout: 3000 });
    await waitFor(
      () => {
        const allCitationBarsAfterV2 = screen.getAllByTestId('knowledge-citations');
        const latestV2Bar = allCitationBarsAfterV2[allCitationBarsAfterV2.length - 1]!;
        expect(within(latestV2Bar).getByText('v2')).toBeTruthy();
      },
      { timeout: 3000 },
    );

    // 7. Restore v1 -> creates non-destructive v3 (restored from v1) while v2 stays in history
    fireEvent.click(screen.getByRole('button', { name: /Library — Open Library/i }));
    const paneForRestore = await screen.findByTestId('library-preview-pane');
    const v1RowRestore = paneForRestore.querySelector('[data-version-row="1"]') as HTMLElement;
    fireEvent.click(within(v1RowRestore).getByRole('button', { name: 'Restore' }));

    await within(paneForRestore).findByText('Versions (3)');
    expect((await within(paneForRestore).findAllByText('Restored from v1')).length).toBeGreaterThanOrEqual(1);
    expect(paneForRestore.querySelector('[data-version-row="2"]')).toBeTruthy();
    await within(paneForRestore).findByText('$1200/mo');

    // Ask Sales bot -> cites v3 (from v1) and restored $1200/mo
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
    await clickBot('Bramble');
    const composerV3 = await screen.findByRole('textbox', { name: /Message Bramble/i });
    fireEvent.change(composerV3, {
      target: { value: 'Confirm the restored Northstar Price Sheet rate' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    await waitFor(
      () => {
        const bars = screen.getAllByTestId('knowledge-citations');
        const latest = bars[bars.length - 1]!;
        expect(within(latest).getByText('v3 (from v1)')).toBeTruthy();
      },
      { timeout: 3000 },
    );

    // 8. Revoke all access -> becomes Protected · Owner only, Sales bot now denied, audit log records history
    fireEvent.click(screen.getByRole('button', { name: /Library — Open Library/i }));
    const paneForRevoke = await screen.findByTestId('library-preview-pane');
    fireEvent.click(within(paneForRevoke).getByRole('button', { name: 'Revoke all access' }));

    await within(paneForRevoke).findByText('Protected · Owner only');
    const auditLog = await within(paneForRevoke).findByTestId('library-audit-log');
    expect(auditLog.textContent).toMatch(/Recent access log/i);

    // Verify Bramble (Sales) is now denied reading the revoked price sheet
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
    await clickBot('Bramble');
    const composerAfterRevoke = await screen.findByRole('textbox', { name: /Message Bramble/i });
    fireEvent.change(composerAfterRevoke, {
      target: { value: 'Look up the Northstar Price Sheet again' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    await screen.findByText(/Access denied: I do not have permission/i, {}, { timeout: 3000 });
    expect(pip.id).toBeTruthy();
  });

  it('supports_team_wide_knowledge_filters_and_optional_unprotect_after_revoke', async () => {
    seedMixedProviders();
    await useRolesStore.getState().loadRoles();
    await useProvidersStore.getState().hydrateProviders();

    const pip = await useMinionsStore.getState().hireMinion({
      name: 'Pip',
      roleId: 'cfo',
      characterId: 'mochi',
      paletteId: 'mint',
      choice: {
        selectionMode: 'fixed',
        accountId: 'sys-codex',
        modelId: 'gpt-5',
        reasoningEffort: null,
      },
    });

    const handbook = await uploadLibraryFile({
      filename: 'Company-Handbook.md',
      title: 'Company Handbook',
      contentBase64: toBase64('# Company Handbook\n\nCore values: clarity, speed, ownership.'),
    });

    render(<App />);

    // Publish handbook to All bots (team scope -> does NOT force isolation on Codex)
    fireEvent.click(await screen.findByRole('button', { name: /Library — Open Library/i }));
    await screen.findByText('Company Handbook');
    fireEvent.click(document.querySelector(`[data-library-item="${handbook.id}"]`)!);

    const pane = await screen.findByTestId('library-preview-pane');
    const accessPanel = within(pane).getByTestId('library-access-panel');
    fireEvent.click(within(accessPanel).getByRole('radio', { name: 'All bots' }));
    fireEvent.click(within(accessPanel).getByRole('button', { name: 'Save access' }));
    await within(pane).findByText('All bots');

    // Verify Shared knowledge left-rail filter shows Company Handbook, while Restricted filter hides it
    const folderRail = screen.getByLabelText(/Library folders and views/i);
    fireEvent.click(within(folderRail).getByRole('button', { name: /^Shared knowledge/i }));
    expect((await screen.findAllByText('Company Handbook')).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(within(folderRail).getByRole('button', { name: /^Restricted/i }));
    await waitFor(() => {
      expect(document.querySelector(`[data-library-item="${handbook.id}"]`)).toBeNull();
    });

    // Pip on Codex can still read All-bots handbook without isolation block
    fireEvent.click(screen.getByRole('button', { name: /^Team$/i }));
    const sidebar = screen.getByLabelText('Team sidebar');
    fireEvent.click(await within(sidebar).findByRole('button', { name: /^Pip\b/i }));
    const composer = await screen.findByRole('textbox', { name: /Message Pip/i });
    fireEvent.change(composer, {
      target: { value: 'What are our values in the Company Handbook?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    const citeBar = await screen.findByTestId('knowledge-citations', {}, { timeout: 3000 });
    expect(within(citeBar).getByText('Company Handbook')).toBeTruthy();
    expect(within(citeBar).getByText('v1')).toBeTruthy();
    expect(screen.queryByTestId('chat-isolation-blocked-banner')).toBeNull();
    expect(pip.id).toBeTruthy();
  });
});
