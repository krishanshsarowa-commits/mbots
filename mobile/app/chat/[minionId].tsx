import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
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
  ArrowLeft,
  ChevronDown,
  Clock,
  Globe,
  MessageSquarePlus,
  SlidersHorizontal,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileAttachmentInput } from '../../../shared/mobile-protocol';
import { ChatComposer } from '../../src/components/ChatComposer';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export default function BotChatScreen() {
  const { minionId: rawMinionId } = useLocalSearchParams<{ minionId: string }>();
  const minionId = Array.isArray(rawMinionId) ? rawMinionId[0] ?? '' : rawMinionId ?? '';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const minions = useMobileStore((s) => s.minions);
  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const minionExpressions = useMobileStore((s) => s.minionExpressions);
  const threadsByMinion = useMobileStore((s) => s.threadsByMinion);
  const messagesByThread = useMobileStore((s) => s.messagesByThread);
  const streamingChatByThread = useMobileStore((s) => s.streamingChatByThread);
  const outbox = useMobileStore((s) => s.outbox);

  const loadMinionThreads = useMobileStore((s) => s.loadMinionThreads);
  const createMinionThread = useMobileStore((s) => s.createMinionThread);
  const loadThreadMessages = useMobileStore((s) => s.loadThreadMessages);
  const sendChatMessage = useMobileStore((s) => s.sendChatMessage);
  const stopChat = useMobileStore((s) => s.stopChat);
  const dismissOutboxItem = useMobileStore((s) => s.dismissOutboxItem);

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [threadModalOpen, setThreadModalOpen] = useState(false);
  const [newThreadTitle, setNewThreadTitle] = useState('');
  const [creatingThread, setCreatingThread] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const minion = useMemo(
    () => minions.find((m) => m.id === minionId) ?? null,
    [minions, minionId],
  );
  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const threads = threadsByMinion[minionId] ?? [];
  const activeThread = useMemo(() => {
    if (selectedThreadId) {
      const hit = threads.find((t) => t.id === selectedThreadId);
      if (hit) return hit;
    }
    return threads[0] ?? null;
  }, [threads, selectedThreadId]);

  const activeThreadId = activeThread?.id ?? null;
  const messages = activeThreadId ? messagesByThread[activeThreadId] ?? [] : [];
  const streaming = activeThreadId ? streamingChatByThread[activeThreadId] ?? null : null;
  const queuedItems = useMemo(
    () =>
      activeThreadId
        ? outbox.filter((o) => o.targetKind === 'chat' && o.targetId === activeThreadId)
        : [],
    [outbox, activeThreadId],
  );
  const expression = minionExpressions[minionId] ?? (streaming ? 'working' : 'idle');
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';

  useEffect(() => {
    if (!minionId) return;
    void loadMinionThreads(minionId);
  }, [minionId, connectionState, loadMinionThreads]);

  useEffect(() => {
    if (!activeThreadId) return;
    void loadThreadMessages(activeThreadId);
  }, [activeThreadId, connectionState, loadThreadMessages]);

  useEffect(() => {
    const timer = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [messages.length, streaming?.content, queuedItems.length]);

  const handleSend = async (content: string, attachments: MobileAttachmentInput[]) => {
    let tid = activeThreadId;
    if (!tid) {
      const loaded = await loadMinionThreads(minionId);
      tid = loaded[0]?.id ?? null;
    }
    if (!tid) {
      throw new Error('Thread is still loading. Connect to desktop and retry.');
    }
    await sendChatMessage(tid, minionId, content, attachments);
  };

  const handleCreateThread = async () => {
    if (!isOnline || creatingThread) return;
    setCreatingThread(true);
    try {
      const created = await createMinionThread(
        minionId,
        newThreadTitle.trim() || `Chat ${threads.length + 1}`,
      );
      setSelectedThreadId(created.id);
      setNewThreadTitle('');
      setThreadModalOpen(false);
    } finally {
      setCreatingThread(false);
    }
  };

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
          accessibilityLabel="Back to Team"
          style={[
            styles.backBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>

        {minion ? (
          <MinionAvatar
            characterId={minion.characterId}
            paletteId={minion.paletteId}
            expression={expression}
            size={38}
            mono={monoAvatars}
            wellColor={palette.botWell}
          />
        ) : null}

        <View style={styles.headerBody}>
          <Text style={[styles.headerName, { color: palette.fgPrimary }]} numberOfLines={1}>
            {minion?.name ?? 'Bot Chat'}
          </Text>
          <Pressable
            onPress={() => setThreadModalOpen(true)}
            style={styles.threadPill}
            accessibilityLabel="Switch conversation thread"
          >
            <Text style={[styles.threadTitle, { color: palette.fgSecondary }]} numberOfLines={1}>
              {activeThread?.title ?? 'Main'}
            </Text>
            <ChevronDown size={13} color={palette.fgMuted} />
          </Pressable>
        </View>

        <Pressable
          onPress={() =>
            router.push({ pathname: '/browser/[minionId]', params: { minionId } })
          }
          hitSlop={8}
          accessibilityLabel="Open Remote Browser"
          style={[
            styles.backBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <Globe size={16} color={palette.fgPrimary} />
        </Pressable>

        <Pressable
          onPress={() =>
            router.push({ pathname: '/bot/[minionId]', params: { minionId } })
          }
          hitSlop={8}
          accessibilityLabel="Bot profile and settings"
          style={[
            styles.backBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <SlidersHorizontal size={16} color={palette.fgPrimary} />
        </Pressable>

        <View
          style={[
            styles.stateBadge,
            {
              backgroundColor: isOnline ? palette.surface2 : palette.dangerSubtle,
              borderColor: isOnline ? palette.borderSubtle : palette.dangerBorder,
            },
          ]}
        >
          <View
            style={[
              styles.stateDot,
              { backgroundColor: isOnline ? palette.statusOnline : palette.statusOffline },
            ]}
          />
          <Text
            style={[
              styles.stateText,
              { color: isOnline ? palette.fgSecondary : palette.dangerInk },
            ]}
          >
            {isOnline ? 'LIVE' : 'OFFLINE'}
          </Text>
        </View>
      </View>

      {/* Messages */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.messagesContainer}
        keyboardShouldPersistTaps="handled"
      >
        {messages.length === 0 && !streaming && queuedItems.length === 0 ? (
          <View
            style={[
              styles.emptyState,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            {minion ? (
              <MinionAvatar
                characterId={minion.characterId}
                paletteId={minion.paletteId}
                expression="idle"
                size={56}
                mono={monoAvatars}
                wellColor={palette.botWell}
              />
            ) : null}
            <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
              Start a conversation with {minion?.name ?? 'your bot'}
            </Text>
            <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
              Type a message, attach a photo or document, or tap the mic to dictate by voice.
            </Text>
          </View>
        ) : null}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <View
              key={msg.id}
              style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowBot]}
            >
              {!isUser && minion ? (
                <MinionAvatar
                  characterId={minion.characterId}
                  paletteId={minion.paletteId}
                  expression="idle"
                  size={28}
                  mono={monoAvatars}
                  wellColor={palette.botWell}
                />
              ) : null}
              <View
                style={[
                  styles.bubble,
                  isUser
                    ? {
                        backgroundColor: palette.accent,
                        borderColor: palette.accent,
                      }
                    : {
                        backgroundColor: palette.surface,
                        borderColor:
                          msg.status === 'error' ? palette.dangerBorder : palette.borderSubtle,
                      },
                ]}
              >
                <Text
                  style={[
                    styles.bubbleText,
                    { color: isUser ? palette.accentFg : palette.fgPrimary },
                  ]}
                >
                  {msg.content || msg.errorText || '(empty reply)'}
                </Text>
                <View style={styles.metaRow}>
                  <Text
                    style={[
                      styles.metaText,
                      {
                        color: isUser ? palette.accentFg : palette.fgMuted,
                        opacity: isUser ? 0.72 : 1,
                      },
                    ]}
                  >
                    {formatTime(msg.createdAt)}
                    {!isUser && msg.modelId ? ` · ${msg.modelId}` : ''}
                    {msg.status === 'stopped' ? ' · STOPPED' : ''}
                  </Text>
                </View>
              </View>
            </View>
          );
        })}

        {/* Live Streaming Bubble */}
        {streaming ? (
          <View style={[styles.msgRow, styles.msgRowBot]}>
            {minion ? (
              <MinionAvatar
                characterId={minion.characterId}
                paletteId={minion.paletteId}
                expression={streaming.content ? 'working' : 'thinking'}
                size={28}
                mono={monoAvatars}
                wellColor={palette.botWell}
              />
            ) : null}
            <View
              style={[
                styles.bubble,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <Text style={[styles.bubbleText, { color: palette.fgPrimary }]}>
                {streaming.content || `${minion?.name ?? 'Bot'} is thinking…`}
              </Text>
              <Text style={[styles.streamingTag, { color: palette.danger }]}>STREAMING LIVE</Text>
            </View>
          </View>
        ) : null}

        {/* Offline Outbox Queued Bubbles */}
        {queuedItems.map((item) => (
          <View key={item.clientMessageId} style={[styles.msgRow, styles.msgRowUser]}>
            <View
              style={[
                styles.bubble,
                {
                  backgroundColor: palette.surface2,
                  borderColor:
                    item.status === 'failed' ? palette.dangerBorder : palette.borderStrong,
                  borderStyle: 'dashed',
                },
              ]}
            >
              <Text style={[styles.bubbleText, { color: palette.fgPrimary }]}>{item.content}</Text>
              <View style={styles.queuedFooter}>
                <Clock size={11} color={item.status === 'failed' ? palette.dangerInk : palette.fgMuted} />
                <Text
                  style={[
                    styles.queuedLabel,
                    { color: item.status === 'failed' ? palette.dangerInk : palette.fgMuted },
                  ]}
                >
                  {item.status === 'sending'
                    ? 'SENDING…'
                    : item.status === 'failed'
                      ? item.errorText || 'FAILED TO SEND'
                      : 'QUEUED · SENDS ON RECONNECT'}
                </Text>
                {item.status === 'failed' ? (
                  <Pressable onPress={() => dismissOutboxItem(item.clientMessageId)} hitSlop={6}>
                    <X size={12} color={palette.dangerInk} />
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Shared Composer */}
      <ChatComposer
        placeholder={`Message ${minion?.name ?? 'bot'}…`}
        palette={palette}
        bottomInset={insets.bottom}
        offline={!isOnline}
        readOnly={isReadOnly}
        streaming={streaming !== null}
        allowAttachments
        onSend={handleSend}
        onStop={activeThreadId ? () => void stopChat(activeThreadId) : undefined}
      />

      {/* Thread Switcher Modal */}
      <Modal
        visible={threadModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setThreadModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: palette.surface, borderColor: palette.borderStrong },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.fgPrimary }]}>
                {minion?.name?.toUpperCase() ?? 'BOT'} THREADS
              </Text>
              <Pressable onPress={() => setThreadModalOpen(false)} hitSlop={10}>
                <X size={20} color={palette.fgPrimary} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 8 }}>
              {threads.map((t) => {
                const selected = t.id === activeThreadId;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => {
                      setSelectedThreadId(t.id);
                      setThreadModalOpen(false);
                    }}
                    style={[
                      styles.threadRow,
                      {
                        backgroundColor: selected ? palette.subtle : palette.surface2,
                        borderColor: selected ? palette.borderStrong : palette.borderSubtle,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.threadRowTitle, { color: palette.fgPrimary }]}>
                        {t.title}
                      </Text>
                      <Text style={[styles.threadRowMeta, { color: palette.fgMuted }]}>
                        {t.messageCount} messages{t.isMain ? ' · Main' : ''}
                      </Text>
                    </View>
                    {selected ? (
                      <View style={[styles.activeDot, { backgroundColor: palette.danger }]} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>

            {isOnline && !isReadOnly ? (
              <View style={styles.newThreadRow}>
                <TextInput
                  value={newThreadTitle}
                  onChangeText={setNewThreadTitle}
                  placeholder="New thread title…"
                  placeholderTextColor={palette.fgMuted}
                  style={[
                    styles.newThreadInput,
                    {
                      backgroundColor: palette.surface2,
                      borderColor: palette.borderSubtle,
                      color: palette.fgPrimary,
                    },
                  ]}
                />
                <Pressable
                  onPress={() => void handleCreateThread()}
                  disabled={creatingThread}
                  style={[styles.newThreadBtn, { backgroundColor: palette.danger }]}
                >
                  <MessageSquarePlus size={15} color="#FFFFFF" />
                  <Text style={styles.newThreadBtnText}>New</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBody: {
    flex: 1,
    minWidth: 0,
  },
  headerName: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  threadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 1,
  },
  threadTitle: {
    fontSize: 12,
  },
  stateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  stateDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  stateText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  messagesContainer: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
    flexGrow: 1,
  },
  emptyState: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    gap: 8,
    marginTop: 24,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  msgRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  msgRowUser: {
    justifyContent: 'flex-end',
  },
  msgRowBot: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '82%',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 5,
  },
  bubbleText: {
    fontSize: 14.5,
    lineHeight: 20.5,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  metaText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
  },
  streamingTag: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  queuedFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  queuedLabel: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  threadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  threadRowTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  threadRowMeta: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    marginTop: 2,
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
  },
  newThreadRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  newThreadInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  newThreadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  newThreadBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
