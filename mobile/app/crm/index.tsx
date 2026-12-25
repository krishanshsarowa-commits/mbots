import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronRight,
  Edit3,
  Mail,
  Plus,
  Search,
  Send,
  ShieldCheck,
  StopCircle,
  User,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileCrmFollowup } from '../../../shared/mobile-protocol';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import { formatCurrencyMinor } from '../../src/lib/formatters';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

type CrmTab = 'pipeline' | 'followups' | 'contacts';

export default function CrmHomeScreen() {
  const { tab: rawTab } = useLocalSearchParams<{ tab?: string }>();
  const initialTab = (Array.isArray(rawTab) ? rawTab[0] : rawTab) as CrmTab | undefined;

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const minions = useMobileStore((s) => s.minions);
  const crmOverview = useMobileStore((s) => s.crmOverview);
  const connectionState = useMobileStore((s) => s.connectionState);

  const loadCrmOverview = useMobileStore((s) => s.loadCrmOverview);
  const saveCrmDeal = useMobileStore((s) => s.saveCrmDeal);
  const reviseCrmFollowup = useMobileStore((s) => s.reviseCrmFollowup);
  const decideCrmFollowup = useMobileStore((s) => s.decideCrmFollowup);
  const stopCrmFollowup = useMobileStore((s) => s.stopCrmFollowup);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const [activeTab, setActiveTab] = useState<CrmTab>(
    initialTab === 'followups' || initialTab === 'contacts' ? initialTab : 'pipeline',
  );
  const [stageFilter, setStageFilter] = useState<string>('all');
  const [contactQuery, setContactQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);

  // Follow-up inline revision state
  const [editingFollowupId, setEditingFollowupId] = useState<string | null>(null);
  const [reviseSubject, setReviseSubject] = useState('');
  const [reviseBody, setReviseBody] = useState('');
  const [busyFollowupId, setBusyFollowupId] = useState<string | null>(null);

  // New Deal modal
  const [newDealOpen, setNewDealOpen] = useState(false);
  const [dealTitle, setDealTitle] = useState('');
  const [dealAmountUsd, setDealAmountUsd] = useState('');
  const [dealStageId, setDealStageId] = useState<string | null>(null);
  const [dealOwnerId, setDealOwnerId] = useState<string | null>(null);
  const [dealNextStep, setDealNextStep] = useState('');
  const [savingDeal, setSavingDeal] = useState(false);

  useEffect(() => {
    void loadCrmOverview().catch(() => {});
  }, [connectionState, loadCrmOverview]);

  const flashNotice = (msg: string) => {
    setNoticeText(msg);
    setTimeout(() => setNoticeText(null), 2600);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setErrorText(null);
    try {
      await loadCrmOverview();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to refresh CRM.');
    } finally {
      setRefreshing(false);
    }
  };

  const stages = crmOverview?.stages ?? [];
  const deals = crmOverview?.deals ?? [];
  const contacts = crmOverview?.contacts ?? [];
  const followups = crmOverview?.followups ?? [];
  const summary = crmOverview?.summary ?? {
    openDealsCount: 0,
    openPipelineMinor: 0,
    pendingFollowupsCount: 0,
    contactsCount: 0,
    companiesCount: 0,
  };

  const filteredDeals = useMemo(() => {
    if (stageFilter === 'all') return deals.filter((d) => !d.archived);
    return deals.filter((d) => !d.archived && d.stageId === stageFilter);
  }, [deals, stageFilter]);

  const sortedFollowups = useMemo(() => {
    const rank = (status: string) => {
      if (status === 'pending_approval') return 0;
      if (status === 'scheduled') return 1;
      if (status === 'rejected') return 2;
      if (status === 'approved') return 3;
      return 4;
    };
    return [...followups].sort((a, b) => rank(a.status) - rank(b.status) || b.updatedAt - a.updatedAt);
  }, [followups]);

  const filteredContacts = useMemo(() => {
    const q = contactQuery.trim().toLowerCase();
    if (!q) return contacts.filter((c) => !c.archived);
    return contacts.filter(
      (c) =>
        !c.archived &&
        (c.fullName.toLowerCase().includes(q) ||
          (c.companyName ?? '').toLowerCase().includes(q) ||
          (c.email ?? '').toLowerCase().includes(q)),
    );
  }, [contacts, contactQuery]);

  const startRevise = (f: MobileCrmFollowup) => {
    setEditingFollowupId(f.id);
    setReviseSubject(f.subject);
    setReviseBody(f.body);
  };

  const handleSaveRevision = async (followupId: string) => {
    if (!canMutate || busyFollowupId) return;
    setBusyFollowupId(followupId);
    setErrorText(null);
    try {
      const updated = await reviseCrmFollowup({
        followupId,
        subject: reviseSubject.trim(),
        body: reviseBody.trim(),
      });
      setEditingFollowupId(null);
      flashNotice(`Saved draft v${updated.followup.draftRevision}. Review and approve when ready.`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to revise follow-up.');
    } finally {
      setBusyFollowupId(null);
    }
  };

  const handleDecideFollowup = async (
    f: MobileCrmFollowup,
    action: 'approve_and_send' | 'reject',
  ) => {
    if (!canMutate || busyFollowupId) return;
    setBusyFollowupId(f.id);
    setErrorText(null);
    try {
      const res = await decideCrmFollowup({
        followupId: f.id,
        action,
        expectedDraftRevision: f.draftRevision,
        expectedDraftHash: f.draftHash,
        note: action === 'reject' ? 'Declined for revision from mobile' : 'Approved from mobile',
      });
      flashNotice(
        action === 'reject'
          ? `Rejected draft v${f.draftRevision}.`
          : res.followup.status === 'delivered'
            ? `Approved & delivered v${f.draftRevision} once.`
            : `Approved v${f.draftRevision}.`,
      );
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to decide follow-up.');
    } finally {
      setBusyFollowupId(null);
    }
  };

  const handleStopFollowup = async (f: MobileCrmFollowup) => {
    if (!canMutate || busyFollowupId) return;
    setBusyFollowupId(f.id);
    setErrorText(null);
    try {
      await stopCrmFollowup(f.id, 'Stopped from mobile');
      flashNotice('Follow-up stopped.');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to stop follow-up.');
    } finally {
      setBusyFollowupId(null);
    }
  };

  const handleCreateDeal = async () => {
    if (!canMutate || savingDeal) return;
    const cleanTitle = dealTitle.trim();
    if (!cleanTitle) {
      setErrorText('Enter a deal title.');
      return;
    }
    const parsedUsd = Number(dealAmountUsd.replace(/[^0-9.]/g, ''));
    const amountMinor = Number.isFinite(parsedUsd) && parsedUsd > 0 ? Math.round(parsedUsd * 100) : 0;
    setSavingDeal(true);
    setErrorText(null);
    try {
      await saveCrmDeal({
        title: cleanTitle,
        amountMinor,
        currency: 'USD',
        stageId: dealStageId ?? stages[0]?.id ?? null,
        ownerMinionId: dealOwnerId ?? minions[0]?.id ?? null,
        nextStep: dealNextStep.trim() || undefined,
      });
      setDealTitle('');
      setDealAmountUsd('');
      setDealNextStep('');
      setNewDealOpen(false);
      flashNotice(`Created deal "${cleanTitle}".`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to create deal.');
    } finally {
      setSavingDeal(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.canvas }}>
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 8,
            backgroundColor: palette.surface,
            borderBottomColor: palette.borderSubtle,
          },
        ]}
      >
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          accessibilityLabel="Back"
          style={[
            styles.iconBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]}>CRM</Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]}>
            PIPELINE · FOLLOW-UPS · CONTACTS
          </Text>
        </View>
        <Pressable
          onPress={() => {
            setDealStageId(stages[0]?.id ?? null);
            setDealOwnerId(minions[0]?.id ?? null);
            setNewDealOpen(true);
          }}
          disabled={!canMutate}
          accessibilityLabel="New CRM Deal"
          style={[
            styles.newDealBtn,
            {
              backgroundColor: canMutate ? palette.danger : palette.surface2,
              opacity: canMutate ? 1 : 0.5,
            },
          ]}
        >
          <Plus size={13} color="#FFFFFF" />
          <Text style={styles.newDealBtnText}>Deal</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 28 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={palette.fgPrimary}
          />
        }
      >
        {/* KPI Row */}
        <View style={styles.kpiRow}>
          <View
            style={[
              styles.kpiCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
              {formatCurrencyMinor(summary.openPipelineMinor, 'USD', true)}
            </Text>
            <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>OPEN PIPELINE</Text>
          </View>
          <View
            style={[
              styles.kpiCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.kpiValue, { color: palette.fgPrimary }]}>
              {summary.openDealsCount}
            </Text>
            <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>OPEN DEALS</Text>
          </View>
          <View
            style={[
              styles.kpiCard,
              {
                backgroundColor:
                  summary.pendingFollowupsCount > 0 ? palette.dangerSubtle : palette.surface,
                borderColor:
                  summary.pendingFollowupsCount > 0 ? palette.dangerBorder : palette.borderSubtle,
              },
            ]}
          >
            <Text
              style={[
                styles.kpiValue,
                {
                  color:
                    summary.pendingFollowupsCount > 0 ? palette.dangerInk : palette.fgPrimary,
                },
              ]}
            >
              {summary.pendingFollowupsCount}
            </Text>
            <Text style={[styles.kpiLabel, { color: palette.fgMuted }]}>FOLLOW-UPS</Text>
          </View>
        </View>

        {/* Segmented Tabs */}
        <View style={styles.tabRow}>
          {(
            [
              { id: 'pipeline', label: `Pipeline (${deals.length})` },
              { id: 'followups', label: `Follow-ups (${summary.pendingFollowupsCount})` },
              { id: 'contacts', label: `Contacts (${contacts.length})` },
            ] as Array<{ id: CrmTab; label: string }>
          ).map((t) => {
            const active = activeTab === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => setActiveTab(t.id)}
                accessibilityLabel={`CRM tab ${t.id}`}
                style={[
                  styles.tabPill,
                  {
                    backgroundColor: active ? palette.danger : palette.surface,
                    borderColor: active ? palette.danger : palette.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.tabPillText,
                    { color: active ? '#FFFFFF' : palette.fgPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {errorText ? (
          <View
            style={[
              styles.feedbackBanner,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={15} color={palette.dangerInk} />
            <Text style={[styles.feedbackText, { color: palette.dangerInk }]}>{errorText}</Text>
          </View>
        ) : null}

        {noticeText ? (
          <View
            style={[
              styles.feedbackBanner,
              { backgroundColor: palette.surface, borderColor: palette.statusOnline },
            ]}
          >
            <CheckCircle2 size={15} color={palette.statusOnline} />
            <Text style={[styles.feedbackText, { color: palette.fgPrimary }]}>{noticeText}</Text>
          </View>
        ) : null}

        {/* TAB 1: PIPELINE */}
        {activeTab === 'pipeline' ? (
          <View style={styles.sectionStack}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipStrip}
            >
              <Pressable
                onPress={() => setStageFilter('all')}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: stageFilter === 'all' ? palette.accent : palette.surface,
                    borderColor: stageFilter === 'all' ? palette.accent : palette.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    { color: stageFilter === 'all' ? palette.accentFg : palette.fgPrimary },
                  ]}
                >
                  All Stages
                </Text>
              </Pressable>
              {stages.map((st) => {
                const active = stageFilter === st.id;
                return (
                  <Pressable
                    key={st.id}
                    onPress={() => setStageFilter(st.id)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? palette.accent : palette.surface,
                        borderColor: active ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: active ? palette.accentFg : palette.fgPrimary },
                      ]}
                    >
                      {st.name} ({st.dealCount})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {filteredDeals.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Briefcase size={22} color={palette.fgMuted} />
                <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
                  No deals in this stage
                </Text>
                <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
                  Tap “+ Deal” above to capture a new lead or switch stage filters.
                </Text>
              </View>
            ) : (
              filteredDeals.map((d) => (
                <Pressable
                  key={d.id}
                  onPress={() =>
                    router.push({ pathname: '/crm/deal/[dealId]', params: { dealId: d.id } })
                  }
                  accessibilityLabel={`Open deal ${d.title}`}
                  style={({ pressed }) => [
                    styles.dealCard,
                    {
                      backgroundColor: palette.surface,
                      borderColor: palette.borderSubtle,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <View style={styles.dealTop}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        style={[styles.dealTitle, { color: palette.fgPrimary }]}
                        numberOfLines={1}
                      >
                        {d.title}
                      </Text>
                      <Text
                        style={[styles.dealCompany, { color: palette.fgSecondary }]}
                        numberOfLines={1}
                      >
                        {d.companyName || 'No company'}
                        {d.primaryContactName ? ` · ${d.primaryContactName}` : ''}
                      </Text>
                    </View>
                    <Text style={[styles.dealAmount, { color: palette.fgPrimary }]}>
                      {formatCurrencyMinor(d.amountMinor, d.currency)}
                    </Text>
                  </View>

                  <View style={styles.dealMetaRow}>
                    <View
                      style={[
                        styles.stageBadge,
                        {
                          backgroundColor:
                            d.stageOutcome === 'won'
                              ? palette.surface2
                              : d.stageOutcome === 'lost'
                                ? palette.dangerSubtle
                                : palette.surface2,
                          borderColor:
                            d.stageOutcome === 'won'
                              ? palette.statusOnline
                              : d.stageOutcome === 'lost'
                                ? palette.dangerBorder
                                : palette.borderStrong,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.stageBadgeText,
                          {
                            color:
                              d.stageOutcome === 'won'
                                ? palette.statusOnline
                                : d.stageOutcome === 'lost'
                                  ? palette.dangerInk
                                  : palette.fgPrimary,
                          },
                        ]}
                      >
                        {d.stageName} · {d.effectiveProbability}%
                      </Text>
                    </View>

                    {d.ownerMinionName ? (
                      <View style={styles.ownerBadge}>
                        <MinionAvatar
                          characterId={d.ownerMinionCharacterId || 'bramble'}
                          paletteId={d.ownerMinionPaletteId || 'sky'}
                          size={20}
                          mono={monoAvatars}
                          wellColor={palette.botWell}
                        />
                        <Text style={[styles.ownerName, { color: palette.fgSecondary }]}>
                          {d.ownerMinionName}
                        </Text>
                      </View>
                    ) : null}

                    <ChevronRight size={15} color={palette.fgMuted} />
                  </View>

                  {d.nextStep ? (
                    <Text
                      style={[styles.nextStepText, { color: palette.fgMuted }]}
                      numberOfLines={1}
                    >
                      Next: {d.nextStep}
                    </Text>
                  ) : null}
                </Pressable>
              ))
            )}
          </View>
        ) : null}

        {/* TAB 2: FOLLOW-UPS APPROVALS & REVISIONS */}
        {activeTab === 'followups' ? (
          <View style={styles.sectionStack}>
            <View
              style={[
                styles.trustStrip,
                { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
              ]}
            >
              <ShieldCheck size={16} color={palette.fgSecondary} />
              <Text style={[styles.trustText, { color: palette.fgSecondary }]}>
                Customer follow-ups are version-pinned and strictly live-verified (never queued
                offline). Inspect recipient, consent, and draft text before approving.
              </Text>
            </View>

            {sortedFollowups.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Mail size={22} color={palette.fgMuted} />
                <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
                  No customer follow-ups yet
                </Text>
                <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
                  Drafted bot follow-ups will appear here for inspection, revision, and sign-off.
                </Text>
              </View>
            ) : (
              sortedFollowups.map((f) => {
                const isEditing = editingFollowupId === f.id;
                const isBusy = busyFollowupId === f.id;
                const canDecide =
                  canMutate &&
                  (f.status === 'pending_approval' ||
                    f.status === 'scheduled' ||
                    f.status === 'rejected');
                const needsAttention = f.status === 'pending_approval';

                return (
                  <View
                    key={f.id}
                    style={[
                      styles.followupCard,
                      {
                        backgroundColor: palette.surface,
                        borderColor: needsAttention ? palette.dangerBorder : palette.borderSubtle,
                      },
                    ]}
                  >
                    <View style={styles.followupTop}>
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: needsAttention
                              ? palette.dangerSubtle
                              : palette.surface2,
                            borderColor: needsAttention
                              ? palette.dangerBorder
                              : f.status === 'delivered'
                                ? palette.statusOnline
                                : palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            {
                              color: needsAttention
                                ? palette.dangerInk
                                : f.status === 'delivered'
                                  ? palette.statusOnline
                                  : palette.fgSecondary,
                            },
                          ]}
                        >
                          {f.status.replace('_', ' ').toUpperCase()}
                        </Text>
                      </View>
                      <Text style={[styles.versionPill, { color: palette.fgMuted }]}>
                        v{f.draftRevision} · {f.appName || f.channelKind}
                      </Text>
                    </View>

                    {/* Recipient & Consent verification block */}
                    <View
                      style={[
                        styles.recipientBox,
                        { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                      ]}
                    >
                      <Text style={[styles.recipientLine, { color: palette.fgPrimary }]}>
                        To: {f.recipientName ? `${f.recipientName} ` : ''}&lt;{f.recipientEmail}&gt;
                      </Text>
                      <View style={styles.consentRow}>
                        <Text style={[styles.consentMeta, { color: palette.fgSecondary }]}>
                          {f.dealTitle || f.companyName || 'CRM Follow-up'}
                        </Text>
                        <Text
                          style={[
                            styles.consentBadge,
                            {
                              color:
                                f.contactConsentStatus === 'opted_out'
                                  ? palette.dangerInk
                                  : f.contactConsentStatus === 'opted_in'
                                    ? palette.statusOnline
                                    : palette.fgMuted,
                            },
                          ]}
                        >
                          {(f.contactConsentStatus || 'unknown').replace('_', ' ').toUpperCase()}
                        </Text>
                      </View>
                    </View>

                    {f.hasStaleAttachments || f.recipientEmailDrifted ? (
                      <View
                        style={[
                          styles.staleWarn,
                          {
                            backgroundColor: palette.dangerSubtle,
                            borderColor: palette.dangerBorder,
                          },
                        ]}
                      >
                        <AlertTriangle size={14} color={palette.dangerInk} />
                        <Text style={[styles.staleWarnText, { color: palette.dangerInk }]}>
                          {f.hasStaleAttachments
                            ? 'Source file attachment has a newer version on desktop.'
                            : 'Contact email changed since this draft was created.'}
                        </Text>
                      </View>
                    ) : null}

                    {isEditing ? (
                      <View style={styles.editStack}>
                        <Text style={[styles.fieldMiniLabel, { color: palette.fgMuted }]}>
                          SUBJECT
                        </Text>
                        <TextInput
                          value={reviseSubject}
                          onChangeText={setReviseSubject}
                          accessibilityLabel="Revise follow-up subject"
                          style={[
                            styles.input,
                            {
                              backgroundColor: palette.canvas,
                              borderColor: palette.borderStrong,
                              color: palette.fgPrimary,
                            },
                          ]}
                        />
                        <Text style={[styles.fieldMiniLabel, { color: palette.fgMuted }]}>
                          MESSAGE DRAFT
                        </Text>
                        <TextInput
                          value={reviseBody}
                          onChangeText={setReviseBody}
                          multiline
                          numberOfLines={5}
                          accessibilityLabel="Revise follow-up body"
                          style={[
                            styles.textArea,
                            {
                              backgroundColor: palette.canvas,
                              borderColor: palette.borderStrong,
                              color: palette.fgPrimary,
                            },
                          ]}
                        />
                        <View style={styles.actionRow}>
                          <Pressable
                            onPress={() => setEditingFollowupId(null)}
                            style={[
                              styles.outlineBtn,
                              {
                                backgroundColor: palette.surface2,
                                borderColor: palette.borderSubtle,
                              },
                            ]}
                          >
                            <Text style={[styles.outlineBtnText, { color: palette.fgPrimary }]}>
                              Cancel
                            </Text>
                          </Pressable>
                          <Pressable
                            disabled={isBusy}
                            onPress={() => void handleSaveRevision(f.id)}
                            accessibilityLabel="Save Revised Draft"
                            style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color={palette.accentFg} />
                            ) : (
                              <>
                                <Check size={14} color={palette.accentFg} />
                                <Text
                                  style={[styles.primaryBtnText, { color: palette.accentFg }]}
                                >
                                  Save Revision
                                </Text>
                              </>
                            )}
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <>
                        <Text style={[styles.subjectText, { color: palette.fgPrimary }]}>
                          {f.subject}
                        </Text>
                        <Text style={[styles.bodyText, { color: palette.fgSecondary }]}>
                          {f.body}
                        </Text>
                        {f.attachments.length > 0 ? (
                          <View style={styles.attachList}>
                            {f.attachments.map((att) => (
                              <Text
                                key={att.libraryItemId}
                                style={[styles.attachText, { color: palette.fgMuted }]}
                              >
                                📎 {att.filenameSnapshot} (v{att.versionNumber}
                                {att.isStale ? ' · STALE' : ''})
                              </Text>
                            ))}
                          </View>
                        ) : null}

                        {canDecide ? (
                          <View style={styles.decisionStack}>
                            <Pressable
                              disabled={isBusy}
                              onPress={() => void handleDecideFollowup(f, 'approve_and_send')}
                              accessibilityLabel={`Approve follow-up ${f.subject}`}
                              style={[styles.approveBtn, { backgroundColor: palette.danger }]}
                            >
                              {isBusy ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                              ) : (
                                <>
                                  <Send size={14} color="#FFFFFF" />
                                  <Text style={styles.approveBtnText}>
                                    Approve &amp; Send (v{f.draftRevision})
                                  </Text>
                                </>
                              )}
                            </Pressable>
                            <View style={styles.actionRow}>
                              <Pressable
                                disabled={isBusy}
                                onPress={() => startRevise(f)}
                                accessibilityLabel={`Revise follow-up ${f.subject}`}
                                style={[
                                  styles.outlineBtn,
                                  {
                                    backgroundColor: palette.surface2,
                                    borderColor: palette.borderStrong,
                                  },
                                ]}
                              >
                                <Edit3 size={13} color={palette.fgPrimary} />
                                <Text
                                  style={[styles.outlineBtnText, { color: palette.fgPrimary }]}
                                >
                                  Revise
                                </Text>
                              </Pressable>
                              <Pressable
                                disabled={isBusy}
                                onPress={() => void handleDecideFollowup(f, 'reject')}
                                accessibilityLabel={`Reject follow-up ${f.subject}`}
                                style={[
                                  styles.outlineBtn,
                                  {
                                    backgroundColor: palette.surface2,
                                    borderColor: palette.borderSubtle,
                                  },
                                ]}
                              >
                                <X size={13} color={palette.fgPrimary} />
                                <Text
                                  style={[styles.outlineBtnText, { color: palette.fgPrimary }]}
                                >
                                  Reject
                                </Text>
                              </Pressable>
                              <Pressable
                                disabled={isBusy}
                                onPress={() => void handleStopFollowup(f)}
                                accessibilityLabel={`Stop follow-up ${f.subject}`}
                                style={[
                                  styles.outlineBtn,
                                  {
                                    backgroundColor: palette.surface2,
                                    borderColor: palette.borderSubtle,
                                  },
                                ]}
                              >
                                <StopCircle size={13} color={palette.dangerInk} />
                                <Text
                                  style={[styles.outlineBtnText, { color: palette.dangerInk }]}
                                >
                                  Stop
                                </Text>
                              </Pressable>
                            </View>
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>
                );
              })
            )}
          </View>
        ) : null}

        {/* TAB 3: CONTACTS */}
        {activeTab === 'contacts' ? (
          <View style={styles.sectionStack}>
            <View
              style={[
                styles.searchBar,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <Search size={15} color={palette.fgMuted} />
              <TextInput
                value={contactQuery}
                onChangeText={setContactQuery}
                placeholder="Search contacts or companies…"
                placeholderTextColor={palette.fgMuted}
                style={[styles.searchInput, { color: palette.fgPrimary }]}
              />
            </View>

            {filteredContacts.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <User size={22} color={palette.fgMuted} />
                <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
                  No matching contacts
                </Text>
              </View>
            ) : (
              filteredContacts.map((c) => (
                <Pressable
                  key={c.id}
                  onPress={() =>
                    router.push({
                      pathname: '/crm/contact/[contactId]',
                      params: { contactId: c.id },
                    })
                  }
                  accessibilityLabel={`Open contact ${c.fullName}`}
                  style={({ pressed }) => [
                    styles.contactRow,
                    {
                      backgroundColor: palette.surface,
                      borderColor: palette.borderSubtle,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.contactAvatar,
                      { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
                    ]}
                  >
                    <Text style={[styles.contactInitial, { color: palette.fgPrimary }]}>
                      {c.fullName.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text
                      style={[styles.contactName, { color: palette.fgPrimary }]}
                      numberOfLines={1}
                    >
                      {c.fullName}
                    </Text>
                    <Text
                      style={[styles.contactSub, { color: palette.fgSecondary }]}
                      numberOfLines={1}
                    >
                      {c.jobTitle ? `${c.jobTitle} · ` : ''}
                      {c.companyName || c.email || 'Contact'}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.consentBadge,
                      {
                        color:
                          c.consentStatus === 'opted_in'
                            ? palette.statusOnline
                            : c.consentStatus === 'opted_out'
                              ? palette.dangerInk
                              : palette.fgMuted,
                      },
                    ]}
                  >
                    {c.consentStatus.replace('_', ' ').toUpperCase()}
                  </Text>
                  <ChevronRight size={15} color={palette.fgMuted} />
                </Pressable>
              ))
            )}
          </View>
        ) : null}
      </ScrollView>

      {/* New Deal Modal */}
      <Modal
        visible={newDealOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setNewDealOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: palette.surface,
                borderColor: palette.borderStrong,
                paddingBottom: insets.bottom + 18,
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.fgPrimary }]}>New CRM Deal</Text>
              <Pressable onPress={() => setNewDealOpen(false)} hitSlop={10}>
                <X size={20} color={palette.fgMuted} />
              </Pressable>
            </View>

            <Text style={[styles.fieldMiniLabel, { color: palette.fgMuted }]}>DEAL TITLE</Text>
            <TextInput
              value={dealTitle}
              onChangeText={setDealTitle}
              placeholder="e.g. Summit Retail Expansion"
              placeholderTextColor={palette.fgMuted}
              accessibilityLabel="New deal title"
              style={[
                styles.input,
                {
                  backgroundColor: palette.canvas,
                  borderColor: palette.borderStrong,
                  color: palette.fgPrimary,
                },
              ]}
            />

            <Text style={[styles.fieldMiniLabel, { color: palette.fgMuted }]}>AMOUNT (USD)</Text>
            <TextInput
              value={dealAmountUsd}
              onChangeText={setDealAmountUsd}
              keyboardType="numeric"
              placeholder="e.g. 25000"
              placeholderTextColor={palette.fgMuted}
              accessibilityLabel="New deal amount"
              style={[
                styles.input,
                {
                  backgroundColor: palette.canvas,
                  borderColor: palette.borderStrong,
                  color: palette.fgPrimary,
                },
              ]}
            />

            <Text style={[styles.fieldMiniLabel, { color: palette.fgMuted }]}>STAGE</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipStrip}
            >
              {stages.map((st) => {
                const selected = (dealStageId ?? stages[0]?.id) === st.id;
                return (
                  <Pressable
                    key={st.id}
                    onPress={() => setDealStageId(st.id)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: selected ? palette.accent : palette.canvas,
                        borderColor: selected ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: selected ? palette.accentFg : palette.fgPrimary },
                      ]}
                    >
                      {st.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={[styles.fieldMiniLabel, { color: palette.fgMuted }]}>ASSIGNED BOT</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipStrip}
            >
              {minions.map((m) => {
                const selected = (dealOwnerId ?? minions[0]?.id) === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => setDealOwnerId(m.id)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: selected ? palette.accent : palette.canvas,
                        borderColor: selected ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: selected ? palette.accentFg : palette.fgPrimary },
                      ]}
                    >
                      {m.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={[styles.fieldMiniLabel, { color: palette.fgMuted }]}>
              NEXT STEP (OPTIONAL)
            </Text>
            <TextInput
              value={dealNextStep}
              onChangeText={setDealNextStep}
              placeholder="e.g. Send tailored proposal"
              placeholderTextColor={palette.fgMuted}
              accessibilityLabel="New deal next step"
              style={[
                styles.input,
                {
                  backgroundColor: palette.canvas,
                  borderColor: palette.borderSubtle,
                  color: palette.fgPrimary,
                },
              ]}
            />

            <Pressable
              disabled={savingDeal}
              onPress={() => void handleCreateDeal()}
              accessibilityLabel="Create Deal"
              style={[styles.approveBtn, { backgroundColor: palette.danger, marginTop: 6 }]}
            >
              {savingDeal ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.approveBtnText}>Create Deal</Text>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  headerSub: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  newDealBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  newDealBtnText: {
    color: '#FFFFFF',
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiCard: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 2,
  },
  kpiValue: {
    fontFamily: MONO_FONT,
    fontSize: 18,
    fontWeight: '700',
  },
  kpiLabel: {
    fontFamily: MONO_FONT,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 7,
  },
  tabPill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  tabPillText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
  },
  feedbackText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  sectionStack: {
    gap: 11,
  },
  chipStrip: {
    gap: 7,
    paddingVertical: 2,
  },
  filterChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  dealCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 9,
  },
  dealTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  dealTitle: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  dealCompany: {
    fontSize: 12.5,
  },
  dealAmount: {
    fontFamily: MONO_FONT,
    fontSize: 15.5,
    fontWeight: '700',
  },
  dealMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stageBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  stageBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  ownerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  ownerName: {
    fontSize: 12,
    fontWeight: '600',
  },
  nextStepText: {
    fontSize: 12,
  },
  trustStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  trustText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  followupCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  followupTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statusPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  statusPillText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  versionPill: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
  },
  recipientBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 4,
  },
  recipientLine: {
    fontSize: 13,
    fontWeight: '600',
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  consentMeta: {
    fontSize: 11.5,
  },
  consentBadge: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  staleWarn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 10,
    padding: 9,
  },
  staleWarnText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  subjectText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  bodyText: {
    fontSize: 13,
    lineHeight: 19,
  },
  attachList: {
    gap: 3,
  },
  attachText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  decisionStack: {
    gap: 8,
    marginTop: 4,
  },
  approveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 999,
    paddingVertical: 12,
  },
  approveBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 7,
  },
  outlineBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 9,
  },
  outlineBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingVertical: 10,
  },
  primaryBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  editStack: {
    gap: 8,
  },
  fieldMiniLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  input: {
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    minHeight: 110,
    textAlignVertical: 'top',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    padding: 0,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  contactAvatar: {
    width: 38,
    height: 38,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactInitial: {
    fontFamily: MONO_FONT,
    fontSize: 15,
    fontWeight: '700',
  },
  contactName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  contactSub: {
    fontSize: 12,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 7,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
});
