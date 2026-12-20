import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  letGoMinion,
  listThreads,
  resetBrowserApiState,
  saveAutomation,
  saveBrowserWorkflow,
  setBrowserMockProviders,
} from './lib/api';
import {
  createLibraryFolder,
  saveDeliverableToLibrary,
  uploadLibraryFile,
} from './lib/libraryApi';
import { BROWSER_LIBRARY_STORAGE_KEY } from './lib/browserLibrary';
import { getSetting } from './lib/tauri';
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

// 1×1 genuine red PNG (full original color test)
const TINY_RED_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function seedProviders() {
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
  ]);
}

describe('B.09 Library for uploads and bot outputs', () => {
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

  it('finds_proposal_and_sheet_by_all_facets_switches_grid_list_and_previews_safely', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    const mochi = await useMinionsStore.getState().hireMinion({
      name: 'Mochi',
      roleId: 'analyst',
      characterId: 'mochi',
      paletteId: 'lilac',
    });

    const brambleThreads = await listThreads(bramble.id);
    const mainThread = brambleThreads[0]!;

    // Create a Show Me workflow & schedule linked to Bramble's proposal
    const workflow = await saveBrowserWorkflow({
      minionId: bramble.id,
      name: 'Account Expansion Prep',
      description: 'Gather renewal figures',
      startUrl: 'https://crm.example.com',
      steps: [
        {
          id: 's1',
          kind: 'navigate',
          label: 'Open account page',
          url: 'https://crm.example.com/acme',
          sensitive: false,
        },
      ],
    });
    const auto = await saveAutomation({
      minionId: bramble.id,
      name: 'Weekly Proposal Digest',
      prompt: 'Draft renewal proposals',
      workflowId: workflow.id,
      scheduleKind: 'weekly',
      scheduleTime: '09:00',
      scheduleDays: [1],
      deliveryMode: 'briefing_and_chat',
    });

    const dealsFolder = await createLibraryFolder('Q4 Deals');
    const brandFolder = await createLibraryFolder('Brand Assets');

    // Upload CSV sheet
    const sheet = await uploadLibraryFile({
      filename: 'q4-revenue-sheet.csv',
      title: 'Q4 Revenue Sheet',
      folderId: dealsFolder.id,
      contentBase64: toBase64(
        'Region,"Notes, Q4",ARR\nEMEA,"Strong renewal",148000\nNorth America,Expansion,210000\n',
      ),
    });

    // Save generated proposal from Bramble with thread + workflow + schedule provenance
    const proposal = await saveDeliverableToLibrary({
      minionId: bramble.id,
      title: 'Acme Expansion Proposal',
      content:
        '# Acme Expansion Proposal\n\nProjected ARR reaches **$358,000** across EMEA and North America.',
      filename: 'acme-expansion-proposal.md',
      folderId: dealsFolder.id,
      threadId: mainThread.id,
      messageId: 'msg-prop-1',
      automationId: auto.id,
      automationName: auto.name,
      workflowId: workflow.id,
      workflowName: workflow.name,
    });

    // Upload real PNG, safe SVG (with script tag to prove isolation), and binary PDF
    const pngItem = await uploadLibraryFile({
      filename: 'hero-banner.png',
      title: 'Hero Banner',
      folderId: brandFolder.id,
      contentBase64: TINY_RED_PNG_BASE64,
    });
    const svgItem = await uploadLibraryFile({
      filename: 'vector-mark.svg',
      title: 'Vector Mark',
      folderId: brandFolder.id,
      contentBase64: toBase64(
        '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>window.__svgPwned=true</script><rect width="40" height="40" fill="#d71921"/></svg>',
      ),
    });
    const pdfItem = await uploadLibraryFile({
      filename: 'signed-msa.pdf',
      title: 'Signed MSA',
      contentBase64: toBase64('%PDF-1.4 fake binary payload'),
    });

    // Backdate an older output from Mochi to 45 days ago to verify Recent Activity filtering
    const oldNote = await saveDeliverableToLibrary({
      minionId: mochi.id,
      title: 'Q2 Retrospective',
      content: 'Historical quarterly notes from Q2.',
    });
    const rawLib = JSON.parse(window.localStorage.getItem(BROWSER_LIBRARY_STORAGE_KEY)!);
    const oldEntry = rawLib.items.find((i: { id: string }) => i.id === oldNote.id);
    oldEntry.modifiedAt = Date.now() - 45 * 86_400_000;
    window.localStorage.setItem(BROWSER_LIBRARY_STORAGE_KEY, JSON.stringify(rawLib));

    // Seed an unsent draft in Bramble's main thread to prove Library navigation preserves drafts
    useChatStore.getState().setDraft(mainThread.id, 'Keep this unsent proposal follow-up draft.');

    render(<App />);

    // Open Library from primary rail
    const libraryRailBtn = await screen.findByRole('button', {
      name: /Library — Open Library/i,
    });
    fireEvent.click(libraryRailBtn);

    await screen.findByText('Acme Expansion Proposal');
    expect(screen.getByText('Q4 Revenue Sheet')).toBeTruthy();
    expect(screen.getByText('Hero Banner')).toBeTruthy();
    expect(screen.getByTestId('library-grid')).toBeTruthy();

    // 1. Search by content snippet ("358,000")
    const searchInput = screen.getByRole('textbox', { name: /Search library/i });
    fireEvent.change(searchInput, { target: { value: '358,000' } });
    await waitFor(() => {
      expect(screen.getByText('Acme Expansion Proposal')).toBeTruthy();
      expect(screen.queryByText('Q4 Revenue Sheet')).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: /Clear search/i }));
    await screen.findByText('Q4 Revenue Sheet');

    // 2. Filter by folder ("Q4 Deals")
    const folderRail = screen.getByLabelText(/Library folders and views/i);
    fireEvent.click(within(folderRail).getByRole('button', { name: /^Q4 Deals/i }));
    await waitFor(() => {
      expect(screen.getByText('Acme Expansion Proposal')).toBeTruthy();
      expect(screen.getByText('Q4 Revenue Sheet')).toBeTruthy();
      expect(screen.queryByText('Hero Banner')).toBeNull();
    });

    // 3. Combine with file type ("spreadsheet")
    fireEvent.change(screen.getByLabelText(/Filter by file type/i), {
      target: { value: 'spreadsheet' },
    });
    await waitFor(() => {
      expect(screen.getByText('Q4 Revenue Sheet')).toBeTruthy();
      expect(screen.queryByText('Acme Expansion Proposal')).toBeNull();
    });

    // Clear filters
    fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    await screen.findByText('Q2 Retrospective');

    // 4. Filter by recent activity ("Last 30 days") -> excludes 45-day-old Q2 Retrospective
    fireEvent.change(screen.getByLabelText(/Filter by recent activity/i), {
      target: { value: '30d' },
    });
    await waitFor(() => {
      expect(screen.getByText('Acme Expansion Proposal')).toBeTruthy();
      expect(screen.queryByText('Q2 Retrospective')).toBeNull();
    });

    // 5. Filter by bot (Bramble) & workflow ("Account Expansion Prep")
    fireEvent.change(screen.getByLabelText(/Filter by bot/i), {
      target: { value: `active:${bramble.id}` },
    });
    fireEvent.change(screen.getByLabelText(/Filter by workflow or schedule/i), {
      target: { value: `workflow:${workflow.id}` },
    });
    await waitFor(() => {
      expect(screen.getByText('Acme Expansion Proposal')).toBeTruthy();
      expect(screen.queryByText('Q4 Revenue Sheet')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    await screen.findByText('Signed MSA');

    // 6. Switch Grid -> List and verify persistence in settings
    fireEvent.click(screen.getByRole('button', { name: /List view/i }));
    await screen.findByTestId('library-list');
    expect(await getSetting('library_view_mode')).toBe('list');

    // 7. Preview CSV sheet (RFC-4180 table)
    fireEvent.click(document.querySelector(`[data-library-item="${sheet.id}"]`)!);
    const previewPane = await screen.findByTestId('library-preview-pane');
    await within(previewPane).findByText('Strong renewal');
    expect(within(previewPane).getByText('Notes, Q4')).toBeTruthy();
    expect(within(previewPane).getByText('148000')).toBeTruthy();

    // 8. Preview PNG in full original color
    fireEvent.click(document.querySelector(`[data-library-item="${pngItem.id}"]`)!);
    const imgEl = await screen.findByTestId('library-image-preview');
    expect(imgEl.getAttribute('src')).toContain('data:image/png;base64,');

    // 9. Preview SVG safely via <img> data URL (never inline <svg> or executed script)
    fireEvent.click(document.querySelector(`[data-library-item="${svgItem.id}"]`)!);
    const svgImg = await screen.findByTestId('library-svg-preview');
    expect(svgImg.getAttribute('src')).toContain('data:image/svg+xml;base64,');
    expect((window as { __svgPwned?: boolean }).__svgPwned).toBeUndefined();

    // 10. Preview binary PDF -> honest unsupported fallback
    fireEvent.click(document.querySelector(`[data-library-item="${pdfItem.id}"]`)!);
    await screen.findByText(/Built-in preview isn’t available for PDF documents/i);

    // 11. Preview proposal and click "Open originating chat" -> jumps to Bramble with draft intact!
    fireEvent.click(document.querySelector(`[data-library-item="${proposal.id}"]`)!);
    const openChatBtn = await screen.findByRole('button', { name: /Open originating chat/i });
    await within(screen.getByTestId('library-preview-pane')).findByText(/Projected ARR reaches/i);
    fireEvent.click(openChatBtn);
    const composer = await screen.findByRole('textbox', { name: /Message Bramble/i });
    expect((composer as HTMLTextAreaElement).value).toBe(
      'Keep this unsent proposal follow-up draft.',
    );
  });

  it('preserves_archived_bot_work_and_enforces_hard_exclusions', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const opal = await useMinionsStore.getState().hireMinion({
      name: 'Opal',
      roleId: 'marketing',
      characterId: 'opal',
      paletteId: 'coral',
    });
    const threads = await listThreads(opal.id);
    const saved = await saveDeliverableToLibrary({
      minionId: opal.id,
      title: 'Q3 Launch Messaging',
      content: '# Launch Messaging\n\nPositioning brief for Q3.',
      threadId: threads[0]!.id,
    });

    // Hard exclusions must reject internal files, dotfiles, and credentials
    for (const forbidden of [
      'AGENTS.md',
      'MEMORY.md',
      'RUN-LOG.md',
      'minion.json',
      '.env',
      'credentials.json',
      'id_rsa',
    ]) {
      await expect(
        uploadLibraryFile({
          filename: forbidden,
          contentBase64: toBase64('secret'),
        }),
      ).rejects.toThrow();
    }

    // Archive / Let go Opal -> deliverable must persist in Archived bots and remain previewable
    await letGoMinion(opal.id);
    await useMinionsStore.getState().loadMinions();

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /Library — Open Library/i }));

    // Filter to Archived bots view
    const archivedNavBtn = await screen.findByRole('button', { name: /Archived bots/i });
    fireEvent.click(archivedNavBtn);
    await screen.findByText('Q3 Launch Messaging');

    // Also filter via Bot dropdown showing "Opal (Archived)"
    const botSelect = screen.getByLabelText(/Filter by bot/i);
    expect(within(botSelect).getByText(/Opal \(Archived\)/i)).toBeTruthy();

    // Open preview -> content intact + clicking Open originating chat gives calm notice
    fireEvent.click(document.querySelector(`[data-library-item="${saved.id}"]`)!);
    const previewPane = await screen.findByTestId('library-preview-pane');
    await within(previewPane).findByText(/Positioning brief for Q3/i);
    fireEvent.click(await within(previewPane).findByRole('button', { name: /Open originating chat/i }));
    await within(previewPane).findByText(/was archived when it was let go/i);
  });

  it('supports_folder_crud_unfiling_on_delete_and_item_reorganization', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Kip',
      roleId: 'ops',
      characterId: 'kip',
      paletteId: 'mint',
    });

    const folder = await createLibraryFolder('Ops SOPs');
    const uploaded = await uploadLibraryFile({
      filename: 'onboarding-checklist.txt',
      title: 'Onboarding Checklist',
      folderId: folder.id,
      contentBase64: toBase64('Step 1: Verify local workspace.\nStep 2: Run smoke test.\n'),
    });

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /Library — Open Library/i }));
    await screen.findByText('Onboarding Checklist');

    // Open preview, rename title inline, verify text preview
    fireEvent.click(document.querySelector(`[data-library-item="${uploaded.id}"]`)!);
    const previewPane = await screen.findByTestId('library-preview-pane');
    await within(previewPane).findByText(/Step 1: Verify local workspace/i);

    fireEvent.click(within(previewPane).getByRole('button', { name: /Rename file/i }));
    const titleInput = within(previewPane).getByRole('textbox', { name: /File title/i });
    fireEvent.change(titleInput, { target: { value: 'Updated Onboarding SOP' } });
    fireEvent.click(within(previewPane).getByRole('button', { name: /^Save$/i }));
    await within(previewPane).findByRole('heading', { name: 'Updated Onboarding SOP' });

    // Delete folder -> item stays intact and moves to Unfiled
    fireEvent.click(screen.getByRole('button', { name: /Delete folder Ops SOPs/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Delete folder$/i }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Delete folder Ops SOPs/i })).toBeNull();
    });
    expect(
      within(screen.getByTestId('library-grid')).getByText('Updated Onboarding SOP'),
    ).toBeTruthy();
  });
});
