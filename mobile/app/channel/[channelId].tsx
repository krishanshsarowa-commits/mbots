import React, { useEffect, useMemo, useRef } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, ArrowRightLeft, Clock, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileAttachmentInput } from '../../../shared/mobile-protocol';
import { AvatarGroup } from '../../src/components/AvatarGroup';
import { ChatComposer } from '../../src/components/ChatComposer';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function GroupChannelScreen() {
  const { channelId: rawChannelId } = useLocalSearchParams<{ channelId: string }>();
  const channelId = Array.isArray(rawChannelId) ? rawChannelId[0] ?? '' : rawChannelId ?? '';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const channels = useMobileStore((s) => s.channels);
  const minions = useMobileStore((s) => s.minions);
  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const channelMessagesById = useMobileStore((s) => s.channelMessagesById);
  const streamingChannelById = useMobileStore((s) => s.streamingChannelById);
  const outbox = useMobileStore((s) => s.outbox);

  const loadChannelMessages = useMobileStore((s) => s.loadChannelMessages);
  const sendChannelMessage = useMobileStore((s) => s.sendChannelMessage);
  const stopChannel = useMobileStore((s) => s.stopChannel);
  const dismissOutboxItem = useMobileStore((s) => s.dismissOutboxItem);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const channel = useMemo(
    () => channels.find((c) => c.id === channelId) ?? null,
    [channels, channelId],
  );
  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const members = useMemo(() => {
    if (channel?.members && channel.members.length > 0) return channel.members;
    if (!channel) return [];
    return channel.memberIds
      .map((id) => minions.find((m) => m.id === id))
      .filter((m): m is NonNullable<typeof m> => Boolean(m))
      .map((m) => ({
        id: m.id,
        name: m.name,
        roleId: m.roleId,
        characterId: m.characterId,
        paletteId: m.paletteId,
      }));
  }, [channel, minions]);

  const messages = channelMessagesById[channelId] ?? [];
  const streaming = streamingChannelById[channelId] ?? null;
  const queuedItems = useMemo(
    () => outbox.filter((o) => o.targetKind === 'channel' && o.targetId === channelId),
    [outbox, channelId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';

  useEffect(() => {
    if (!channelId) return;
    void loadChannelMessages(channelId);
  }, [channelId, connectionState, loadChannelMessages]);

  useEffect(() => {
    const t = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 60);
    return () => clearTimeout(t);
  }, [messages.length, streaming?.content, queuedItems.length]);

  const handleSend = async (content: string, attachments: MobileAttachmentInput[]) => {
    await sendChannelMessage(channelId, content, attachments);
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

        <AvatarGroup members={members} size={30} mono={monoAvatars} palette={palette} />

        <View style={styles.headerBody}>
          <Text style={[styles.headerName, { color: palette.fgPrimary }]} numberOfLines={1}>
            # {channel?.name ?? 'Group Channel'}
          </Text>
          <Text style={[styles.headerMeta, { color: palette.fgSecondary }]} numberOfLines={1}>
            {members.map((m) => m.name).join(', ') || 'Team room'}
          </Text>
        </View>
      </View>

      {/* Channel Messages */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.messagesContainer}
        keyboardShouldPersistTaps="handled"
      >
        {messages.length === 0 && !streaming && queuedItems.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <AvatarGroup members={members} size={38} mono={monoAvatars} palette={palette} />
            <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
              {channel?.name ?? 'Group Channel'}
            </Text>
            <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
              Tag a teammate with @name below to direct a task or trigger multi-bot handoffs.
            </Text>
          </View>
        ) : null}

        {messages.map((msg) => {
          const isUser = msg.senderType === 'user';
          return (
            <View
              key={msg.id}
              style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowBot]}
            >
              {!isUser ? (
                <MinionAvatar
                  characterId={msg.senderCharacterId ?? 'bramble'}
                  paletteId={msg.senderPaletteId ?? 'sky'}
                  expression="idle"
                  size={30}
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
                        borderColor: palette.borderSubtle,
                      },
                ]}
              >
                {!isUser ? (
                  <View style={styles.senderHeader}>
                    <Text style={[styles.senderName, { color: palette.fgPrimary }]}>
                      {msg.senderName}
                    </Text>
                    {msg.senderRoleName ? (
                      <Text style={[styles.senderRole, { color: palette.fgMuted }]}>
                        {msg.senderRoleName}
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                {msg.handoffFromName ? (
                  <View
                    style={[
                      styles.handoffBadge,
                      {
                        backgroundColor: palette.dangerSubtle,
                        borderColor: palette.dangerBorder,
                      },
                    ]}
                  >
                    <ArrowRightLeft size={11} color={palette.dangerInk} />
                    <Text style={[styles.handoffText, { color: palette.dangerInk }]}>
                      HANDOFF FROM {msg.handoffFromName.toUpperCase()}
                    </Text>
                  </View>
                ) : null}

                <Text
                  style={[
                    styles.bubbleText,
                    { color: isUser ? palette.accentFg : palette.fgPrimary },
                  ]}
                >
                  {msg.content || msg.errorText || '(empty reply)'}
                </Text>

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
                </Text>
              </View>
            </View>
          );
        })}

        {/* Live Streaming Bot Bubble */}
        {streaming ? (
          <View style={[styles.msgRow, styles.msgRowBot]}>
            {(() => {
              const bot = members.find((m) => m.id === streaming.minionId);
              return (
                <MinionAvatar
                  characterId={bot?.characterId ?? 'bramble'}
                  paletteId={bot?.paletteId ?? 'sky'}
                  expression="working"
                  size={30}
                  mono={monoAvatars}
                  wellColor={palette.botWell}
                />
              );
            })()}
            <View
              style={[
                styles.bubble,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <Text style={[styles.senderName, { color: palette.fgPrimary }]}>
                {streaming.minionName}
              </Text>
              {streaming.handoffFromName ? (
                <View
                  style={[
                    styles.handoffBadge,
                    {
                      backgroundColor: palette.dangerSubtle,
                      borderColor: palette.dangerBorder,
                    },
                  ]}
                >
                  <ArrowRightLeft size={11} color={palette.dangerInk} />
                  <Text style={[styles.handoffText, { color: palette.dangerInk }]}>
                    HANDOFF FROM {streaming.handoffFromName.toUpperCase()}
                  </Text>
                </View>
              ) : null}
              <Text style={[styles.bubbleText, { color: palette.fgPrimary }]}>
                {streaming.content || `${streaming.minionName} is replying…`}
              </Text>
              <Text style={[styles.streamingTag, { color: palette.danger }]}>STREAMING LIVE</Text>
            </View>
          </View>
        ) : null}

        {/* Queued Outbox Items */}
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
                <Clock
                  size={11}
                  color={item.status === 'failed' ? palette.dangerInk : palette.fgMuted}
                />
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

      {/* Shared Composer with @mention quick-pick bar */}
      <ChatComposer
        placeholder={`Message #${channel?.name ?? 'channel'} (use @name)…`}
        palette={palette}
        bottomInset={insets.bottom}
        offline={!isOnline}
        readOnly={isReadOnly}
        streaming={streaming !== null}
        allowAttachments
        mentionMembers={members}
        onSend={handleSend}
        onStop={() => void stopChannel(channelId)}
      />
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
  headerMeta: {
    fontSize: 12,
    marginTop: 1,
  },
  messagesContainer: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
    flexGrow: 1,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    gap: 10,
    marginTop: 20,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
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
    maxWidth: '83%',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 5,
  },
  senderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  senderName: {
    fontSize: 13,
    fontWeight: '700',
  },
  senderRole: {
    fontFamily: MONO_FONT,
    fontSize: 10,
  },
  handoffBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  handoffText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  bubbleText: {
    fontSize: 14.5,
    lineHeight: 20.5,
  },
  metaText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    textAlign: 'right',
  },
  streamingTag: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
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
});
