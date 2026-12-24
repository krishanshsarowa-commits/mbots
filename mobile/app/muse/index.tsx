import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  MessageSquarePlus,
  ShieldAlert,
  Sparkles,
  Square,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatComposer } from '../../src/components/ChatComposer';
import { RichText } from '../../src/components/RichText';
import type { MobileMuseTask } from '../../src/net/gatewayClient';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

const STARTER_CHIPS = [
  'Give me a business pulse',
  'Hire a Marketing bot for weekly customer updates',
  'Schedule a daily 8am revenue briefing',
];

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function MuseChatScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const museThreads = useMobileStore((s) => s.museThreads);
  const museMessagesByThread = useMobileStore((s) => s.museMessagesByThread);
  const museTasks = useMobileStore((s) => s.museTasks);
  const museSending = useMobileStore((s) => s.museSending);
  const outbox = useMobileStore((s) => s.outbox);

  const loadMuseData = useMobileStore((s) => s.loadMuseData);
  const loadMuseMessages = useMobileStore((s) => s.loadMuseMessages);
  const sendMuseMessage = useMobileStore((s) => s.sendMuseMessage);
  const stopMuseTask = useMobileStore((s) => s.stopMuseTask);
  const resolveMuseProposal = useMobileStore((s) => s.resolveMuseProposal);
  const dismissOutboxItem = useMobileStore((s) => s.dismissOutboxItem);

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [creatingNewThread, setCreatingNewThread] = useState(false);
  const [threadModalOpen, setThreadModalOpen] = useState(false);
  const [resolvingTaskId, setResolvingTaskId] = useState<string | null>(null);
  const [proposalFeedback, setProposalFeedback] = useState<string | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';

  const activeThread = useMemo(() => {
    if (creatingNewThread) return null;
    if (selectedThreadId) {
      const hit = museThreads.find((t) => t.id === selectedThreadId);
      if (hit) return hit;
    }
    return museThreads[0] ?? null;
  }, [museThreads, selectedThreadId, creatingNewThread]);

  const activeThreadId = activeThread?.id ?? null;
  const messages = activeThreadId ? museMessagesByThread[activeThreadId] ?? [] : [];
  const tasksById = useMemo(() => {
    const map = new Map<string, MobileMuseTask>();
    for (const t of museTasks) map.set(t.id, t);
    return map;
  }, [museTasks]);

  const queuedItems = useMemo(
    () =>
      outbox.filter(
        (o) =>
          o.targetKind === 'muse' &&
          (o.targetId === (activeThreadId ?? '') || (!activeThreadId && o.targetId === '')),
      ),
    [outbox, activeThreadId],
  );

  useEffect(() => {
    void loadMuseData(activeThreadId);
  }, [connectionState, loadMuseData, activeThreadId]);

  useEffect(() => {
    if (activeThreadId) {
      void loadMuseMessages(activeThreadId);
    }
  }, [activeThreadId, loadMuseMessages]);

  useEffect(() => {
    const t = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 60);
    return () => clearTimeout(t);
  }, [messages.length, queuedItems.length, museSending, proposalFeedback]);

  const handleSend = async (content: string) => {
    setProposalFeedback(null);
    const res = await sendMuseMessage(activeThreadId, content);
    if (res.threadId) {
      setCreatingNewThread(false);
      setSelectedThreadId(res.threadId);
    }
  };

  const handleResolveProposal = async (taskId: string, decision: 'approve' | 'decline') => {
    setResolvingTaskId(taskId);
    setProposalFeedback(null);
    try {
      const res = await resolveMuseProposal(taskId, decision);
      setProposalFeedback(res.note || (decision === 'approve' ? 'Proposal approved.' : 'Proposal declined.'));
    } catch (err) {
      setProposalFeedback(err instanceof Error ? err.message : 'Could not resolve proposal.');
    } finally {
      setResolvingTaskId(null);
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

        <View style={[styles.museIcon, { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder }]}>
          <View style={[styles.redDot, { backgroundColor: palette.danger }]} />
        </View>

        <View style={styles.headerBody}>
          <Text style={[styles.headerName, { color: palette.fgPrimary }]}>M MUSE</Text>
          <Pressable
            onPress={() => setThreadModalOpen(true)}
            style={styles.threadPill}
            accessibilityLabel="Switch M Muse conversation"
          >
            <Text style={[styles.threadTitle, { color: palette.fgSecondary }]} numberOfLines={1}>
              {activeThread?.title ?? 'New Conversation'}
            </Text>
            <ChevronDown size={13} color={palette.fgMuted} />
          </Pressable>
        </View>

        <Pressable
          onPress={() => {
            setCreatingNewThread(true);
            setSelectedThreadId(null);
            setProposalFeedback(null);
          }}
          accessibilityLabel="New M Muse conversation"
          style={[
            styles.backBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <MessageSquarePlus size={16} color={palette.fgPrimary} />
        </Pressable>
      </View>

      {/* Feedback Banner */}
      {proposalFeedback ? (
        <View
          style={[
            styles.feedbackBar,
            { backgroundColor: palette.surface2, borderBottomColor: palette.borderSubtle },
          ]}
        >
          <Sparkles size={14} color={palette.danger} />
          <Text style={[styles.feedbackText, { color: palette.fgPrimary }]}>{proposalFeedback}</Text>
          <Pressable onPress={() => setProposalFeedback(null)} hitSlop={8}>
            <X size={14} color={palette.fgMuted} />
          </Pressable>
        </View>
      ) : null}

      {/* Conversation */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.messagesContainer}
        keyboardShouldPersistTaps="handled"
      >
        {messages.length === 0 && queuedItems.length === 0 ? (
          <View
            style={[
              styles.heroCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={styles.heroEyebrowRow}>
              <View style={[styles.redDot, { backgroundColor: palette.danger }]} />
              <Text style={[styles.heroEyebrow, { color: palette.fgPrimary }]}>
                M MUSE ORCHESTRATOR
              </Text>
            </View>
            <Text style={[styles.heroTitle, { color: palette.fgPrimary }]}>
              Ask one assistant to coordinate your entire M Bots team
            </Text>
            <Text style={[styles.heroBody, { color: palette.fgSecondary }]}>
              Check your business pulse, propose hiring a specialist bot, or schedule recurring
              briefings. Proposals always wait for your explicit approval before taking effect.
            </Text>

            <View style={styles.starterStack}>
              {STARTER_CHIPS.map((prompt) => (
                <Pressable
                  key={prompt}
                  disabled={isReadOnly || museSending}
                  onPress={() => void handleSend(prompt)}
                  style={({ pressed }) => [
                    styles.starterChip,
                    {
                      backgroundColor: palette.surface2,
                      borderColor: palette.borderStrong,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.starterText, { color: palette.fgPrimary }]}>{prompt}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const linkedTask = msg.taskId ? tasksById.get(msg.taskId) ?? null : null;
          return (
            <View key={msg.id} style={{ gap: 8 }}>
              <View style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowBot]}>
                <View
                  style={[
                    styles.bubble,
                    isUser
                      ? { backgroundColor: palette.accent, borderColor: palette.accent }
                      : { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                  ]}
                >
                  {!isUser ? (
                    <View style={styles.museSenderRow}>
                      <View style={[styles.tinyDot, { backgroundColor: palette.danger }]} />
                      <Text style={[styles.museSenderLabel, { color: palette.fgSecondary }]}>
                        M MUSE · {msg.mode.toUpperCase()}
                      </Text>
                    </View>
                  ) : null}

                  <RichText
                    text={msg.content}
                    style={[
                      styles.bubbleText,
                      { color: isUser ? palette.accentFg : palette.fgPrimary },
                    ]}
                  />

                  {msg.citations && msg.citations.length > 0 ? (
                    <View style={styles.citationsRow}>
                      {msg.citations.slice(0, 4).map((c, idx) => (
                        <View
                          key={`${c.label}-${idx}`}
                          style={[
                            styles.citationChip,
                            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                          ]}
                        >
                          <Text style={[styles.citationText, { color: palette.fgSecondary }]}>
                            {c.label}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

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

              {/* Inline Live Task & Proposal Card */}
              {linkedTask ? (
                <MuseTaskProposalCard
                  task={linkedTask}
                  palette={palette}
                  online={isOnline}
                  readOnly={isReadOnly}
                  busy={resolvingTaskId === linkedTask.id}
                  onStop={() => void stopMuseTask(linkedTask.id)}
                  onApprove={() => void handleResolveProposal(linkedTask.id, 'approve')}
                  onDecline={() => void handleResolveProposal(linkedTask.id, 'decline')}
                />
              ) : null}
            </View>
          );
        })}

        {museSending ? (
          <View style={[styles.msgRow, styles.msgRowBot]}>
            <View
              style={[
                styles.bubble,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <Text style={[styles.bubbleText, { color: palette.fgSecondary }]}>
                M Muse is checking your workspace…
              </Text>
            </View>
          </View>
        ) : null}

        {/* Queued Offline M Muse Outbox Bubbles */}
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

      {/* Shared Composer with Voice Dictation (#7) */}
      <ChatComposer
        placeholder="Ask M Muse anything about your business…"
        palette={palette}
        bottomInset={insets.bottom}
        offline={!isOnline}
        readOnly={isReadOnly}
        streaming={museSending}
        allowAttachments={false}
        onSend={async (text) => handleSend(text)}
      />

      {/* M Muse Thread Switcher Modal */}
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
                M MUSE CONVERSATIONS
              </Text>
              <Pressable onPress={() => setThreadModalOpen(false)} hitSlop={10}>
                <X size={20} color={palette.fgPrimary} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 8 }}>
              {museThreads.map((t) => {
                const selected = !creatingNewThread && t.id === activeThreadId;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => {
                      setCreatingNewThread(false);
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
                      <Text
                        style={[styles.threadRowMeta, { color: palette.fgMuted }]}
                        numberOfLines={1}
                      >
                        {t.lastMessagePreview || 'Conversation'}
                      </Text>
                    </View>
                    {selected ? (
                      <View style={[styles.redDot, { backgroundColor: palette.danger }]} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              onPress={() => {
                setCreatingNewThread(true);
                setSelectedThreadId(null);
                setThreadModalOpen(false);
              }}
              style={[styles.newConvBtn, { backgroundColor: palette.danger }]}
            >
              <MessageSquarePlus size={15} color="#FFFFFF" />
              <Text style={styles.newConvBtnText}>Start New M Muse Conversation</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

function MuseTaskProposalCard({
  task,
  palette,
  online,
  readOnly,
  busy,
  onStop,
  onApprove,
  onDecline,
}: {
  task: MobileMuseTask;
  palette: ReturnType<typeof useNothingTheme>['palette'];
  online: boolean;
  readOnly: boolean;
  busy: boolean;
  onStop: () => void;
  onApprove: () => void;
  onDecline: () => void;
}) {
  const isProposalPending = task.proposalStatus === 'pending';
  const isRunning = task.status === 'running' || task.status === 'in_progress';
  const approveLabel =
    task.proposalKind === 'hire_bot'
      ? 'Approve & Hire'
      : task.proposalKind === 'create_schedule'
        ? 'Approve & Schedule'
        : 'Approve';

  const badgeText = isProposalPending
    ? 'AWAITING APPROVAL'
    : task.proposalStatus === 'approved'
      ? 'APPROVED'
      : task.proposalStatus === 'declined'
        ? 'DECLINED'
        : task.status.toUpperCase();

  return (
    <View
      style={[
        styles.taskCard,
        {
          backgroundColor: palette.surface,
          borderColor: isProposalPending ? palette.dangerBorder : palette.borderStrong,
        },
      ]}
    >
      <View style={styles.taskHeader}>
        <Text style={[styles.taskTitle, { color: palette.fgPrimary }]} numberOfLines={2}>
          {task.title}
        </Text>
        <View
          style={[
            styles.taskBadge,
            {
              backgroundColor: isProposalPending ? palette.dangerSubtle : palette.surface2,
              borderColor: isProposalPending ? palette.dangerBorder : palette.borderSubtle,
            },
          ]}
        >
          <Text
            style={[
              styles.taskBadgeText,
              { color: isProposalPending ? palette.dangerInk : palette.fgSecondary },
            ]}
          >
            {badgeText}
          </Text>
        </View>
      </View>

      {task.summaryText ? (
        <Text style={[styles.taskSummary, { color: palette.fgSecondary }]}>{task.summaryText}</Text>
      ) : null}

      {task.steps && task.steps.length > 0 ? (
        <View style={styles.stepsList}>
          {task.steps.slice(0, 4).map((step) => (
            <View key={step.id} style={styles.stepRow}>
              <View
                style={[
                  styles.stepDot,
                  {
                    backgroundColor:
                      step.status === 'completed'
                        ? palette.statusOnline
                        : step.status === 'running'
                          ? palette.danger
                          : palette.fgMuted,
                  },
                ]}
              />
              <Text style={[styles.stepText, { color: palette.fgPrimary }]} numberOfLines={1}>
                {step.minionName ? `${step.minionName}: ` : ''}
                {step.title}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {isRunning && online && !readOnly ? (
        <Pressable
          onPress={onStop}
          style={[
            styles.stopTaskBtn,
            { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
          ]}
        >
          <Square size={12} color={palette.dangerInk} fill={palette.dangerInk} />
          <Text style={[styles.stopTaskText, { color: palette.dangerInk }]}>Stop Task</Text>
        </Pressable>
      ) : null}

      {isProposalPending ? (
        <View style={{ gap: 8 }}>
          {!online || readOnly ? (
            <View
              style={[
                styles.guardStrip,
                { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
              ]}
            >
              <ShieldAlert size={13} color={palette.fgMuted} />
              <Text style={[styles.guardText, { color: palette.fgMuted }]}>
                {readOnly
                  ? 'Read-only phone cannot approve proposals.'
                  : 'Reconnect to desktop to confirm proposals (never queued offline).'}
              </Text>
            </View>
          ) : null}

          <View style={styles.proposalActions}>
            <Pressable
              disabled={!online || readOnly || busy}
              onPress={onApprove}
              style={[
                styles.approveBtn,
                {
                  backgroundColor: palette.danger,
                  opacity: !online || readOnly || busy ? 0.45 : 1,
                },
              ]}
            >
              <Check size={14} color="#FFFFFF" />
              <Text style={styles.approveBtnText}>{busy ? 'Working…' : approveLabel}</Text>
            </Pressable>
            <Pressable
              disabled={!online || readOnly || busy}
              onPress={onDecline}
              style={[
                styles.declineBtn,
                {
                  backgroundColor: palette.surface2,
                  borderColor: palette.borderStrong,
                  opacity: !online || readOnly || busy ? 0.45 : 1,
                },
              ]}
            >
              <Text style={[styles.declineBtnText, { color: palette.fgPrimary }]}>Decline</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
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
  museIcon: {
    width: 36,
    height: 36,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  redDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
  },
  tinyDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  headerBody: {
    flex: 1,
    minWidth: 0,
  },
  headerName: {
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: 1.2,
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
  feedbackBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  feedbackText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  messagesContainer: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
    flexGrow: 1,
  },
  heroCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 18,
    gap: 10,
  },
  heroEyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  heroEyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  heroTitle: {
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 23,
  },
  heroBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  starterStack: {
    gap: 8,
    marginTop: 4,
  },
  starterChip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  starterText: {
    fontSize: 13,
    fontWeight: '600',
  },
  msgRow: {
    flexDirection: 'row',
  },
  msgRowUser: {
    justifyContent: 'flex-end',
  },
  msgRowBot: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '88%',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 6,
  },
  museSenderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  museSenderLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  bubbleText: {
    fontSize: 14.5,
    lineHeight: 20.5,
  },
  citationsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  citationChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  citationText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
  },
  metaText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    textAlign: 'right',
  },
  taskCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  taskHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  taskTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '700',
  },
  taskBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  taskBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  taskSummary: {
    fontSize: 13,
    lineHeight: 18,
  },
  stepsList: {
    gap: 6,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  stepText: {
    flex: 1,
    fontSize: 12.5,
  },
  stopTaskBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  stopTaskText: {
    fontSize: 12,
    fontWeight: '700',
  },
  guardStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  guardText: {
    flex: 1,
    fontSize: 11.5,
  },
  proposalActions: {
    flexDirection: 'row',
    gap: 8,
  },
  approveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  approveBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  declineBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 11,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineBtnText: {
    fontSize: 13,
    fontWeight: '600',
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
    fontSize: 12,
    marginTop: 2,
  },
  newConvBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 999,
    paddingVertical: 12,
  },
  newConvBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
});
