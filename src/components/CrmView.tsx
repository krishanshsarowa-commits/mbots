import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  BarChart3,
  Building2,
  CalendarClock,
  Columns3,
  FileText,
  GitMerge,
  Globe,
  Hash,
  Inbox,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Search,
  StickyNote,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { formatApiError } from '../lib/api';
import {
  addCrmNote,
  archiveCrmCompany,
  archiveCrmContact,
  checkCrmDuplicates,
  deleteCrmActivity,
  formatMoneyMinor,
  linkCrmConversation,
  linkCrmFile,
  linkCrmPermittedMessage,
  listCrmLinkableConversations,
  listLinkablePermittedMessages,
  mergeCrmCompanies,
  mergeCrmContacts,
  saveCrmCompany,
  saveCrmContact,
  type CrmActivity,
  type CrmActivityKind,
  type CrmCompany,
  type CrmConsentStatus,
  type CrmContact,
  type CrmDuplicateCandidate,
  type CrmLinkableConversations,
  type CrmPreferredChannel,
  type LinkablePermittedMessage,
} from '../lib/crmApi';
import type { LibraryItem } from '../lib/libraryApi';
import { useAppsStore } from '../stores/appsStore';
import { useCrmStore } from '../stores/crmStore';
import { useToastStore } from '../stores/toastStore';
import {
  Button,
  DotText,
  IconButton,
  IndustrialBackdrop,
  Modal,
  isTopOverlayLayer,
  registerOverlayLayer,
  cn,
} from '../ui';
import {
  CrmDealsSection,
  DealFormModal,
  StageManagerModal,
  type DealPresetContext,
} from './CrmDealsSection';
import {
  CrmFollowupsSection,
  FollowupFormModal,
  TestInboxModal,
  type FollowupPresetContext,
} from './CrmFollowupsSection';
import { CrmReportsSection } from './CrmReportsSection';

export interface CrmInitialTarget {
  tab?: 'deals' | 'followups' | 'reports' | 'contacts' | 'companies';
  dealId?: string;
  contactId?: string;
  followupId?: string;
}

export interface CrmViewProps {
  onClose?: () => void;
  onOpenLibraryItem?: (itemId: string) => void;
  onOpenMinionChat?: (minionId: string, threadId?: string) => void;
  onOpenChannel?: (channelId: string) => void;
  onOpenApps?: () => void;
  onOpenCalendar?: () => void;
  initialTarget?: CrmInitialTarget | null;
  onConsumedInitialTarget?: () => void;
}

type ComposerPanel = 'none' | 'note' | 'message' | 'file' | 'conversation';

