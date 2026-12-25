import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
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
  CheckCircle2,
  ChevronRight,
  MessageSquarePlus,
  Send,
  User,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileCrmDealDetailResult } from '../../../../shared/mobile-protocol';
import { MinionAvatar } from '../../../src/components/MinionAvatar';
import { formatCurrencyMinor } from '../../../src/lib/formatters';
import { useMobileStore } from '../../../src/store/mobileStore';
import { MONO_FONT } from '../../../src/theme/tokens';
import { useNothingTheme } from '../../../src/theme/useNothingTheme';

export default function CrmDealDetailScreen() {
  const { dealId: rawId } = useLocalSearchParams<{ dealId: string }>();
  const dealId = Array.isArray(rawId) ? rawId[0] ?? '' : rawId ?? '';

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const minions = useMobileStore((s) => s.minions);
  const crmOverview = useMobileStore((s) => s.crmOverview);
  const connectionState = useMobileStore((s) => s.connectionState);

  const loadCrmDealDetail = useMobileStore((s) => s.loadCrmDealDetail);
  const moveCrmDealStage = useMobileStore((s) => s.moveCrmDealStage);
  const saveCrmDeal = useMobileStore((s) => s.saveCrmDeal);
  const addCrmNote = useMobileStore((s) => s.addCrmNote);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const [detail, setDetail] = useState<MobileCrmDealDetailResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteKind, setNoteKind] = useState<'note' | 'call' | 'meeting'>('note');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');

  const stages = crmOverview?.stages ?? [];

  const refresh = useCallback(async () => {
    if (!dealId) return;
    if (!isOnline) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorText(null);
    try {
      const res = await loadCrmDealDetail(dealId);
      setDetail(res);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to load deal detail.');
    } finally {
      setLoading(false);
    }
  }, [dealId, isOnline, loadCrmDealDetail]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const flashNotice = (msg: string) => {
    setNoticeText(msg);
    setTimeout(() => setNoticeText(null), 2400);
  };

  const handleMoveStage = async (stageId: string, stageName: string) => {
    if (!canMutate || !detail || busy || detail.deal.stageId === stageId) return;
    setBusy(true);
    setErrorText(null);
    try {
      await moveCrmDealStage({ dealId: detail.deal.id, stageId });
      await refresh();
      flashNotice(`Moved deal to ${stageName}.`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to move deal stage.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignBot = async (minionId: string, botName: string) => {
    if (!canMutate || !detail || busy || detail.deal.ownerMinionId === minionId) return;
    setBusy(true);
    setErrorText(null);
    try {
      await saveCrmDeal({
        id: detail.deal.id,
        title: detail.deal.title,
        companyId: detail.deal.companyId,
        primaryContactId: detail.deal.primaryContactId,
        stageId: detail.deal.stageId,
        amountMinor: detail.deal.amountMinor,
        currency: detail.deal.currency,
        ownerMinionId: minionId,
        nextStep: detail.deal.nextStep,
        summary: detail.deal.summary,
      });
      await refresh();
      flashNotice(`Assigned deal to ${botName}.`);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to reassign bot.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = async () => {
    if (!canMutate || !detail || busy) return;
    if (!noteTitle.trim() || !noteBody.trim()) {
      setErrorText('Enter both a note title and details.');
      return;
    }
    setBusy(true);
    setErrorText(null);
    try {
      await addCrmNote({
        dealId: detail.deal.id,
        companyId: detail.deal.companyId,
        contactId: detail.deal.primaryContactId,
        kind: noteKind,
        title: noteTitle.trim(),
        body: noteBody.trim(),
      });
      setNoteTitle('');
      setNoteBody('');
      setNoteOpen(false);
      await refresh();
      flashNotice('CRM activity logged.');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to save note.');
    } finally {
      setBusy(false);
    }
  };

  const deal = detail?.deal ?? crmOverview?.deals.find((d) => d.id === dealId) ?? null;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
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
          accessibilityLabel="Back to CRM"
          style={[
            styles.iconBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]} numberOfLines={1}>
            {deal?.title ?? 'CRM Deal'}
          </Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]}>
            {deal ? `${formatCurrencyMinor(deal.amountMinor, deal.currency)} · ${deal.stageName.toUpperCase()}` : 'DEAL DETAIL'}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 32 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {errorText ? (
          <View
            style={[
              styles.banner,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={15} color={palette.dangerInk} />
            <Text style={[styles.bannerText, { color: palette.dangerInk }]}>{errorText}</Text>
          </View>
        ) : null}

        {noticeText ? (
          <View
            style={[
              styles.banner,
              { backgroundColor: palette.surface, borderColor: palette.statusOnline },
            ]}
          >
            <CheckCircle2 size={15} color={palette.statusOnline} />
            <Text style={[styles.bannerText, { color: palette.fgPrimary }]}>{noticeText}</Text>
          </View>
        ) : null}

        {loading && !detail ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={palette.fgPrimary} />
            <Text style={[styles.loadingText, { color: palette.fgMuted }]}>
              Loading deal details…
            </Text>
          </View>
        ) : null}

        {deal ? (
          <>
            {/* Stage Picker */}
            <View style={styles.sectionBlock}>
              <Text style={[styles.label, { color: palette.fgMuted }]}>PIPELINE STAGE</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipStrip}
              >
                {stages.map((st) => {
                  const active = deal.stageId === st.id;
                  return (
                    <Pressable
                      key={st.id}
                      disabled={!canMutate || busy}
                      onPress={() => void handleMoveStage(st.id, st.name)}
                      accessibilityLabel={`Move deal to ${st.name}`}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? palette.danger : palette.surface,
                          borderColor: active ? palette.danger : palette.borderSubtle,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: active ? '#FFFFFF' : palette.fgPrimary },
                        ]}
                      >
                        {st.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Bot Assignment Picker */}
            <View style={styles.sectionBlock}>
              <Text style={[styles.label, { color: palette.fgMuted }]}>ASSIGNED BOT</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipStrip}
              >
                {minions.map((m) => {
                  const active = deal.ownerMinionId === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      disabled={!canMutate || busy}
                      onPress={() => void handleAssignBot(m.id, m.name)}
                      accessibilityLabel={`Assign deal to ${m.name}`}
                      style={[
                        styles.botChip,
                        {
                          backgroundColor: active ? palette.accent : palette.surface,
                          borderColor: active ? palette.accent : palette.borderSubtle,
                        },
                      ]}
                    >
                      <MinionAvatar
                        characterId={m.characterId}
                        paletteId={m.paletteId}
                        size={22}
                        mono={monoAvatars}
                        wellColor={palette.botWell}
                      />
                      <Text
                        style={[
                          styles.chipText,
                          { color: active ? palette.accentFg : palette.fgPrimary },
                        ]}
                      >
                        {m.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Deal Overview Card */}
            <View
              style={[
                styles.card,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>Summary</Text>
              <Text style={[styles.cardBody, { color: palette.fgSecondary }]}>
                {deal.summary || 'No deal summary added yet.'}
              </Text>
              {deal.nextStep ? (
                <Text style={[styles.nextStep, { color: palette.fgPrimary }]}>
                  Next step: {deal.nextStep}
                </Text>
              ) : null}
            </View>

            {/* Primary Contact shortcut */}
            {detail?.primaryContact ? (
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/crm/contact/[contactId]',
                    params: { contactId: detail.primaryContact!.id },
                  })
                }
                style={[
                  styles.contactLinkCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <User size={16} color={palette.fgPrimary} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                    {detail.primaryContact.fullName}
                  </Text>
                  <Text style={[styles.cardBody, { color: palette.fgSecondary }]}>
                    {detail.primaryContact.email || detail.primaryContact.jobTitle || 'Primary contact'}
                  </Text>
                </View>
                <ChevronRight size={16} color={palette.fgMuted} />
              </Pressable>
            ) : null}

            {/* Linked Follow-ups shortcut */}
            {detail && detail.followups.length > 0 ? (
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/crm', params: { tab: 'followups' } })
                }
                style={[
                  styles.contactLinkCard,
                  { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
                ]}
              >
                <Send size={16} color={palette.dangerInk} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: palette.dangerInk }]}>
                    {detail.followups.length}{' '}
                    {detail.followups.length === 1 ? 'customer follow-up' : 'customer follow-ups'}
                  </Text>
                  <Text style={[styles.cardBody, { color: palette.fgPrimary }]}>
                    Tap to inspect, revise, or approve draft in Follow-ups.
                  </Text>
                </View>
                <ChevronRight size={16} color={palette.dangerInk} />
              </Pressable>
            ) : null}

            {/* Activity Timeline + Add Note */}
            <View style={styles.sectionBlock}>
              <View style={styles.labelRow}>
                <Text style={[styles.label, { color: palette.fgMuted }]}>
                  ACTIVITY · {detail?.activities.length ?? 0}
                </Text>
                <Pressable
                  disabled={!canMutate}
                  onPress={() => setNoteOpen((v) => !v)}
                  accessibilityLabel="Add CRM Note"
                  style={[
                    styles.smallBtn,
                    {
                      backgroundColor: noteOpen ? palette.surface2 : palette.danger,
                      opacity: canMutate ? 1 : 0.45,
                    },
                  ]}
                >
                  <MessageSquarePlus
                    size={12}
                    color={noteOpen ? palette.fgPrimary : '#FFFFFF'}
                  />
                  <Text
                    style={[
                      styles.smallBtnText,
                      { color: noteOpen ? palette.fgPrimary : '#FFFFFF' },
                    ]}
                  >
                    {noteOpen ? 'Close' : '+ Note'}
                  </Text>
                </Pressable>
              </View>

              {noteOpen ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                  ]}
                >
                  <View style={styles.kindRow}>
                    {(['note', 'call', 'meeting'] as const).map((k) => (
                      <Pressable
                        key={k}
                        onPress={() => setNoteKind(k)}
                        style={[
                          styles.kindPill,
                          {
                            backgroundColor: noteKind === k ? palette.accent : palette.surface2,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.kindPillText,
                            { color: noteKind === k ? palette.accentFg : palette.fgPrimary },
                          ]}
                        >
                          {k.toUpperCase()}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <TextInput
                    value={noteTitle}
                    onChangeText={setNoteTitle}
                    placeholder="Note headline (e.g. Legal approved Net-30)"
                    placeholderTextColor={palette.fgMuted}
                    accessibilityLabel="CRM note title"
                    style={[
                      styles.input,
                      {
                        backgroundColor: palette.canvas,
                        borderColor: palette.borderSubtle,
                        color: palette.fgPrimary,
                      },
                    ]}
                  />
                  <TextInput
                    value={noteBody}
                    onChangeText={setNoteBody}
                    placeholder="Details…"
                    placeholderTextColor={palette.fgMuted}
                    multiline
                    numberOfLines={3}
                    accessibilityLabel="CRM note body"
                    style={[
                      styles.textArea,
                      {
                        backgroundColor: palette.canvas,
                        borderColor: palette.borderSubtle,
                        color: palette.fgPrimary,
                      },
                    ]}
                  />
                  <Pressable
                    disabled={busy}
                    onPress={() => void handleAddNote()}
                    accessibilityLabel="Save CRM Note"
                    style={[styles.saveBtn, { backgroundColor: palette.danger }]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.saveBtnText}>Save Note</Text>
                    )}
                  </Pressable>
                </View>
              ) : null}

              {(detail?.activities ?? []).map((act) => (
                <View
                  key={act.id}
                  style={[
                    styles.activityCard,
                    { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                  ]}
                >
                  <View style={styles.labelRow}>
                    <Text style={[styles.actKind, { color: palette.fgMuted }]}>
                      {act.kind.replace('_', ' ').toUpperCase()} · {act.authorName}
                    </Text>
                  </View>
                  <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>{act.title}</Text>
                  {act.body ? (
                    <Text style={[styles.cardBody, { color: palette.fgSecondary }]}>
                      {act.body}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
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
    fontSize: 16.5,
    fontWeight: '700',
  },
  headerSub: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    gap: 15,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
  },
  bannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 14,
  },
  loadingText: {
    fontSize: 13,
  },
  sectionBlock: {
    gap: 8,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1,
  },
  chipStrip: {
    gap: 7,
    paddingVertical: 2,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  botChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    gap: 7,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  cardBody: {
    fontSize: 13,
    lineHeight: 18,
  },
  nextStep: {
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 2,
  },
  contactLinkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
  },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  smallBtnText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  kindRow: {
    flexDirection: 'row',
    gap: 7,
  },
  kindPill: {
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  kindPillText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    minHeight: 82,
    textAlignVertical: 'top',
  },
  saveBtn: {
    borderRadius: 999,
    paddingVertical: 11,
    alignItems: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  activityCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  actKind: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
});
