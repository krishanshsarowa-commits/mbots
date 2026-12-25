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
  Building2,
  CheckCircle2,
  ChevronRight,
  Mail,
  MessageSquarePlus,
  Phone,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileCrmContactDetailResult } from '../../../../shared/mobile-protocol';
import { formatCurrencyMinor } from '../../../src/lib/formatters';
import { useMobileStore } from '../../../src/store/mobileStore';
import { MONO_FONT } from '../../../src/theme/tokens';
import { useNothingTheme } from '../../../src/theme/useNothingTheme';

export default function CrmContactDetailScreen() {
  const { contactId: rawId } = useLocalSearchParams<{ contactId: string }>();
  const contactId = Array.isArray(rawId) ? rawId[0] ?? '' : rawId ?? '';

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const crmOverview = useMobileStore((s) => s.crmOverview);
  const connectionState = useMobileStore((s) => s.connectionState);
  const loadCrmContactDetail = useMobileStore((s) => s.loadCrmContactDetail);
  const addCrmNote = useMobileStore((s) => s.addCrmNote);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const [detail, setDetail] = useState<MobileCrmContactDetailResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');

  const refresh = useCallback(async () => {
    if (!contactId) return;
    if (!isOnline) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorText(null);
    try {
      const res = await loadCrmContactDetail(contactId);
      setDetail(res);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to load contact detail.');
    } finally {
      setLoading(false);
    }
  }, [contactId, isOnline, loadCrmContactDetail]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleSaveNote = async () => {
    if (!canMutate || !detail || busy) return;
    if (!noteTitle.trim() || !noteBody.trim()) {
      setErrorText('Enter a headline and note text.');
      return;
    }
    setBusy(true);
    setErrorText(null);
    try {
      await addCrmNote({
        contactId: detail.contact.id,
        companyId: detail.contact.companyId,
        kind: 'note',
        title: noteTitle.trim(),
        body: noteBody.trim(),
      });
      setNoteTitle('');
      setNoteBody('');
      setNoteOpen(false);
      await refresh();
      setNoticeText('Note added to contact timeline.');
      setTimeout(() => setNoticeText(null), 2400);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to save note.');
    } finally {
      setBusy(false);
    }
  };

  const contact = detail?.contact ?? crmOverview?.contacts.find((c) => c.id === contactId) ?? null;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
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
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]} numberOfLines={1}>
            {contact?.fullName ?? 'Contact'}
          </Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]} numberOfLines={1}>
            {contact?.jobTitle || contact?.companyName || 'CRM CONTACT'}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 30 },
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
          <ActivityIndicator size="small" color={palette.fgPrimary} />
        ) : null}

        {contact ? (
          <>
            <View
              style={[
                styles.card,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <View style={styles.consentRow}>
                <Text style={[styles.label, { color: palette.fgMuted }]}>CONTACT PROFILE</Text>
                <Text
                  style={[
                    styles.consentBadge,
                    {
                      color:
                        contact.consentStatus === 'opted_in'
                          ? palette.statusOnline
                          : contact.consentStatus === 'opted_out'
                            ? palette.dangerInk
                            : palette.fgMuted,
                    },
                  ]}
                >
                  {contact.consentStatus.replace('_', ' ').toUpperCase()}
                </Text>
              </View>
              {contact.companyName ? (
                <View style={styles.infoLine}>
                  <Building2 size={14} color={palette.fgMuted} />
                  <Text style={[styles.infoText, { color: palette.fgPrimary }]}>
                    {contact.companyName}
                  </Text>
                </View>
              ) : null}
              {contact.email ? (
                <View style={styles.infoLine}>
                  <Mail size={14} color={palette.fgMuted} />
                  <Text style={[styles.infoText, { color: palette.fgPrimary }]}>
                    {contact.email}
                  </Text>
                </View>
              ) : null}
              {contact.phone ? (
                <View style={styles.infoLine}>
                  <Phone size={14} color={palette.fgMuted} />
                  <Text style={[styles.infoText, { color: palette.fgPrimary }]}>
                    {contact.phone}
                  </Text>
                </View>
              ) : null}
              {contact.notesSummary ? (
                <Text style={[styles.notesBody, { color: palette.fgSecondary }]}>
                  {contact.notesSummary}
                </Text>
              ) : null}
            </View>

            {detail && detail.deals.length > 0 ? (
              <View style={styles.sectionBlock}>
                <Text style={[styles.label, { color: palette.fgMuted }]}>
                  LINKED DEALS · {detail.deals.length}
                </Text>
                {detail.deals.map((d) => (
                  <Pressable
                    key={d.id}
                    onPress={() =>
                      router.push({ pathname: '/crm/deal/[dealId]', params: { dealId: d.id } })
                    }
                    style={[
                      styles.dealRow,
                      { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>{d.title}</Text>
                      <Text style={[styles.notesBody, { color: palette.fgMuted }]}>
                        {d.stageName} · {formatCurrencyMinor(d.amountMinor, d.currency)}
                      </Text>
                    </View>
                    <ChevronRight size={15} color={palette.fgMuted} />
                  </Pressable>
                ))}
              </View>
            ) : null}

            <View style={styles.sectionBlock}>
              <View style={styles.consentRow}>
                <Text style={[styles.label, { color: palette.fgMuted }]}>
                  TIMELINE · {detail?.activities.length ?? 0}
                </Text>
                <Pressable
                  disabled={!canMutate}
                  onPress={() => setNoteOpen((v) => !v)}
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
                  <TextInput
                    value={noteTitle}
                    onChangeText={setNoteTitle}
                    placeholder="Note headline"
                    placeholderTextColor={palette.fgMuted}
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
                    onPress={() => void handleSaveNote()}
                    style={[styles.saveBtn, { backgroundColor: palette.danger }]}
                  >
                    <Text style={styles.saveBtnText}>Save Note</Text>
                  </Pressable>
                </View>
              ) : null}

              {(detail?.activities ?? []).map((act) => (
                <View
                  key={act.id}
                  style={[
                    styles.card,
                    { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                  ]}
                >
                  <Text style={[styles.actMeta, { color: palette.fgMuted }]}>
                    {act.kind.replace('_', ' ').toUpperCase()} · {act.authorName}
                  </Text>
                  <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>{act.title}</Text>
                  {act.body ? (
                    <Text style={[styles.notesBody, { color: palette.fgSecondary }]}>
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
    gap: 14,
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
  sectionBlock: {
    gap: 8,
  },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    gap: 7,
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1,
  },
  consentBadge: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  infoLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  infoText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  notesBody: {
    fontSize: 13,
    lineHeight: 18,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  dealRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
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
  actMeta: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
});
