import React, { useMemo, useState } from 'react';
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
import { useRouter } from 'expo-router';
import {
  Hash,
  Paperclip,
  Send,
  Share2,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MinionAvatar } from '../src/components/MinionAvatar';
import {
  clearPendingShareIntent,
  composeSharedMessageContent,
  estimateBase64Bytes,
} from '../src/share/shareIntent';
import { useMobileStore } from '../src/store/mobileStore';
import { MONO_FONT } from '../src/theme/tokens';
import { useNothingTheme } from '../src/theme/useNothingTheme';

type ShareTarget =
  | { kind: 'muse'; id: 'muse'; label: string }
  | { kind: 'channel'; id: string; label: string }
  | { kind: 'bot'; id: string; label: string };

export default function ShareToMbotsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { palette, monoAvatars } = useNothingTheme();

  const pendingShare = useMobileStore((s) => s.pendingShare);
  const setPendingShare = useMobileStore((s) => s.setPendingShare);
  const minions = useMobileStore((s) => s.minions);
  const channels = useMobileStore((s) => s.channels);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const computers = useMobileStore((s) => s.computers);
  const connectionState = useMobileStore((s) => s.connectionState);
  const loadMinionThreads = useMobileStore((s) => s.loadMinionThreads);
  const sendChatMessage = useMobileStore((s) => s.sendChatMessage);
  const sendChannelMessage = useMobileStore((s) => s.sendChannelMessage);
  const sendMuseMessage = useMobileStore((s) => s.sendMuseMessage);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';

  const defaultTarget: ShareTarget = useMemo(() => {
    if (minions.length > 0) {
      return { kind: 'bot', id: minions[0]!.id, label: minions[0]!.name };
    }
    return { kind: 'muse', id: 'muse', label: 'M Muse' };
  }, [minions]);

  const [selected, setSelected] = useState<ShareTarget>(defaultTarget);
  const [note, setNote] = useState('');
  const [removedIndices, setRemovedIndices] = useState<number[]>([]);
  const [sending, setSending] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const keptAttachments = useMemo(() => {
    if (!pendingShare) return [];
    return pendingShare.attachments.filter((_, idx) => !removedIndices.includes(idx));
  }, [pendingShare, removedIndices]);

  const handleCancel = () => {
    setPendingShare(null);
    void clearPendingShareIntent();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  };

  const handleSend = async () => {
    if (!pendingShare || sending) return;
    if (!activeHostDeviceId) {
      setErrorText('Pair a desktop computer first before sharing into M Bots.');
      return;
    }
    if (isReadOnly) {
      setErrorText('This phone is paired in Read only mode and cannot send messages.');
      return;
    }
    const content = composeSharedMessageContent(
      {
        subject: pendingShare.subject,
        text: pendingShare.text,
        attachments: keptAttachments,
      },
      note,
    );
    if (!content) {
      setErrorText('Add a short note or shared content before sending.');
      return;
    }

    setSending(true);
    setErrorText(null);
    try {
      if (selected.kind === 'muse') {
        await sendMuseMessage(null, content);
        setPendingShare(null);
        void clearPendingShareIntent();
        router.replace('/muse');
        return;
      }
      if (selected.kind === 'channel') {
        await sendChannelMessage(selected.id, content, keptAttachments);
        setPendingShare(null);
        void clearPendingShareIntent();
        router.replace({ pathname: '/channel/[channelId]', params: { channelId: selected.id } });
        return;
      }
      const threads = await loadMinionThreads(selected.id);
      const targetThreadId = threads[0]?.id;
      if (!targetThreadId) {
        throw new Error(`Could not open ${selected.label}'s thread yet. Connect and retry.`);
      }
      await sendChatMessage(targetThreadId, selected.id, content, keptAttachments);
      setPendingShare(null);
      void clearPendingShareIntent();
      router.replace({ pathname: '/chat/[minionId]', params: { minionId: selected.id } });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to deliver shared content.');
    } finally {
      setSending(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 10,
            backgroundColor: palette.surface,
            borderBottomColor: palette.borderSubtle,
          },
        ]}
      >
        <View style={styles.headerLeft}>
          <Share2 size={18} color={palette.danger} />
          <View>
            <Text style={[styles.eyebrow, { color: palette.fgMuted }]}>ANDROID SHARE</Text>
            <Text style={[styles.title, { color: palette.fgPrimary }]}>Share to M Bots</Text>
          </View>
        </View>
        <Pressable
          onPress={handleCancel}
          hitSlop={10}
          accessibilityLabel="Close Share to M Bots"
          style={[
            styles.closeBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <X size={18} color={palette.fgPrimary} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        {!pendingShare ? (
          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
              Nothing shared yet
            </Text>
            <Text style={[styles.cardText, { color: palette.fgSecondary }]}>
              Use Android&apos;s Share button from Chrome, Files, Photos, or Gmail and pick M Bots
              to hand links or files straight to your team.
            </Text>
          </View>
        ) : (
          <>
            {!isOnline ? (
              <View
                style={[
                  styles.offlineBanner,
                  { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                ]}
              >
                <WifiOff size={15} color={palette.danger} />
                <Text style={[styles.offlineText, { color: palette.fgSecondary }]}>
                  Offline mode: this share will queue in your FIFO outbox and auto-send on
                  reconnect.
                </Text>
              </View>
            ) : null}

            {errorText ? (
              <View
                style={[
                  styles.errorBox,
                  { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
                ]}
              >
                <Text style={[styles.errorText, { color: palette.dangerInk }]}>{errorText}</Text>
              </View>
            ) : null}

            {/* Shared Payload Preview */}
            <View
              style={[
                styles.card,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <Text style={[styles.sectionLabel, { color: palette.fgMuted }]}>
                SHARED CONTENT
              </Text>
              {pendingShare.subject ? (
                <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                  {pendingShare.subject}
                </Text>
              ) : null}
              {pendingShare.text ? (
                <Text style={[styles.sharedText, { color: palette.fgSecondary }]} selectable>
                  {pendingShare.text}
                </Text>
              ) : null}

              {keptAttachments.length > 0 ? (
                <View style={styles.attachList}>
                  {pendingShare.attachments.map((att, idx) => {
                    if (removedIndices.includes(idx)) return null;
                    const kb = Math.max(1, Math.round(estimateBase64Bytes(att.dataBase64) / 1024));
                    return (
                      <View
                        key={`${att.name}-${idx}`}
                        style={[
                          styles.attachChip,
                          { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                        ]}
                      >
                        <Paperclip size={13} color={palette.fgPrimary} />
                        <Text
                          style={[styles.attachName, { color: palette.fgPrimary }]}
                          numberOfLines={1}
                        >
                          {att.name} · {kb} KB
                        </Text>
                        <Pressable
                          onPress={() => setRemovedIndices((prev) => [...prev, idx])}
                          hitSlop={6}
                          accessibilityLabel={`Remove ${att.name}`}
                        >
                          <X size={13} color={palette.fgMuted} />
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              <Text style={[styles.sectionLabel, { color: palette.fgMuted, marginTop: 6 }]}>
                OPTIONAL INSTRUCTION
              </Text>
              <TextInput
                value={note}
                onChangeText={setNote}
                placeholder="Tell your bot what to do with this…"
                placeholderTextColor={palette.fgMuted}
                multiline
                accessibilityLabel="Instruction for shared content"
                style={[
                  styles.noteInput,
                  {
                    color: palette.fgPrimary,
                    backgroundColor: palette.surface2,
                    borderColor: palette.borderSubtle,
                  },
                ]}
              />
            </View>

            {/* Destination Picker */}
            <View style={styles.destSection}>
              <Text style={[styles.sectionLabel, { color: palette.fgMuted }]}>
                SEND TO M MUSE
              </Text>
              <Pressable
                onPress={() => setSelected({ kind: 'muse', id: 'muse', label: 'M Muse' })}
                accessibilityLabel="Send to M Muse"
                style={[
                  styles.destRow,
                  {
                    backgroundColor:
                      selected.kind === 'muse' ? palette.accent : palette.surface,
                    borderColor:
                      selected.kind === 'muse' ? palette.accent : palette.borderSubtle,
                  },
                ]}
              >
                <Sparkles
                  size={17}
                  color={selected.kind === 'muse' ? palette.accentFg : palette.danger}
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.destTitle,
                      { color: selected.kind === 'muse' ? palette.accentFg : palette.fgPrimary },
                    ]}
                  >
                    M Muse
                  </Text>
                  <Text
                    style={[
                      styles.destSub,
                      {
                        color:
                          selected.kind === 'muse' ? palette.accentFg : palette.fgSecondary,
                        opacity: selected.kind === 'muse' ? 0.8 : 1,
                      },
                    ]}
                  >
                    Personal assistant & Space creator
                  </Text>
                </View>
              </Pressable>
            </View>

            {channels.length > 0 ? (
              <View style={styles.destSection}>
                <Text style={[styles.sectionLabel, { color: palette.fgMuted }]}>
                  GROUP CHANNELS
                </Text>
                {channels.map((ch) => {
                  const active = selected.kind === 'channel' && selected.id === ch.id;
                  return (
                    <Pressable
                      key={ch.id}
                      onPress={() =>
                        setSelected({ kind: 'channel', id: ch.id, label: `# ${ch.name}` })
                      }
                      accessibilityLabel={`Send to channel ${ch.name}`}
                      style={[
                        styles.destRow,
                        {
                          backgroundColor: active ? palette.accent : palette.surface,
                          borderColor: active ? palette.accent : palette.borderSubtle,
                        },
                      ]}
                    >
                      <Hash size={17} color={active ? palette.accentFg : palette.fgPrimary} />
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.destTitle,
                            { color: active ? palette.accentFg : palette.fgPrimary },
                          ]}
                        >
                          # {ch.name}
                        </Text>
                        <Text
                          style={[
                            styles.destSub,
                            {
                              color: active ? palette.accentFg : palette.fgSecondary,
                              opacity: active ? 0.8 : 1,
                            },
                          ]}
                        >
                          {ch.members.length} teammates
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.destSection}>
              <Text style={[styles.sectionLabel, { color: palette.fgMuted }]}>YOUR TEAM</Text>
              {minions.map((m) => {
                const active = selected.kind === 'bot' && selected.id === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => setSelected({ kind: 'bot', id: m.id, label: m.name })}
                    accessibilityLabel={`Send to bot ${m.name}`}
                    style={[
                      styles.destRow,
                      {
                        backgroundColor: active ? palette.accent : palette.surface,
                        borderColor: active ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <MinionAvatar
                      characterId={m.characterId}
                      paletteId={m.paletteId}
                      size={36}
                      mono={monoAvatars}
                      wellColor={palette.botWell}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.destTitle,
                          { color: active ? palette.accentFg : palette.fgPrimary },
                        ]}
                      >
                        {m.name}
                      </Text>
                      <Text
                        style={[
                          styles.destSub,
                          {
                            color: active ? palette.accentFg : palette.fgSecondary,
                            opacity: active ? 0.8 : 1,
                          },
                        ]}
                      >
                        {m.roleId}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <Pressable
              onPress={() => void handleSend()}
              disabled={sending}
              accessibilityLabel={`Send shared content to ${selected.label}`}
              style={({ pressed }) => [
                styles.sendBtn,
                { backgroundColor: palette.danger, opacity: sending || pressed ? 0.8 : 1 },
              ]}
            >
              {sending ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <>
                  <Send size={15} color="#FFFFFF" />
                  <Text style={styles.sendBtnText}>
                    {isOnline ? `Send to ${selected.label}` : `Queue for ${selected.label}`}
                  </Text>
                </>
              )}
            </Pressable>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  eyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    padding: 16,
    gap: 14,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  offlineText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 8,
  },
  sectionLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  cardText: {
    fontSize: 13,
    lineHeight: 19,
  },
  sharedText: {
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    lineHeight: 18,
  },
  attachList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  attachChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  attachName: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 1,
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 68,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
  destSection: {
    gap: 8,
  },
  destRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  destTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  destSub: {
    fontSize: 12,
  },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 999,
    paddingVertical: 15,
    marginTop: 6,
  },
  sendBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
