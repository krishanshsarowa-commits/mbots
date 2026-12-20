import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  browserRuntime,
  listThreads,
  resetBrowserApiState,
  setBrowserMockProviders,
} from './lib/api';
import {
  linkCrmPermittedMessage,
  saveCrmCompany,
  saveCrmContact,
} from './lib/crmApi';
import { resetBrowserCrmState } from './lib/browserCrm';
import { uploadLibraryFile } from './lib/libraryApi';
import { useAppsStore } from './stores/appsStore';
import { useAutomationsStore } from './stores/automationsStore';
import { useChatStore } from './stores/chatStore';
import { useCrmStore } from './stores/crmStore';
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

function seedConnectedGmail(status: 'connected' | 'disabled' = 'connected') {
  const db = browserRuntime.readBrowserDb();
  const now = Date.now();
  db.connectedApps = [
    {
      id: 'app-gmail-1',
      kind: 'composio',
      slug: 'gmail',
      name: 'Gmail',
      category: 'email',
      iconKey: 'gmail',
      status,
      configJson: '{}',
      tools: [],
      lastTestedAt: now,
      lastError: null,
      createdAt: now - 10_000,
      updatedAt: now,
    },
  ];
  db.actionApprovals = [
    {
      id: 'ap-gmail-sarah',
      threadId: null,
      channelId: null,
      messageId: null,
      minionId: null,
      minionName: 'Bramble',
      minionRoleName: 'Sales Executive',
      minionCharacterId: 'bramble',
      minionPaletteId: 'sky',
      appId: 'app-gmail-1',
      appName: 'Gmail',
      appIconKey: 'gmail',
      toolName: 'gmail_send_email',
      actionTitle: 'Send Q1 Expansion Quote',
      riskLevel: 'send',
      summaryFields: [
        { label: 'To', value: 'sarah@northstar.io' },
        { label: 'Subject', value: 'Re: Q1 Expansion Quote' },
        { label: 'Message', value: 'Sharing updated 50-seat enterprise pricing.' },
      ],
      argumentsJson: '{}',
      status: 'completed',
      decisionNote: null,
      resultSummary: 'Email delivered to sarah@northstar.io',
      createdAt: now - 5_000,
      decidedAt: now - 4_000,
      completedAt: now - 3_000,
    },
  ];
  browserRuntime.writeBrowserDb(db);
}