function formatTimestamp(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function consentLabel(status: CrmConsentStatus): { text: string; tone: 'neutral' | 'ok' | 'danger' } {
  if (status === 'opted_in') return { text: 'Opted in', tone: 'ok' };
  if (status === 'opted_out') return { text: 'Opted out', tone: 'danger' };
  return { text: 'Consent unknown', tone: 'neutral' };
}

function activityKindLabel(act: CrmActivity): string {
  if (act.kind === 'stage_change') return 'Stage';
  if (act.kind === 'followup_decision') return 'Decision';
  if (act.kind === 'followup_delivery') return 'Delivered';
  if (act.kind === 'followup_stopped') return 'Stopped';
  if (act.kind === 'note') return 'Note';
  if (act.kind === 'call') return 'Call';
  if (act.kind === 'meeting') return 'Meeting';
  if (act.kind === 'file') {
    return act.libraryVersionNumber ? `File · v${act.libraryVersionNumber}` : 'File';
  }
  if (act.kind === 'conversation') {
    return act.channelId ? 'Channel' : 'Chat';
  }
  if (act.kind === 'message') {
    const app = act.appNameSnapshot ?? 'Message';
    const dir = act.direction === 'outbound' ? 'Sent' : 'Received';
    return `${app} · ${dir}`;
  }
  return 'History';
}

function parseDuplicateError(message: string): { kind: 'company' | 'contact'; id: string; text: string } | null {
  const coMatch = message.match(/^DUPLICATE_COMPANY:([^:]+):(.*)$/);
  if (coMatch) return { kind: 'company', id: coMatch[1]!, text: coMatch[2]! };
  const ctMatch = message.match(/^DUPLICATE_CONTACT:([^:]+):(.*)$/);
  if (ctMatch) return { kind: 'contact', id: ctMatch[1]!, text: ctMatch[2]! };
  return null;
}

export function CrmView({
  onClose,
  onOpenLibraryItem,
  onOpenMinionChat,
  onOpenChannel,
  onOpenApps,
  onOpenCalendar,
  initialTarget,
  onConsumedInitialTarget,
}: CrmViewProps) {
  const tab = useCrmStore((s) => s.tab);
  const search = useCrmStore((s) => s.search);
  const companyFilterId = useCrmStore((s) => s.companyFilterId);
  const consentFilter = useCrmStore((s) => s.consentFilter);
  const activityKindFilter = useCrmStore((s) => s.activityKindFilter);
  const companyTimelineContactFilter = useCrmStore((s) => s.companyTimelineContactFilter);
  const companies = useCrmStore((s) => s.companies);
  const companiesTotal = useCrmStore((s) => s.companiesTotal);
  const companiesHasMore = useCrmStore((s) => s.companiesHasMore);
  const contacts = useCrmStore((s) => s.contacts);
  const contactsTotal = useCrmStore((s) => s.contactsTotal);
  const contactsHasMore = useCrmStore((s) => s.contactsHasMore);
  const stages = useCrmStore((s) => s.stages);
  const dealsTotal = useCrmStore((s) => s.dealsTotal);
  const followupsTotal = useCrmStore((s) => s.followupsTotal);
  const testInbox = useCrmStore((s) => s.testInbox);
  const selected = useCrmStore((s) => s.selected);
  const companyDetail = useCrmStore((s) => s.companyDetail);
  const contactDetail = useCrmStore((s) => s.contactDetail);
  const loadingList = useCrmStore((s) => s.loadingList);
  const loadingDetail = useCrmStore((s) => s.loadingDetail);
  const error = useCrmStore((s) => s.error);

  const setTab = useCrmStore((s) => s.setTab);
  const setSearch = useCrmStore((s) => s.setSearch);
  const setCompanyFilterId = useCrmStore((s) => s.setCompanyFilterId);
  const setConsentFilter = useCrmStore((s) => s.setConsentFilter);
  const setActivityKindFilter = useCrmStore((s) => s.setActivityKindFilter);
  const setCompanyTimelineContactFilter = useCrmStore((s) => s.setCompanyTimelineContactFilter);
  const loadDirectory = useCrmStore((s) => s.loadDirectory);
  const loadPipeline = useCrmStore((s) => s.loadPipeline);
  const loadFollowups = useCrmStore((s) => s.loadFollowups);
  const loadTestInbox = useCrmStore((s) => s.loadTestInbox);
  const selectCompany = useCrmStore((s) => s.selectCompany);
  const selectContact = useCrmStore((s) => s.selectContact);
  const selectDeal = useCrmStore((s) => s.selectDeal);
  const selectFollowup = useCrmStore((s) => s.selectFollowup);
  const clearSelection = useCrmStore((s) => s.clearSelection);
  const refreshAll = useCrmStore((s) => s.refreshAll);

  const connectedApps = useAppsStore((s) => s.apps);
  const showToast = useToastStore((s) => s.showToast);

  // Modals & inline composers
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<CrmCompany | null>(null);
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<CrmContact | null>(null);
  const [contactPresetCompanyId, setContactPresetCompanyId] = useState<string>('');
  const [dealModalOpen, setDealModalOpen] = useState(false);
  const [dealModalPreset, setDealModalPreset] = useState<DealPresetContext | null>(null);
  const [followupModalOpen, setFollowupModalOpen] = useState(false);
  const [followupModalPreset, setFollowupModalPreset] = useState<FollowupPresetContext | null>(null);
  const [testInboxOpen, setTestInboxOpen] = useState(false);
  const [stageManagerOpen, setStageManagerOpen] = useState(false);
  const [mergeModal, setMergeModal] = useState<{
    kind: 'company' | 'contact';
    sourceId: string;
    sourceName: string;
  } | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeBusy, setMergeBusy] = useState(false);

  const [activePanel, setActivePanel] = useState<ComposerPanel>('none');
  const [noteKind, setNoteKind] = useState<'note' | 'call' | 'meeting'>('note');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [panelBusy, setPanelBusy] = useState(false);

  // Linkable items loaded lazily only when their inline panel opens
  const [linkableFiles, setLinkableFiles] = useState<LibraryItem[]>([]);
  const [selectedFileId, setSelectedFileId] = useState('');
  const [fileLinkNote, setFileLinkNote] = useState('');

  const [linkableConvs, setLinkableConvs] = useState<CrmLinkableConversations>({
    threads: [],
    channels: [],
  });
  const [selectedConvValue, setSelectedConvValue] = useState('');
  const [convLinkNote, setConvLinkNote] = useState('');

  const [linkableMsgs, setLinkableMsgs] = useState<LinkablePermittedMessage[]>([]);
  const [manualMsgAppId, setManualMsgAppId] = useState('');
  const [manualMsgDir, setManualMsgDir] = useState<'inbound' | 'outbound'>('inbound');
  const [manualMsgSubject, setManualMsgSubject] = useState('');
  const [manualMsgSnippet, setManualMsgSnippet] = useState('');
  const [manualMsgRef, setManualMsgRef] = useState('');

  const searchDebounceRef = useRef<number | null>(null);

  useEffect(() => {
    void loadDirectory(false);
  }, [loadDirectory]);

  // Honor deep links from Calendar or Morning Briefing straight to a follow-up or deal
  useEffect(() => {
    if (!initialTarget) return;
    if (initialTarget.followupId) {
      void Promise.all([loadFollowups(false), loadTestInbox(), loadDirectory(false), loadPipeline(false)])
        .then(() => selectFollowup(initialTarget.followupId!))
        .finally(() => onConsumedInitialTarget?.());
      return;
    }
    if (initialTarget.dealId) {
      void Promise.all([loadPipeline(false), loadDirectory(false)])
        .then(() => selectDeal(initialTarget.dealId!))
        .finally(() => onConsumedInitialTarget?.());
      return;
    }
    if (initialTarget.contactId) {
      void loadDirectory(false)
        .then(() => selectContact(initialTarget.contactId!))
        .finally(() => onConsumedInitialTarget?.());
      return;
    }
    if (initialTarget.tab) {
      void setTab(initialTarget.tab).finally(() => onConsumedInitialTarget?.());
      return;
    }
    onConsumedInitialTarget?.();
  }, [
    initialTarget,
    loadDirectory,
    loadFollowups,
    loadPipeline,
    loadTestInbox,
    onConsumedInitialTarget,
    selectContact,
    selectDeal,
    selectFollowup,
    setTab,
  ]);

  const handleSearchChange = (value: string) => {
    setSearch(value);
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = window.setTimeout(() => {
      void loadDirectory(false);
      if (useCrmStore.getState().tab === 'deals') {
        void loadPipeline(false);
      }
    }, 150);
  };

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  // Reset inline panel when selected entity changes
  useEffect(() => {
    setActivePanel('none');
  }, [selected?.kind, selected?.id]);

  // Escape closes inline composer / deal inspector first, then returns to previous workspace cleanly
  const modalOpen =
    companyModalOpen ||
    contactModalOpen ||
    dealModalOpen ||
    followupModalOpen ||
    testInboxOpen ||
    stageManagerOpen ||
    mergeModal !== null;
  useEffect(() => {
    if (!onClose) return;
    const layerId = 'crm-workspace';
    const unregister = registerOverlayLayer(layerId);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || modalOpen || !isTopOverlayLayer(layerId)) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (activePanel !== 'none') {
        e.stopPropagation();
        setActivePanel('none');
        return;
      }
      if (useCrmStore.getState().selected?.kind === 'deal') {
        e.stopPropagation();
        clearSelection();
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unregister();
    };
  }, [activePanel, clearSelection, modalOpen, onClose]);

  const activeConnectedMessagingApps = useMemo(
    () =>
      connectedApps.filter(
        (a) =>
          a.status === 'connected' &&
          (['gmail', 'slack', 'hubspot'].includes(a.slug) || a.category === 'communication' || a.category === 'email' || a.category === 'crm'),
      ),
    [connectedApps],
  );
  const allConnectedApps = useMemo(
    () => connectedApps.filter((a) => a.status === 'connected'),
    [connectedApps],
  );
  const linkableApps =
    activeConnectedMessagingApps.length > 0 ? activeConnectedMessagingApps : allConnectedApps;

  const targetCompanyId =
    selected?.kind === 'company'
      ? companyDetail?.company.id ?? selected.id
      : contactDetail?.contact.companyId ?? null;
  const targetContactId =
    selected?.kind === 'contact' ? contactDetail?.contact.id ?? selected.id : null;

  const openPanel = async (panel: ComposerPanel) => {
    if (activePanel === panel) {
      setActivePanel('none');
      return;
    }
    setActivePanel(panel);
    if (panel === 'file') {
      try {
        const { listLibraryItems } = await import('../lib/libraryApi');
        const res = await listLibraryItems({ limit: 50, offset: 0 });
        setLinkableFiles(res.items);
        if (res.items.length > 0 && !selectedFileId) {
          setSelectedFileId(res.items[0]!.id);
        }
      } catch (err) {
        showToast(formatApiError(err));
      }
    } else if (panel === 'conversation') {
      try {
        const res = await listCrmLinkableConversations();
        setLinkableConvs(res);
        if (res.threads.length > 0) {
          setSelectedConvValue(`thread:${res.threads[0]!.threadId}`);
        } else if (res.channels.length > 0) {
          setSelectedConvValue(`channel:${res.channels[0]!.channelId}`);
        } else {
          setSelectedConvValue('');
        }
      } catch (err) {
        showToast(formatApiError(err));
      }
    } else if (panel === 'message') {
      if (linkableApps.length > 0 && !manualMsgAppId) {
        setManualMsgAppId(linkableApps[0]!.id);
      }
      try {
        const msgs = await listLinkablePermittedMessages(targetContactId, targetCompanyId);
        setLinkableMsgs(msgs);
      } catch (err) {
        showToast(formatApiError(err));
      }
    }
  };

  const handleSaveNote = async () => {
    if (!noteTitle.trim() && !noteBody.trim()) {
      showToast('Write a title or note first.');
      return;
    }
    setPanelBusy(true);
    try {
      await addCrmNote({
        companyId: targetCompanyId,
        contactId: targetContactId,
        kind: noteKind,
        title: noteTitle.trim(),
        body: noteBody.trim(),
      });
      setNoteTitle('');
      setNoteBody('');
      setActivePanel('none');
      showToast('Saved to customer history.');
      await refreshAll();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLinkFile = async () => {
    if (!selectedFileId) {
      showToast('Choose a Library file first.');
      return;
    }
    setPanelBusy(true);
    try {
      await linkCrmFile({
        companyId: targetCompanyId,
        contactId: targetContactId,
        libraryItemId: selectedFileId,
        note: fileLinkNote.trim() || null,
      });
      setFileLinkNote('');
      setActivePanel('none');
      showToast('Linked Library file to history.');
      await refreshAll();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLinkConversation = async () => {
    if (!selectedConvValue) {
      showToast('Choose a conversation first.');
      return;
    }
    setPanelBusy(true);
    try {
      const isThread = selectedConvValue.startsWith('thread:');
      const id = selectedConvValue.replace(/^(thread:|channel:)/, '');
      await linkCrmConversation({
        companyId: targetCompanyId,
        contactId: targetContactId,
        threadId: isThread ? id : null,
        channelId: isThread ? null : id,
        note: convLinkNote.trim() || null,
      });
      setConvLinkNote('');
      setActivePanel('none');
      showToast('Linked conversation to history.');
      await refreshAll();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLinkPermittedMsgItem = async (msg: LinkablePermittedMessage) => {
    setPanelBusy(true);
    try {
      await linkCrmPermittedMessage({
        companyId: targetCompanyId,
        contactId: targetContactId,
        appId: msg.appId,
        externalMessageId: msg.externalMessageId,
        externalThreadRef: msg.externalThreadRef,
        direction: msg.direction,
        subject: msg.subject,
        snippet: msg.snippet,
        senderRef: msg.senderRef,
        recipientRef: msg.recipientRef,
        occurredAt: msg.occurredAt,
      });
      showToast(`Linked ${msg.appName} message.`);
      const refreshed = await listLinkablePermittedMessages(targetContactId, targetCompanyId);
      setLinkableMsgs(refreshed);
      await refreshAll();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleLinkManualPermittedMsg = async () => {
    const appId = manualMsgAppId || linkableApps[0]?.id || '';
    if (!appId) {
      showToast('Connect a messaging app in Apps first.');
      return;
    }
    if (!manualMsgSubject.trim()) {
      showToast('Enter a message subject first.');
      return;
    }
    setPanelBusy(true);
    try {
      const contactEmail = contactDetail?.contact.email ?? null;
      await linkCrmPermittedMessage({
        companyId: targetCompanyId,
        contactId: targetContactId,
        appId,
        externalMessageId: manualMsgRef.trim() || `msg-${Date.now()}`,
        direction: manualMsgDir,
        subject: manualMsgSubject.trim(),
        snippet: manualMsgSnippet.trim() || manualMsgSubject.trim(),
        senderRef: manualMsgDir === 'inbound' ? contactEmail ?? 'Contact' : 'Owner',
        recipientRef: manualMsgDir === 'outbound' ? contactEmail ?? 'Contact' : 'Owner',
      });
      setManualMsgSubject('');
      setManualMsgSnippet('');
      setManualMsgRef('');
      setActivePanel('none');
      showToast('Linked permitted app message.');
      await refreshAll();
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setPanelBusy(false);
    }
  };

  const handleDeleteActivity = async (actId: string) => {
    try {
      await deleteCrmActivity(actId);
      showToast('Removed history item.');
      await refreshAll();
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const handleArchiveSelected = async () => {
    if (!selected) return;
    try {
      if (selected.kind === 'company') {
        await archiveCrmCompany(selected.id, true);
        showToast('Company archived.');
      } else {
        await archiveCrmContact(selected.id, true);
        showToast('Contact archived.');
      }
      clearSelection();
      await loadDirectory(false);
    } catch (err) {
      showToast(formatApiError(err));
    }
  };

  const openMergeFor = (kind: 'company' | 'contact', sourceId: string, sourceName: string) => {
    const candidates =
      kind === 'company'
        ? companies.filter((c) => c.id !== sourceId)
        : contacts.filter((c) => c.id !== sourceId);
    setMergeTargetId(candidates[0]?.id ?? '');
    setMergeModal({ kind, sourceId, sourceName });
  };

  const handleConfirmMerge = async () => {
    if (!mergeModal || !mergeTargetId) return;
    setMergeBusy(true);
    try {
      if (mergeModal.kind === 'company') {
        const merged = await mergeCrmCompanies(mergeModal.sourceId, mergeTargetId);
        setMergeModal(null);
        showToast(`Merged into ${merged.name}.`);
        await loadDirectory(false);
        await selectCompany(merged.id);
      } else {
        const merged = await mergeCrmContacts(mergeModal.sourceId, mergeTargetId);
        setMergeModal(null);
        showToast(`Merged into ${merged.fullName}.`);
        await loadDirectory(false);
        await selectContact(merged.id);
      }
    } catch (err) {
      showToast(formatApiError(err));
    } finally {
      setMergeBusy(false);
    }
  };

  const rawActivities: CrmActivity[] = useMemo(() => {
    if (selected?.kind === 'company') return companyDetail?.activities ?? [];
    if (selected?.kind === 'contact') return contactDetail?.activities ?? [];
    return [];
  }, [companyDetail, contactDetail, selected]);

  const visibleActivities = useMemo(() => {
    return rawActivities.filter((act) => {
      if (selected?.kind === 'company' && companyTimelineContactFilter !== 'all') {
        if (act.contactId !== companyTimelineContactFilter) return false;
      }
      if (activityKindFilter !== 'all') {
        if (activityKindFilter === 'note') {
          return act.kind === 'note' || act.kind === 'call' || act.kind === 'meeting';
        }
        return act.kind === activityKindFilter;
      }
      return true;
    });
  }, [activityKindFilter, companyTimelineContactFilter, rawActivities, selected?.kind]);

  const openCreateCompany = useCallback(() => {
    setEditingCompany(null);
    setCompanyModalOpen(true);
  }, []);

  const openCreateContact = useCallback((presetCompanyId = '') => {
    setEditingContact(null);
    setContactPresetCompanyId(presetCompanyId);
    setContactModalOpen(true);
  }, []);

  const openCreateDeal = useCallback((preset?: DealPresetContext) => {
    setDealModalPreset(preset ?? null);
    setDealModalOpen(true);
  }, []);

  const openCreateFollowup = useCallback((preset?: FollowupPresetContext) => {
    void Promise.all([loadDirectory(false), loadPipeline(false)]);
    setFollowupModalPreset(preset ?? null);
    setFollowupModalOpen(true);
  }, [loadDirectory, loadPipeline]);

  const openTestInboxModal = useCallback(() => {
    void loadTestInbox();
    setTestInboxOpen(true);
  }, [loadTestInbox]);

  return (
    <main
      aria-label="Customer CRM workspace"
      className="relative flex-1 min-w-0 h-full flex flex-col bg-canvas text-fg-primary overflow-hidden"
    >
      {/* Header */}
      <header className="shrink-0 border-b border-border-subtle bg-surface px-3 min-[900px]:px-5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="flex items-center gap-2 min-w-0">
              <DotText text="CRM" label="CRM" height={16} className="text-fg-primary" />
            </h1>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[10.5px] text-fg-secondary">
              {dealsTotal} {dealsTotal === 1 ? 'deal' : 'deals'} · {followupsTotal}{' '}
              {followupsTotal === 1 ? 'follow-up' : 'follow-ups'} · {contactsTotal}{' '}
              {contactsTotal === 1 ? 'contact' : 'contacts'} · {companiesTotal}{' '}
              {companiesTotal === 1 ? 'company' : 'companies'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {testInbox.length > 0 && tab !== 'followups' ? (
              <Button variant="ghost" size="sm" onClick={openTestInboxModal}>
                <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Test Inbox ({testInbox.length})</span>
              </Button>
            ) : null}
            <Button variant="secondary" size="sm" onClick={openCreateCompany}>
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New company</span>
            </Button>
            <Button
              variant={
                tab === 'deals' || tab === 'followups' || tab === 'reports'
                  ? 'secondary'
                  : 'action'
              }
              size="sm"
              onClick={() => openCreateContact(targetCompanyId ?? '')}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New contact</span>
            </Button>
            <Button
              variant={tab === 'deals' || tab === 'reports' ? 'action' : 'secondary'}
              size="sm"
              onClick={() =>
                openCreateDeal({
                  companyId: targetCompanyId ?? undefined,
                  contactId: targetContactId ?? undefined,
                })
              }
            >
              <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New deal</span>
            </Button>
          </div>
        </div>

        {/* Directory Switcher + Search + Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="CRM directory view"
            className="inline-flex flex-wrap items-center rounded-full border border-border-strong bg-surface-2 p-0.5"
          >
            <button
              type="button"
              aria-pressed={tab === 'deals'}
              onClick={() => void setTab('deals')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                tab === 'deals'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Deals</span>
            </button>
            <button
              type="button"
              aria-pressed={tab === 'followups'}
              onClick={() => void setTab('followups')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                tab === 'followups'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Follow-ups</span>
            </button>
            <button
              type="button"
              data-testid="crm-tab-reports"
              aria-pressed={tab === 'reports'}
              onClick={() => void setTab('reports')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                tab === 'reports'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reports</span>
            </button>
            <button
              type="button"
              aria-pressed={tab === 'contacts'}
              onClick={() => void setTab('contacts')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                tab === 'contacts'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Contacts</span>
            </button>
            <button
              type="button"
              aria-pressed={tab === 'companies'}
              onClick={() => void setTab('companies')}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 h-7 text-xs font-semibold transition-colors duration-fast',
                tab === 'companies'
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Companies</span>
            </button>
          </div>

          {tab !== 'reports' ? (
            <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[200px]">
              <div className="relative flex-1 max-w-xs min-w-[160px]">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-fg-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search deals, contacts and companies"
                  value={search}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  placeholder={
                    tab === 'deals'
                      ? 'Search deals, companies, bots…'
                      : 'Search people, companies, domains…'
                  }
                  className="w-full h-8 rounded-full border border-border-subtle bg-canvas pl-8 pr-3 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                />
              </div>

              {tab === 'contacts' ? (
                <>
                  <select
                    aria-label="Filter contacts by company"
                    value={companyFilterId}
                    onChange={(e) => void setCompanyFilterId(e.target.value)}
                    className="h-8 max-w-[155px] rounded-full border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                  >
                    <option value="">All companies</option>
                    {companies.map((co) => (
                      <option key={co.id} value={co.id}>
                        {co.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter contacts by consent"
                    value={consentFilter}
                    onChange={(e) => void setConsentFilter(e.target.value)}
                    className="h-8 rounded-full border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                  >
                    <option value="">All consent</option>
                    <option value="opted_in">Opted in</option>
                    <option value="opted_out">Opted out</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>

      {/* Master-Detail Body or Deals Pipeline */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        <IndustrialBackdrop />

        {tab === 'deals' ? (
          <CrmDealsSection
            onOpenNewDeal={openCreateDeal}
            onOpenStageManager={() => setStageManagerOpen(true)}
            onOpenCompany={(coId) => void selectCompany(coId)}
            onOpenContact={(ctId) => void selectContact(ctId)}
            onScheduleFollowup={(preset) => openCreateFollowup(preset)}
            onOpenLibraryItem={onOpenLibraryItem}
            onOpenMinionChat={onOpenMinionChat}
            onOpenChannel={onOpenChannel}
            onOpenApps={onOpenApps}
          />
        ) : tab === 'followups' ? (
          <CrmFollowupsSection
            onOpenNewFollowup={openCreateFollowup}
            onOpenTestInbox={openTestInboxModal}
            onOpenCompany={(coId) => void selectCompany(coId)}
            onOpenContact={(ctId) => void selectContact(ctId)}
            onOpenDeal={(dId) => void selectDeal(dId)}
            onOpenCalendar={onOpenCalendar}
            onOpenLibraryItem={onOpenLibraryItem}
          />
        ) : tab === 'reports' ? (
          <CrmReportsSection
            onOpenDeal={(dId) => void selectDeal(dId)}
            onOpenNewDeal={() => openCreateDeal()}
            onOpenLibraryItem={onOpenLibraryItem}
          />
        ) : (
        <>

        {/* Left Directory Column */}
        <section
          aria-label={tab === 'contacts' ? 'Contacts directory' : 'Companies directory'}
          data-testid="crm-directory-list"
          className={cn(
            'relative z-10 min-h-0 overflow-y-auto mbots-scroll border-r border-border-subtle bg-surface/90 p-2.5 space-y-1.5',
            selected
              ? 'hidden min-[860px]:block min-[860px]:w-[310px] min-[1140px]:w-[340px] shrink-0'
              : 'flex-1 min-[860px]:flex-none min-[860px]:w-[310px] min-[1140px]:w-[340px] shrink-0',
          )}
        >
          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-xs text-danger-ink"
            >
              {error}
            </div>
          ) : null}

          {loadingList && contacts.length === 0 && companies.length === 0 ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-fg-secondary">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              <span>Loading CRM…</span>
            </div>
          ) : tab === 'contacts' ? (
            contacts.length === 0 ? (
              <div className="my-6 rounded-xl border border-dashed border-border-strong bg-canvas/80 p-5 text-center space-y-2.5">
                <Users className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
                <p className="text-xs font-semibold text-fg-primary">No contacts yet</p>
                <p className="text-[11px] text-fg-secondary leading-relaxed">
                  Create a company and add your first contacts to track notes, messages, files, and
                  chats in one place.
                </p>
                <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                  <Button variant="secondary" size="sm" onClick={openCreateCompany}>
                    New company
                  </Button>
                  <Button variant="action" size="sm" onClick={() => openCreateContact('')}>
                    New contact
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {contacts.map((ct) => {
                  const active = selected?.kind === 'contact' && selected.id === ct.id;
                  const consent = consentLabel(ct.consentStatus);
                  return (
                    <button
                      key={ct.id}
                      type="button"
                      data-crm-contact={ct.id}
                      onClick={() => void selectContact(ct.id)}
                      className={cn(
                        'w-full rounded-xl border px-3 py-2.5 text-left transition-colors duration-fast space-y-1',
                        active
                          ? 'border-fg-primary bg-surface-2 shadow-xs'
                          : 'border-border-subtle bg-canvas/90 hover:border-border-strong',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface font-mono text-[10px] font-semibold text-fg-primary">
                            {initialsOf(ct.fullName)}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-fg-primary truncate">
                              {ct.fullName}
                            </p>
                            <p className="text-[11px] text-fg-secondary truncate">
                              {[ct.jobTitle, ct.companyName].filter(Boolean).join(' · ') ||
                                'Independent contact'}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full border border-border-subtle bg-surface px-1.5 py-px font-mono text-[10px] text-fg-secondary">
                          {ct.activityCount}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-fg-muted">
                        <span className="truncate font-mono">{ct.email ?? ct.phone ?? 'No email'}</span>
                        {ct.consentStatus !== 'unknown' ? (
                          <span
                            className={cn(
                              'rounded-full border px-1.5 py-px font-mono text-[9.5px] font-medium',
                              consent.tone === 'danger'
                                ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                : 'border-border-strong bg-surface text-fg-primary',
                            )}
                          >
                            {consent.text}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
                {contactsHasMore ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    disabled={loadingList}
                    onClick={() => void loadDirectory(true)}
                  >
                    Load more contacts
                  </Button>
                ) : null}
              </>
            )
          ) : companies.length === 0 ? (
            <div className="my-6 rounded-xl border border-dashed border-border-strong bg-canvas/80 p-5 text-center space-y-2.5">
              <Building2 className="mx-auto h-6 w-6 text-fg-muted" aria-hidden="true" />
              <p className="text-xs font-semibold text-fg-primary">No companies yet</p>
              <p className="text-[11px] text-fg-secondary leading-relaxed">
                Group contacts by company to see shared communication history and avoid duplicate
                records.
              </p>
              <Button variant="action" size="sm" onClick={openCreateCompany}>
                Create company
              </Button>
            </div>
          ) : (
            <>
              {companies.map((co) => {
                const active = selected?.kind === 'company' && selected.id === co.id;
                return (
                  <button
                    key={co.id}
                    type="button"
                    data-crm-company={co.id}
                    onClick={() => void selectCompany(co.id)}
                    className={cn(
                      'w-full rounded-xl border px-3 py-2.5 text-left transition-colors duration-fast space-y-1',
                      active
                        ? 'border-fg-primary bg-surface-2 shadow-xs'
                        : 'border-border-subtle bg-canvas/90 hover:border-border-strong',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface font-mono text-[10px] font-semibold text-fg-primary">
                          {initialsOf(co.name)}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-fg-primary truncate">{co.name}</p>
                          <p className="text-[11px] text-fg-secondary truncate">
                            {[co.domain, co.industry].filter(Boolean).join(' · ') || 'No domain yet'}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full border border-border-subtle bg-surface px-1.5 py-px font-mono text-[10px] text-fg-secondary">
                        {co.contactCount} {co.contactCount === 1 ? 'person' : 'people'}
                      </span>
                    </div>
                    <p className="text-[10.5px] font-mono text-fg-muted">
                      {co.activityCount} {co.activityCount === 1 ? 'history item' : 'history items'}
                    </p>
                  </button>
                );
              })}
              {companiesHasMore ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  disabled={loadingList}
                  onClick={() => void loadDirectory(true)}
                >
                  Load more companies
                </Button>
              ) : null}
            </>
          )}
        </section>

        {/* Right Detail & History Pane */}
        <section
          aria-label="Customer details and history"
          data-testid="crm-detail-pane"
          className={cn(
            'relative z-10 flex-1 min-w-0 min-h-0 overflow-y-auto mbots-scroll px-3 min-[900px]:px-6 py-4',
            selected ? 'block' : 'hidden min-[860px]:block',
          )}
        >
          {loadingDetail && !companyDetail && !contactDetail ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-fg-secondary">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              <span>Loading record…</span>
            </div>
          ) : !selected ? (
            <div className="my-12 max-w-md mx-auto rounded-2xl border border-dashed border-border-strong bg-surface/95 p-7 text-center space-y-3">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-2 text-fg-primary">
                <Users className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-sm font-semibold text-fg-primary">
                One customer history under your control
              </h2>
              <p className="text-xs text-fg-secondary leading-relaxed">
                Select a contact or company to inspect notes, permitted app messages, linked
                Library files, and bot conversations — or create a new company to get started.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <Button variant="secondary" size="sm" onClick={openCreateCompany}>
                  <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New company</span>
                </Button>
                <Button variant="action" size="sm" onClick={() => openCreateContact('')}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New contact</span>
                </Button>
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-4">
              {/* Compact back link */}
              <div className="min-[860px]:hidden">
                <Button variant="ghost" size="sm" onClick={clearSelection}>
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back to list</span>
                </Button>
              </div>

              {/* Record Overview Card */}
              {selected.kind === 'company' && companyDetail ? (
                <div
                  data-testid="crm-company-card"
                  className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface-2 font-mono text-sm font-bold text-fg-primary">
                        {initialsOf(companyDetail.company.name)}
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <h2 className="text-base font-semibold text-fg-primary leading-tight">
                          {companyDetail.company.name}
                        </h2>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-secondary">
                          {companyDetail.company.domain ? (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Globe className="h-3 w-3" aria-hidden="true" />
                              {companyDetail.company.domain}
                            </span>
                          ) : null}
                          {companyDetail.company.industry ? (
                            <span>{companyDetail.company.industry}</span>
                          ) : null}
                          {companyDetail.company.location ? (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3" aria-hidden="true" />
                              {companyDetail.company.location}
                            </span>
                          ) : null}
                          {companyDetail.company.phone ? (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Phone className="h-3 w-3" aria-hidden="true" />
                              {companyDetail.company.phone}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setEditingCompany(companyDetail.company);
                          setCompanyModalOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                      {companies.length > 1 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            openMergeFor(
                              'company',
                              companyDetail.company.id,
                              companyDetail.company.name,
                            )
                          }
                        >
                          <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Merge</span>
                        </Button>
                      ) : null}
                      <Button variant="ghost" size="sm" onClick={() => void handleArchiveSelected()}>
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Archive</span>
                      </Button>
                    </div>
                  </div>

                  {companyDetail.company.summary ? (
                    <p className="text-xs text-fg-secondary leading-relaxed">
                      {companyDetail.company.summary}
                    </p>
                  ) : null}

                  {/* People at this company */}
                  <div className="pt-2.5 border-t border-border-subtle space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
                        People at {companyDetail.company.name} ({companyDetail.contacts.length})
                      </h3>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openCreateContact(companyDetail.company.id)}
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        <span>Add contact</span>
                      </Button>
                    </div>
                    {companyDetail.contacts.length === 0 ? (
                      <p className="text-xs text-fg-muted">
                        No contacts linked to this company yet.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {companyDetail.contacts.map((person) => (
                          <button
                            key={person.id}
                            type="button"
                            data-company-contact-card={person.id}
                            onClick={() => void selectContact(person.id)}
                            className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-canvas px-3 py-2 text-left hover:border-border-strong transition-colors duration-fast"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface font-mono text-[10px] font-semibold text-fg-primary">
                                {initialsOf(person.fullName)}
                              </span>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-fg-primary truncate">
                                  {person.fullName}
                                </p>
                                <p className="text-[10.5px] text-fg-secondary truncate">
                                  {person.jobTitle || person.email || 'Contact'}
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-fg-muted">
                              {person.activityCount}{' '}
                              {person.activityCount === 1 ? 'item' : 'items'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Linked Deals for this company */}
                  {companyDetail.deals.length > 0 ? (
                    <div className="pt-2.5 border-t border-border-subtle space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
                          Deals ({companyDetail.deals.length})
                        </h3>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openCreateDeal({ companyId: companyDetail.company.id })}
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>Add deal</span>
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {companyDetail.deals.map((dl) => (
                          <button
                            key={dl.id}
                            type="button"
                            onClick={() => void selectDeal(dl.id)}
                            className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-canvas px-3 py-2 text-left hover:border-border-strong transition-colors duration-fast"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-fg-primary truncate">
                                {dl.title}
                              </p>
                              <p className="text-[10.5px] text-fg-secondary truncate">
                                {dl.stageName}
                                {dl.ownerMinionName ? ` · ${dl.ownerMinionName}` : ''}
                              </p>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] font-semibold text-fg-primary">
                              {formatMoneyMinor(dl.amountMinor, dl.currency)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : selected.kind === 'contact' && contactDetail ? (
                <div
                  data-testid="crm-contact-card"
                  className="rounded-2xl border border-border-subtle bg-surface/95 p-4 space-y-3 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border-strong bg-surface-2 font-mono text-sm font-bold text-fg-primary">
                        {initialsOf(contactDetail.contact.fullName)}
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-semibold text-fg-primary leading-tight">
                            {contactDetail.contact.fullName}
                          </h2>
                          {(() => {
                            const c = consentLabel(contactDetail.contact.consentStatus);
                            return (
                              <span
                                data-testid="crm-contact-consent-badge"
                                className={cn(
                                  'rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold',
                                  c.tone === 'danger'
                                    ? 'border-danger-border bg-danger-subtle text-danger-ink'
                                    : c.tone === 'ok'
                                      ? 'border-fg-primary bg-fg-primary text-canvas'
                                      : 'border-border-subtle bg-surface-2 text-fg-secondary',
                                )}
                              >
                                {c.text}
                              </span>
                            );
                          })()}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-secondary">
                          {contactDetail.contact.jobTitle ? (
                            <span>{contactDetail.contact.jobTitle}</span>
                          ) : null}
                          {contactDetail.company ? (
                            <button
                              type="button"
                              onClick={() => void selectCompany(contactDetail.company!.id)}
                              className="inline-flex items-center gap-1 font-medium text-fg-primary hover:underline"
                            >
                              <Building2 className="h-3 w-3" aria-hidden="true" />
                              <span>{contactDetail.company.name}</span>
                            </button>
                          ) : null}
                          {contactDetail.contact.email ? (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Mail className="h-3 w-3" aria-hidden="true" />
                              {contactDetail.contact.email}
                            </span>
                          ) : null}
                          {contactDetail.contact.phone ? (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Phone className="h-3 w-3" aria-hidden="true" />
                              {contactDetail.contact.phone}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {contactDetail.contact.consentStatus !== 'opted_out' ? (
                        <Button
                          variant="action"
                          size="sm"
                          onClick={() =>
                            openCreateFollowup({
                              companyId: contactDetail.contact.companyId ?? undefined,
                              contactId: contactDetail.contact.id,
                            })
                          }
                        >
                          <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Schedule follow-up</span>
                        </Button>
                      ) : null}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setEditingContact(contactDetail.contact);
                          setContactPresetCompanyId(contactDetail.contact.companyId ?? '');
                          setContactModalOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                      {contacts.length > 1 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            openMergeFor(
                              'contact',
                              contactDetail.contact.id,
                              contactDetail.contact.fullName,
                            )
                          }
                        >
                          <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Merge</span>
                        </Button>
                      ) : null}
                      <Button variant="ghost" size="sm" onClick={() => void handleArchiveSelected()}>
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Archive</span>
                      </Button>
                    </div>
                  </div>

                  {contactDetail.contact.notesSummary ? (
                    <p className="text-xs text-fg-secondary leading-relaxed">
                      {contactDetail.contact.notesSummary}
                    </p>
                  ) : null}

                  {contactDetail.deals.length > 0 ? (
                    <div className="pt-2.5 border-t border-border-subtle space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
                          Linked deals ({contactDetail.deals.length})
                        </h3>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            openCreateDeal({
                              companyId: contactDetail.contact.companyId ?? undefined,
                              contactId: contactDetail.contact.id,
                            })
                          }
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>Add deal</span>
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {contactDetail.deals.map((dl) => (
                          <button
                            key={dl.id}
                            type="button"
                            onClick={() => void selectDeal(dl.id)}
                            className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-canvas px-2.5 py-1 text-xs hover:border-border-strong transition-colors duration-fast"
                          >
                            <span className="font-semibold text-fg-primary">{dl.title}</span>
                            <span className="font-mono text-[10.5px] text-fg-secondary">
                              {dl.stageName} · {formatMoneyMinor(dl.amountMinor, dl.currency)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Link & Add History Action Bar */}
              <div className="rounded-2xl border border-border-subtle bg-surface/95 p-3 space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant={activePanel === 'note' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => void openPanel('note')}
                  >
                    <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add note</span>
                  </Button>
                  <Button
                    variant={activePanel === 'message' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => void openPanel('message')}
                  >
                    <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Link message</span>
                  </Button>
                  <Button
                    variant={activePanel === 'file' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => void openPanel('file')}
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Link file</span>
                  </Button>
                  <Button
                    variant={activePanel === 'conversation' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => void openPanel('conversation')}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Link chat</span>
                  </Button>
                </div>

                {/* Inline Panel: Add Note / Call / Meeting */}
                {activePanel === 'note' ? (
                  <div
                    data-testid="crm-note-composer"
                    className="rounded-xl border border-border-strong bg-canvas p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Note type">
                      {(['note', 'call', 'meeting'] as const).map((k) => (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={noteKind === k}
                          onClick={() => setNoteKind(k)}
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize',
                            noteKind === k
                              ? 'border-accent bg-accent text-accent-fg'
                              : 'border-border-subtle bg-surface text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      aria-label="Note title"
                      value={noteTitle}
                      onChange={(e) => setNoteTitle(e.target.value)}
                      placeholder="Short title (e.g., Q1 expansion call)"
                      className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                    />
                    <textarea
                      aria-label="Note details"
                      rows={3}
                      value={noteBody}
                      onChange={(e) => setNoteBody(e.target.value)}
                      placeholder="Key takeaways, next steps, or commitments…"
                      className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-2 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => setActivePanel('none')}>
                        Cancel
                      </Button>
                      <Button
                        variant="action"
                        size="sm"
                        disabled={panelBusy}
                        onClick={() => void handleSaveNote()}
                      >
                        Save note
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* Inline Panel: Link Permitted Message (B.04 Connected Apps) */}
                {activePanel === 'message' ? (
                  <div
                    data-testid="crm-message-linker"
                    className="rounded-xl border border-border-strong bg-canvas p-3 space-y-3"
                  >
                    {linkableApps.length === 0 ? (
                      <div className="space-y-2 text-xs text-fg-secondary">
                        <p className="font-semibold text-fg-primary">
                          No messaging apps connected yet
                        </p>
                        <p>
                          Connect Gmail, Slack, or HubSpot in Connected Apps so only permitted
                          messages can be linked here.
                        </p>
                        {onOpenApps ? (
                          <Button variant="secondary" size="sm" onClick={onOpenApps}>
                            Open Connected Apps
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      <>
                        {linkableMsgs.length > 0 ? (
                          <div className="space-y-1.5">
                            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                              Confirmed messages from connected apps
                            </p>
                            {linkableMsgs.map((m) => (
                              <div
                                key={`${m.appId}:${m.externalMessageId}`}
                                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-2"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-fg-primary truncate">
                                    {m.subject}
                                  </p>
                                  <p className="text-[10.5px] text-fg-secondary truncate">
                                    {m.appName}
                                    {m.recipientRef ? ` · To ${m.recipientRef}` : ''} · {m.snippet}
                                  </p>
                                </div>
                                <Button
                                  variant={m.alreadyLinked ? 'ghost' : 'secondary'}
                                  size="sm"
                                  disabled={m.alreadyLinked || panelBusy}
                                  onClick={() => void handleLinkPermittedMsgItem(m)}
                                >
                                  {m.alreadyLinked ? 'Linked' : 'Link'}
                                </Button>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        <div className="space-y-2 pt-1 border-t border-border-subtle">
                          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
                            Link message from connected app
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <select
                              aria-label="Connected app for message"
                              value={manualMsgAppId || linkableApps[0]?.id || ''}
                              onChange={(e) => setManualMsgAppId(e.target.value)}
                              className="h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                            >
                              {linkableApps.map((app) => (
                                <option key={app.id} value={app.id}>
                                  {app.name} (Connected)
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label="Message direction"
                              value={manualMsgDir}
                              onChange={(e) =>
                                setManualMsgDir(
                                  e.target.value === 'outbound' ? 'outbound' : 'inbound',
                                )
                              }
                              className="h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                            >
                              <option value="inbound">Received (Inbound)</option>
                              <option value="outbound">Sent (Outbound)</option>
                            </select>
                          </div>
                          <input
                            type="text"
                            aria-label="Message subject"
                            value={manualMsgSubject}
                            onChange={(e) => setManualMsgSubject(e.target.value)}
                            placeholder="Message subject (e.g., Re: Q1 Pricing Quote)"
                            className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                          />
                          <textarea
                            aria-label="Message excerpt"
                            rows={2}
                            value={manualMsgSnippet}
                            onChange={(e) => setManualMsgSnippet(e.target.value)}
                            placeholder="Short message summary or excerpt…"
                            className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <Button variant="ghost" size="sm" onClick={() => setActivePanel('none')}>
                              Cancel
                            </Button>
                            <Button
                              variant="action"
                              size="sm"
                              disabled={panelBusy}
                              onClick={() => void handleLinkManualPermittedMsg()}
                            >
                              Link message
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}

                {/* Inline Panel: Link Library File (B.09 / B.10) */}
                {activePanel === 'file' ? (
                  <div
                    data-testid="crm-file-linker"
                    className="rounded-xl border border-border-strong bg-canvas p-3 space-y-2.5"
                  >
                    {linkableFiles.length === 0 ? (
                      <p className="text-xs text-fg-secondary">
                        No files in Library yet. Upload a document or save a bot output in Library
                        first.
                      </p>
                    ) : (
                      <>
                        <select
                          aria-label="Choose Library file to link"
                          value={selectedFileId}
                          onChange={(e) => setSelectedFileId(e.target.value)}
                          className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                        >
                          {linkableFiles.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title} ({item.filename} · v{item.currentVersion})
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          aria-label="File link note"
                          value={fileLinkNote}
                          onChange={(e) => setFileLinkNote(e.target.value)}
                          placeholder="Optional context (e.g., Shared pricing proposal)"
                          className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <Button variant="ghost" size="sm" onClick={() => setActivePanel('none')}>
                            Cancel
                          </Button>
                          <Button
                            variant="action"
                            size="sm"
                            disabled={panelBusy}
                            onClick={() => void handleLinkFile()}
                          >
                            Link file
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}

                {/* Inline Panel: Link Conversation (Bot Thread or Channel) */}
                {activePanel === 'conversation' ? (
                  <div
                    data-testid="crm-conversation-linker"
                    className="rounded-xl border border-border-strong bg-canvas p-3 space-y-2.5"
                  >
                    {linkableConvs.threads.length === 0 && linkableConvs.channels.length === 0 ? (
                      <p className="text-xs text-fg-secondary">
                        No bot chats or channels available to link yet.
                      </p>
                    ) : (
                      <>
                        <select
                          aria-label="Choose conversation to link"
                          value={selectedConvValue}
                          onChange={(e) => setSelectedConvValue(e.target.value)}
                          className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
                        >
                          {linkableConvs.threads.length > 0 ? (
                            <optgroup label="Teammate chats">
                              {linkableConvs.threads.map((t) => (
                                <option key={t.threadId} value={`thread:${t.threadId}`}>
                                  {t.minionName} · {t.title}
                                </option>
                              ))}
                            </optgroup>
                          ) : null}
                          {linkableConvs.channels.length > 0 ? (
                            <optgroup label="Team channels">
                              {linkableConvs.channels.map((c) => (
                                <option key={c.channelId} value={`channel:${c.channelId}`}>
                                  #{c.name}
                                </option>
                              ))}
                            </optgroup>
                          ) : null}
                        </select>
                        <input
                          type="text"
                          aria-label="Conversation link note"
                          value={convLinkNote}
                          onChange={(e) => setConvLinkNote(e.target.value)}
                          placeholder="Optional note (e.g., Proposal strategy thread)"
                          className="w-full h-8 rounded-lg border border-border-subtle bg-surface px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus:border-accent focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <Button variant="ghost" size="sm" onClick={() => setActivePanel('none')}>
                            Cancel
                          </Button>
                          <Button
                            variant="action"
                            size="sm"
                            disabled={panelBusy}
                            onClick={() => void handleLinkConversation()}
                          >
                            Link conversation
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </div>

              {/* Unified Communication History Timeline */}
              <div className="space-y-2.5" data-testid="crm-history-timeline">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg-primary">
                    Communication history ({visibleActivities.length})
                  </h3>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {selected.kind === 'company' &&
                    companyDetail &&
                    companyDetail.contacts.length > 0 ? (
                      <select
                        aria-label="Filter company history by person"
                        value={companyTimelineContactFilter}
                        onChange={(e) => setCompanyTimelineContactFilter(e.target.value)}
                        className="h-7 rounded-full border border-border-subtle bg-surface px-2.5 text-[11px] text-fg-primary focus:border-accent focus:outline-none"
                      >
                        <option value="all">All people</option>
                        {companyDetail.contacts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.fullName}
                          </option>
                        ))}
                      </select>
                    ) : null}

                    <div
                      role="group"
                      aria-label="Filter history by type"
                      className="inline-flex items-center rounded-full border border-border-subtle bg-surface p-0.5"
                    >
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'note', label: 'Notes' },
                          { id: 'message', label: 'Messages' },
                          { id: 'file', label: 'Files' },
                          { id: 'conversation', label: 'Chats' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={activityKindFilter === opt.id}
                          onClick={() => setActivityKindFilter(opt.id as CrmActivityKind | 'all')}
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors duration-fast',
                            activityKindFilter === opt.id
                              ? 'bg-accent text-accent-fg'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {visibleActivities.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border-subtle bg-surface/80 px-4 py-6 text-center text-xs text-fg-muted">
                    No matching history items yet. Add a note or link a permitted message, file, or
                    chat above.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visibleActivities.map((act) => (
                      <article
                        key={act.id}
                        data-crm-activity={act.id}
                        data-activity-kind={act.kind}
                        className="rounded-xl border border-border-subtle bg-surface/95 px-3.5 py-3 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold text-fg-primary">
                              {act.kind === 'file' ? (
                                <FileText className="h-2.5 w-2.5" aria-hidden="true" />
                              ) : act.kind === 'message' ? (
                                <Mail className="h-2.5 w-2.5" aria-hidden="true" />
                              ) : act.kind === 'conversation' ? (
                                act.channelId ? (
                                  <Hash className="h-2.5 w-2.5" aria-hidden="true" />
                                ) : (
                                  <MessageSquare className="h-2.5 w-2.5" aria-hidden="true" />
                                )
                              ) : (
                                <StickyNote className="h-2.5 w-2.5" aria-hidden="true" />
                              )}
                              <span>{activityKindLabel(act)}</span>
                            </span>

                            {selected.kind === 'company' && act.contactNameSnapshot ? (
                              <button
                                type="button"
                                onClick={() => act.contactId && void selectContact(act.contactId)}
                                className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-[10.5px] font-medium text-fg-primary hover:border-border-strong"
                              >
                                <User className="h-2.5 w-2.5 text-fg-muted" aria-hidden="true" />
                                <span>{act.contactNameSnapshot}</span>
                              </button>
                            ) : null}

                            <span className="font-mono text-[10.5px] text-fg-muted">
                              {formatTimestamp(act.occurredAt)}
                            </span>
                          </div>

                          <IconButton
                            aria-label={`Remove ${act.title}`}
                            size="sm"
                            onClick={() => void handleDeleteActivity(act.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </IconButton>
                        </div>

                        <h4 className="text-xs font-semibold text-fg-primary leading-snug">
                          {act.title}
                        </h4>

                        {act.kind === 'message' && (act.senderRef || act.recipientRef) ? (
                          <p className="font-mono text-[10.5px] text-fg-secondary">
                            {act.senderRef ? `From ${act.senderRef}` : ''}
                            {act.senderRef && act.recipientRef ? ' → ' : ''}
                            {act.recipientRef ? `To ${act.recipientRef}` : ''}
                          </p>
                        ) : null}

                        {act.body ? (
                          <p className="text-xs text-fg-secondary whitespace-pre-wrap leading-relaxed">
                            {act.body}
                          </p>
                        ) : null}

                        {/* Deep links to Library & Team Chat */}
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {act.kind === 'file' && act.libraryItemId && onOpenLibraryItem ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => onOpenLibraryItem(act.libraryItemId!)}
                            >
                              <FileText className="h-3 w-3" aria-hidden="true" />
                              <span>Open in Library</span>
                            </Button>
                          ) : null}
                          {act.kind === 'conversation' &&
                          act.threadId &&
                          act.minionId &&
                          onOpenMinionChat ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => onOpenMinionChat(act.minionId!, act.threadId!)}
                            >
                              <MessageSquare className="h-3 w-3" aria-hidden="true" />
                              <span>Open chat</span>
                            </Button>
                          ) : null}
                          {act.kind === 'conversation' && act.channelId && onOpenChannel ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => onOpenChannel(act.channelId!)}
                            >
                              <Hash className="h-3 w-3" aria-hidden="true" />
                              <span>Open channel</span>
                            </Button>
                          ) : null}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
        </>
        )}
      </div>

      {/* Create Follow-Up Modal */}
      {followupModalOpen ? (
        <FollowupFormModal
          open={followupModalOpen}
          preset={followupModalPreset}
          onClose={() => {
            setFollowupModalOpen(false);
            setFollowupModalPreset(null);
          }}
          onCreated={(fid) => {
            setFollowupModalOpen(false);
            setFollowupModalPreset(null);
            void useCrmStore
              .getState()
              .setTab('followups')
              .then(() => selectFollowup(fid));
          }}
        />
      ) : null}

      {/* Local Test Inbox Modal */}
      {testInboxOpen ? (
        <TestInboxModal
          open={testInboxOpen}
          deliveries={testInbox}
          onClose={() => setTestInboxOpen(false)}
          onSelectFollowup={(fid) => void selectFollowup(fid)}
        />
      ) : null}

      {/* Create Deal Modal */}
      {dealModalOpen ? (
        <DealFormModal
          open={dealModalOpen}
          preset={dealModalPreset}
          stages={stages}
          companies={companies}
          contacts={contacts}
          onClose={() => {
            setDealModalOpen(false);
            setDealModalPreset(null);
          }}
          onSaved={(saved) => {
            setDealModalOpen(false);
            setDealModalPreset(null);
            void useCrmStore
              .getState()
              .setTab('deals')
              .then(() => selectDeal(saved.id));
          }}
        />
      ) : null}

      {/* Stage Manager Modal */}
      {stageManagerOpen ? (
        <StageManagerModal
          open={stageManagerOpen}
          stages={stages}
          onClose={() => setStageManagerOpen(false)}
          onChanged={async () => {
            await refreshAll();
          }}
        />
      ) : null}

      {/* Create / Edit Company Modal */}
      {companyModalOpen ? (
        <CompanyFormModal
          open={companyModalOpen}
          editing={editingCompany}
          onClose={() => {
            setCompanyModalOpen(false);
            setEditingCompany(null);
          }}
          onOpenExisting={(id) => {
            setCompanyModalOpen(false);
            setEditingCompany(null);
            void selectCompany(id);
          }}
          onSaved={(saved) => {
            setCompanyModalOpen(false);
            setEditingCompany(null);
            void loadDirectory(false).then(() => selectCompany(saved.id));
          }}
        />
      ) : null}

      {/* Create / Edit Contact Modal */}
      {contactModalOpen ? (
        <ContactFormModal
          open={contactModalOpen}
          editing={editingContact}
          presetCompanyId={contactPresetCompanyId}
          companies={companies}
          onClose={() => {
            setContactModalOpen(false);
            setEditingContact(null);
          }}
          onOpenExisting={(id) => {
            setContactModalOpen(false);
            setEditingContact(null);
            void selectContact(id);
          }}
          onSaved={(saved) => {
            setContactModalOpen(false);
            setEditingContact(null);
            void loadDirectory(false).then(() => selectContact(saved.id));
          }}
        />
      ) : null}

      {/* Non-Destructive Merge Modal */}
      {mergeModal ? (
        <Modal
          open
          onClose={() => setMergeModal(null)}
          title={`Merge ${mergeModal.kind === 'company' ? 'company' : 'contact'}`}
          description={`Move all history from "${mergeModal.sourceName}" into an existing record without losing notes, messages, files, or chats.`}
        >
          <div className="space-y-3" data-testid="crm-merge-modal">
            <div className="space-y-1">
              <label htmlFor="crm-merge-target" className="block text-xs font-medium text-fg-primary">
                Keep this record
              </label>
              <select
                id="crm-merge-target"
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
                className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
              >
                {mergeModal.kind === 'company'
                  ? companies
                      .filter((c) => c.id !== mergeModal.sourceId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.domain ? `(${c.domain})` : ''}
                        </option>
                      ))
                  : contacts
                      .filter((c) => c.id !== mergeModal.sourceId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName} {c.email ? `(${c.email})` : ''}
                        </option>
                      ))}
              </select>
            </div>
            <p className="rounded-lg border border-border-subtle bg-surface-2 px-3 py-2 text-xs text-fg-secondary">
              All notes, permitted messages, linked files, and conversations move atomically onto
              the surviving record. Duplicate external message links are combined automatically and
              opt-out consent is always preserved.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setMergeModal(null)}>
                Cancel
              </Button>
              <Button
                variant="action"
                size="sm"
                disabled={!mergeTargetId || mergeBusy}
                onClick={() => void handleConfirmMerge()}
              >
                <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Merge records</span>
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}

// ---- Company Form Modal with Live Duplicate Detection ----

interface CompanyFormModalProps {
  open: boolean;
  editing: CrmCompany | null;
  onClose: () => void;
  onOpenExisting: (id: string) => void;
  onSaved: (company: CrmCompany) => void;
}

function CompanyFormModal({
  open,
  editing,
  onClose,
  onOpenExisting,
  onSaved,
}: CompanyFormModalProps) {
  const showToast = useToastStore((s) => s.showToast);
  const nameId = useId();
  const domainId = useId();
  const industryId = useId();
  const locationId = useId();
  const phoneId = useId();
  const summaryId = useId();

  const [name, setName] = useState(editing?.name ?? '');
  const [domain, setDomain] = useState(editing?.domain ?? '');
  const [industry, setIndustry] = useState(editing?.industry ?? '');
  const [location, setLocation] = useState(editing?.location ?? '');
  const [phone, setPhone] = useState(editing?.phone ?? '');
  const [summary, setSummary] = useState(editing?.summary ?? '');
  const [duplicates, setDuplicates] = useState<CrmDuplicateCandidate[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!name.trim() && !domain.trim()) {
      setDuplicates([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void checkCrmDuplicates({
        entityKind: 'company',
        excludeId: editing?.id ?? null,
        name: name.trim() || null,
        domain: domain.trim() || null,
      })
        .then(setDuplicates)
        .catch(() => {});
    }, 150);
    return () => window.clearTimeout(timer);
  }, [domain, editing?.id, name]);

  const handleSave = async (allowDuplicate = false) => {
    if (!name.trim()) {
      setFormError('Company name is required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const saved = await saveCrmCompany({
        id: editing?.id ?? null,
        name: name.trim(),
        domain: domain.trim() || null,
        industry: industry.trim() || null,
        location: location.trim() || null,
        phone: phone.trim() || null,
        summary: summary.trim(),
        allowDuplicate,
      });
      showToast(editing ? `Updated ${saved.name}.` : `Created ${saved.name}.`);
      onSaved(saved);
    } catch (err) {
      const raw = formatApiError(err);
      const dup = parseDuplicateError(raw);
      setFormError(dup ? dup.text : raw);
      if (dup) {
        void checkCrmDuplicates({
          entityKind: 'company',
          excludeId: editing?.id ?? null,
          name: name.trim() || null,
          domain: domain.trim() || null,
        })
          .then(setDuplicates)
          .catch(() => {});
      }
    } finally {
      setSaving(false);
    }
  };

  const hasExactConflict = duplicates.some((d) => d.exactConflict);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : 'New company'}
      description="Create one shared company record for all contacts and communication history."
    >
      <div className="space-y-3" data-testid="crm-company-modal">
        {duplicates.length > 0 ? (
          <div
            role="status"
            data-testid="crm-duplicate-warning"
            className="rounded-xl border border-danger-border bg-danger-subtle/80 p-3 space-y-2 text-xs"
          >
            <div className="flex items-center gap-1.5 font-semibold text-danger-ink">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Possible duplicate company found</span>
            </div>
            {duplicates.map((dup) => (
              <div
                key={dup.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-fg-primary truncate">{dup.displayName}</p>
                  <p className="text-[11px] text-fg-secondary truncate">
                    {dup.matchReason}
                    {dup.subtitle ? ` · ${dup.subtitle}` : ''}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => onOpenExisting(dup.id)}>
                  Open existing
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        {formError ? (
          <p role="alert" className="text-xs font-medium text-danger-ink">
            {formError}
          </p>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label htmlFor={nameId} className="block text-xs font-medium text-fg-primary">
              Company name
            </label>
            <input
              id={nameId}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Northstar Robotics"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={domainId} className="block text-xs font-medium text-fg-primary">
              Website domain
            </label>
            <input
              id={domainId}
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="northstar.io"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={industryId} className="block text-xs font-medium text-fg-primary">
              Industry
            </label>
            <input
              id={industryId}
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="Robotics & Automation"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={locationId} className="block text-xs font-medium text-fg-primary">
              Location
            </label>
            <input
              id={locationId}
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="San Francisco, CA"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor={phoneId} className="block text-xs font-medium text-fg-primary">
            Main phone
          </label>
          <input
            id={phoneId}
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+1 415 555 0100"
            className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={summaryId} className="block text-xs font-medium text-fg-primary">
            Summary
          </label>
          <textarea
            id={summaryId}
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Account overview, priorities, or context…"
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          {hasExactConflict && !editing ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={saving}
              onClick={() => void handleSave(true)}
            >
              Create anyway
            </Button>
          ) : null}
          <Button
            variant="action"
            size="sm"
            disabled={saving || (hasExactConflict && !editing)}
            onClick={() => void handleSave(false)}
          >
            {editing ? 'Save changes' : 'Create company'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ---- Contact Form Modal with Live Duplicate Detection ----

interface ContactFormModalProps {
  open: boolean;
  editing: CrmContact | null;
  presetCompanyId: string;
  companies: CrmCompany[];
  onClose: () => void;
  onOpenExisting: (id: string) => void;
  onSaved: (contact: CrmContact) => void;
}

function ContactFormModal({
  open,
  editing,
  presetCompanyId,
  companies,
  onClose,
  onOpenExisting,
  onSaved,
}: ContactFormModalProps) {
  const showToast = useToastStore((s) => s.showToast);
  const fullNameId = useId();
  const companySelectId = useId();
  const jobTitleId = useId();
  const emailId = useId();
  const phoneId = useId();
  const channelId = useId();
  const consentId = useId();
  const summaryId = useId();

  const [fullName, setFullName] = useState(editing?.fullName ?? '');
  const [companyId, setCompanyId] = useState(editing?.companyId ?? presetCompanyId);
  const [jobTitle, setJobTitle] = useState(editing?.jobTitle ?? '');
  const [email, setEmail] = useState(editing?.email ?? '');
  const [phone, setPhone] = useState(editing?.phone ?? '');
  const [preferredChannel, setPreferredChannel] = useState<string>(
    editing?.preferredChannel ?? '',
  );
  const [consentStatus, setConsentStatus] = useState<CrmConsentStatus>(
    editing?.consentStatus ?? 'unknown',
  );
  const [notesSummary, setNotesSummary] = useState(editing?.notesSummary ?? '');
  const [duplicates, setDuplicates] = useState<CrmDuplicateCandidate[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!fullName.trim() && !email.trim() && !phone.trim()) {
      setDuplicates([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void checkCrmDuplicates({
        entityKind: 'contact',
        excludeId: editing?.id ?? null,
        name: fullName.trim() || null,
        email: email.trim() || null,
        phone: phone.trim() || null,
        companyId: companyId || null,
      })
        .then(setDuplicates)
        .catch(() => {});
    }, 150);
    return () => window.clearTimeout(timer);
  }, [companyId, editing?.id, email, fullName, phone]);

  const hasExactEmailConflict = duplicates.some((d) => d.exactConflict);

  const handleSave = async () => {
    if (!fullName.trim()) {
      setFormError('Contact name is required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const saved = await saveCrmContact({
        id: editing?.id ?? null,
        companyId: companyId || null,
        fullName: fullName.trim(),
        jobTitle: jobTitle.trim() || null,
        email: email.trim() || null,
        phone: phone.trim() || null,
        preferredChannel: (preferredChannel || null) as CrmPreferredChannel | null,
        consentStatus,
        notesSummary: notesSummary.trim(),
      });
      showToast(editing ? `Updated ${saved.fullName}.` : `Added ${saved.fullName}.`);
      onSaved(saved);
    } catch (err) {
      const raw = formatApiError(err);
      const dup = parseDuplicateError(raw);
      setFormError(dup ? dup.text : raw);
      if (dup) {
        void checkCrmDuplicates({
          entityKind: 'contact',
          excludeId: editing?.id ?? null,
          name: fullName.trim() || null,
          email: email.trim() || null,
          phone: phone.trim() || null,
          companyId: companyId || null,
        })
          .then(setDuplicates)
          .catch(() => {});
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.fullName}` : 'New contact'}
      description="Attach each person to their company so notes, messages, files, and chats stay cleanly attributed."
    >
      <div className="space-y-3" data-testid="crm-contact-modal">
        {duplicates.length > 0 ? (
          <div
            role="status"
            data-testid="crm-duplicate-warning"
            className="rounded-xl border border-danger-border bg-danger-subtle/80 p-3 space-y-2 text-xs"
          >
            <div className="flex items-center gap-1.5 font-semibold text-danger-ink">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {hasExactEmailConflict
                  ? 'A contact with this email already exists'
                  : 'Possible duplicate contact found'}
              </span>
            </div>
            {duplicates.map((dup) => (
              <div
                key={dup.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-fg-primary truncate">{dup.displayName}</p>
                  <p className="text-[11px] text-fg-secondary truncate">
                    {dup.matchReason}
                    {dup.subtitle ? ` · ${dup.subtitle}` : ''}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => onOpenExisting(dup.id)}>
                  Open existing
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        {formError ? (
          <p role="alert" className="text-xs font-medium text-danger-ink">
            {formError}
          </p>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label htmlFor={fullNameId} className="block text-xs font-medium text-fg-primary">
              Full name
            </label>
            <input
              id={fullNameId}
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Sarah Chen"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={companySelectId} className="block text-xs font-medium text-fg-primary">
              Company
            </label>
            <select
              id={companySelectId}
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">Independent (no company)</option>
              {companies.map((co) => (
                <option key={co.id} value={co.id}>
                  {co.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={jobTitleId} className="block text-xs font-medium text-fg-primary">
              Role / title
            </label>
            <input
              id={jobTitleId}
              type="text"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder="VP Operations"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={emailId} className="block text-xs font-medium text-fg-primary">
              Email
            </label>
            <input
              id={emailId}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="sarah@northstar.io"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={phoneId} className="block text-xs font-medium text-fg-primary">
              Phone
            </label>
            <input
              id={phoneId}
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1 415 555 0191"
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-3 text-xs text-fg-primary focus:border-accent focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={channelId} className="block text-xs font-medium text-fg-primary">
              Preferred channel
            </label>
            <select
              id={channelId}
              value={preferredChannel}
              onChange={(e) => setPreferredChannel(e.target.value)}
              className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
            >
              <option value="">Not set</option>
              <option value="email">Email</option>
              <option value="phone">Phone</option>
              <option value="slack">Slack</option>
              <option value="chat">Chat</option>
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor={consentId} className="block text-xs font-medium text-fg-primary">
            Outreach consent
          </label>
          <select
            id={consentId}
            value={consentStatus}
            onChange={(e) => setConsentStatus(e.target.value as CrmConsentStatus)}
            className="w-full h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs text-fg-primary focus:border-accent focus:outline-none"
          >
            <option value="unknown">Unknown</option>
            <option value="opted_in">Opted in</option>
            <option value="opted_out">Opted out (do not auto-contact)</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor={summaryId} className="block text-xs font-medium text-fg-primary">
            Notes summary
          </label>
          <textarea
            id={summaryId}
            rows={2}
            value={notesSummary}
            onChange={(e) => setNotesSummary(e.target.value)}
            placeholder="Decision role, preferences, or account context…"
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-fg-primary focus:border-accent focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="action"
            size="sm"
            disabled={saving || hasExactEmailConflict}
            onClick={() => void handleSave()}
          >
            {editing ? 'Save changes' : 'Add contact'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