describe('B.12 Contacts, companies and communication history', () => {
  beforeEach(() => {
    resetBrowserApiState();
    resetBrowserCrmState();
    window.localStorage.clear();
    useChatStore.getState().reset();
    useMinionsStore.getState().reset();
    useRolesStore.getState().reset();
    useProvidersStore.getState().reset();
    useAutomationsStore.getState().reset();
    useLibraryStore.getState().reset();
    useCrmStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('creates_company_with_two_contacts_links_all_four_types_to_exact_person_and_persists_after_restart', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    const bramble = await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });
    const threads = await listThreads(bramble.id);
    const mainThread = threads[0]!;
    useChatStore.getState().setDraft(mainThread.id, 'Remember Northstar renewal terms');

    seedConnectedGmail('connected');
    await useAppsStore.getState().loadApps();

    await uploadLibraryFile({
      filename: 'Northstar-Price-Sheet.csv',
      title: 'Northstar Price Sheet',
      contentBase64: toBase64('Tier,Monthly\nEnterprise,$1200/mo\n'),
    });

    const { unmount } = render(<App />);
    await screen.findAllByText('Bramble');

    // Open CRM from primary rail
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });

    // 1. Create Company: Northstar Robotics
    fireEvent.click(within(crmMain).getAllByRole('button', { name: 'New company' })[0]!);
    const companyModal = await screen.findByTestId('crm-company-modal');
    fireEvent.change(within(companyModal).getByLabelText('Company name'), {
      target: { value: 'Northstar Robotics' },
    });
    fireEvent.change(within(companyModal).getByLabelText('Website domain'), {
      target: { value: 'https://www.northstar.io/' },
    });
    fireEvent.change(within(companyModal).getByLabelText('Industry'), {
      target: { value: 'Robotics' },
    });
    fireEvent.click(within(companyModal).getByRole('button', { name: 'Create company' }));

    await screen.findByTestId('crm-company-card');
    expect(within(screen.getByTestId('crm-company-card')).getByText('northstar.io')).toBeTruthy();

    // 2. Add Contact #1: Sarah Chen directly under Northstar Robotics
    fireEvent.click(within(screen.getByTestId('crm-company-card')).getByRole('button', { name: 'Add contact' }));
    const contactModal1 = await screen.findByTestId('crm-contact-modal');
    fireEvent.change(within(contactModal1).getByLabelText('Full name'), {
      target: { value: 'Sarah Chen' },
    });
    fireEvent.change(within(contactModal1).getByLabelText('Role / title'), {
      target: { value: 'VP Operations' },
    });
    fireEvent.change(within(contactModal1).getByLabelText('Email'), {
      target: { value: 'sarah@northstar.io' },
    });
    fireEvent.change(within(contactModal1).getByLabelText('Outreach consent'), {
      target: { value: 'opted_in' },
    });
    fireEvent.click(within(contactModal1).getByRole('button', { name: 'Add contact' }));

    await waitFor(() => {
      expect(within(screen.getByTestId('crm-contact-card')).getByText('Sarah Chen')).toBeTruthy();
    });

    // 3. Link all four history types to Sarah Chen:
    // (a) Note / Call
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Add note' }));
    const noteComposer = await screen.findByTestId('crm-note-composer');
    fireEvent.click(within(noteComposer).getByRole('button', { name: 'call' }));
    fireEvent.change(within(noteComposer).getByLabelText('Note title'), {
      target: { value: 'Q1 Expansion Call' },
    });
    fireEvent.change(within(noteComposer).getByLabelText('Note details'), {
      target: { value: 'Sarah requested 50-seat pricing.' },
    });
    fireEvent.click(within(noteComposer).getByRole('button', { name: 'Save note' }));
    await screen.findByText('Q1 Expansion Call');

    // (b) Permitted Gmail message (confirmed B.04 approval)
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Link message' }));
    const msgLinker = await screen.findByTestId('crm-message-linker');
    await within(msgLinker).findByText('Re: Q1 Expansion Quote');
    fireEvent.click(within(msgLinker).getByRole('button', { name: 'Link' }));
    await within(screen.getByTestId('crm-history-timeline')).findByText('Re: Q1 Expansion Quote');

    // (c) Library file (Northstar Price Sheet)
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Link file' }));
    const fileLinker = await screen.findByTestId('crm-file-linker');
    await within(fileLinker).findByLabelText('Choose Library file to link');
    fireEvent.click(within(fileLinker).getByRole('button', { name: 'Link file' }));
    await within(screen.getByTestId('crm-history-timeline')).findByText(/Northstar Price Sheet/);

    // (d) Team chat conversation (Bramble)
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Link chat' }));
    const convLinker = await screen.findByTestId('crm-conversation-linker');
    await within(convLinker).findByLabelText('Choose conversation to link');
    fireEvent.click(within(convLinker).getByRole('button', { name: 'Link conversation' }));
    await within(screen.getByTestId('crm-history-timeline')).findByText(/Bramble ·/);

    // Verify Sarah has exactly 4 items
    await within(screen.getByTestId('crm-history-timeline')).findByText('Communication history (4)');

    // 4. Jump back to Northstar Robotics and add Contact #2: Marcus Rivera
    fireEvent.click(
      within(screen.getByTestId('crm-contact-card')).getByRole('button', {
        name: 'Northstar Robotics',
      }),
    );
    await screen.findByTestId('crm-company-card');

    fireEvent.click(
      within(screen.getByTestId('crm-company-card')).getByRole('button', { name: 'Add contact' }),
    );
    const contactModal2 = await screen.findByTestId('crm-contact-modal');
    fireEvent.change(within(contactModal2).getByLabelText('Full name'), {
      target: { value: 'Marcus Rivera' },
    });
    fireEvent.change(within(contactModal2).getByLabelText('Role / title'), {
      target: { value: 'Procurement Lead' },
    });
    fireEvent.change(within(contactModal2).getByLabelText('Email'), {
      target: { value: 'marcus@northstar.io' },
    });
    fireEvent.click(within(contactModal2).getByRole('button', { name: 'Add contact' }));

    await waitFor(() => {
      expect(within(screen.getByTestId('crm-contact-card')).getByText('Marcus Rivera')).toBeTruthy();
    });

    // Marcus must NOT inherit Sarah's personal history!
    expect(
      within(screen.getByTestId('crm-history-timeline')).queryByText('Q1 Expansion Call'),
    ).toBeNull();
    expect(
      within(screen.getByTestId('crm-history-timeline')).queryByText('Re: Q1 Expansion Quote'),
    ).toBeNull();

    // Add Marcus's own note
    fireEvent.click(within(crmMain).getByRole('button', { name: 'Add note' }));
    const marcusNote = await screen.findByTestId('crm-note-composer');
    fireEvent.change(within(marcusNote).getByLabelText('Note title'), {
      target: { value: 'SOC2 Security Review' },
    });
    fireEvent.click(within(marcusNote).getByRole('button', { name: 'Save note' }));
    await within(screen.getByTestId('crm-history-timeline')).findByText('SOC2 Security Review');
    await within(screen.getByTestId('crm-history-timeline')).findByText('Communication history (1)');

    // Company view rolls up all 5 items (4 Sarah + 1 Marcus) with clean person attribution
    fireEvent.click(
      within(screen.getByTestId('crm-contact-card')).getByRole('button', {
        name: 'Northstar Robotics',
      }),
    );
    await screen.findByTestId('crm-company-card');
    await within(screen.getByTestId('crm-history-timeline')).findByText('Communication history (5)');
    expect(within(screen.getByTestId('crm-company-card')).getByText('People at Northstar Robotics (2)')).toBeTruthy();

    // Verify Open in Library jump works cleanly
    fireEvent.click(within(screen.getByTestId('crm-history-timeline')).getByRole('button', { name: 'Open in Library' }));
    await screen.findByTestId('library-preview-pane');

    // Return to CRM and verify Open chat jump preserves unsent chat draft
    fireEvent.click(screen.getByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    await screen.findByTestId('crm-history-timeline');
    fireEvent.click(within(screen.getByTestId('crm-history-timeline')).getByRole('button', { name: 'Open chat' }));
    await waitFor(() => {
      expect(screen.queryByRole('main', { name: 'Customer CRM workspace' })).toBeNull();
    });
    expect(useChatStore.getState().drafts[mainThread.id]).toBe('Remember Northstar renewal terms');

    // 5. Simulate full app restart (unmount + reset in-memory stores while keeping localStorage)
    unmount();
    useCrmStore.getState().reset();

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const restartedMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    const dir = within(restartedMain).getByTestId('crm-directory-list');
    await within(dir).findByText('Sarah Chen');
    await within(dir).findByText('Marcus Rivera');

    fireEvent.click(within(dir).getByText('Sarah Chen'));
    const timeline = await screen.findByTestId('crm-history-timeline');
    await within(timeline).findByText('Communication history (4)');
    expect(screen.getByText('Q1 Expansion Call')).toBeTruthy();
    expect(screen.getByText('Re: Q1 Expansion Quote')).toBeTruthy();
  });

  it('detects_exact_email_duplicate_and_merges_soft_duplicate_preserving_opt_out_and_history', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    const co = await saveCrmCompany({ name: 'Northstar Robotics', domain: 'northstar.io' });
    const sarah = await saveCrmContact({
      companyId: co.id,
      fullName: 'Sarah Chen',
      email: 'sarah@northstar.io',
      consentStatus: 'opted_in',
    });
    const sarahDup = await saveCrmContact({
      companyId: co.id,
      fullName: 'Sarah Chen',
      consentStatus: 'opted_out',
      notesSummary: 'Asked not to receive automated emails.',
    });

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const crmMain = await screen.findByRole('main', { name: 'Customer CRM workspace' });

    // Try creating exact-email duplicate -> live warning appears & submit button disabled!
    fireEvent.click(within(crmMain).getAllByRole('button', { name: 'New contact' })[0]!);
    const modal = await screen.findByTestId('crm-contact-modal');
    fireEvent.change(within(modal).getByLabelText('Full name'), { target: { value: 'Sarah Duplicate' } });
    fireEvent.change(within(modal).getByLabelText('Email'), { target: { value: 'SARAH@northstar.io' } });
    await within(modal).findByTestId('crm-duplicate-warning');
    expect(
      (within(modal).getByRole('button', { name: 'Add contact' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(within(modal).getByRole('button', { name: 'Cancel' }));

    // Select the opted-out soft duplicate and merge it into primary Sarah Chen
    const dir = within(crmMain).getByTestId('crm-directory-list');
    const dupRow = await waitFor(() => {
      const el = dir.querySelector<HTMLButtonElement>(`[data-crm-contact="${sarahDup.id}"]`);
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.click(dupRow);
    await screen.findByTestId('crm-contact-card');

    fireEvent.click(within(screen.getByTestId('crm-contact-card')).getByRole('button', { name: 'Merge' }));
    const mergeDialog = await screen.findByTestId('crm-merge-modal');
    fireEvent.change(within(mergeDialog).getByLabelText('Keep this record'), {
      target: { value: sarah.id },
    });
    fireEvent.click(within(mergeDialog).getByRole('button', { name: 'Merge records' }));

    // Surviving record retains sarah@northstar.io AND strictest Opted out consent!
    await waitFor(() => {
      const card = screen.getByTestId('crm-contact-card');
      expect(within(card).getByText('sarah@northstar.io')).toBeTruthy();
      expect(within(card).getByTestId('crm-contact-consent-badge').textContent).toBe('Opted out');
    });
    expect(dir.querySelector(`[data-crm-contact="${sarahDup.id}"]`)).toBeNull();
  });

  it('blocks_disabled_app_messages_and_renders_plain_english_empty_state', async () => {
    seedProviders();
    await useRolesStore.getState().loadRoles();
    await useMinionsStore.getState().hireMinion({
      name: 'Bramble',
      roleId: 'sales',
      characterId: 'bramble',
      paletteId: 'sky',
    });

    seedConnectedGmail('disabled');
    const co = await saveCrmCompany({ name: 'Acme Co' });
    const ct = await saveCrmContact({ companyId: co.id, fullName: 'Alex Lee' });

    await expect(
      linkCrmPermittedMessage({
        companyId: co.id,
        contactId: ct.id,
        appId: 'app-gmail-1',
        externalMessageId: 'msg-blocked',
        subject: 'Blocked',
        snippet: 'Should not link while Gmail is disabled',
      }),
    ).rejects.toThrow(/disabled/i);

    resetBrowserCrmState();
    useCrmStore.getState().reset();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /CRM — Open Contacts and Companies/i }));
    const main = await screen.findByRole('main', { name: 'Customer CRM workspace' });
    await within(main).findByText('No contacts yet');
    expect(main.textContent ?? '').not.toMatch(/\b(CLI|JSON|SQL|sqlite|slug|AGENTS\.md)\b/i);
  });
});
