import React, { useEffect, useMemo, useState } from 'react';
import {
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
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MuseApprovalTargetKind } from '../../../shared/mobile-protocol';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import { RichText } from '../../src/components/RichText';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

type InboxSegment = 'approvals' | 'briefing' | 'heartbeats';

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function InboxScreen() {
  const params = useLocalSearchParams<{ segment?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const syncing = useMobileStore((s) => s.syncing);
  const approvalsInbox = useMobileStore((s) => s.approvalsInbox);
  const briefing = useMobileStore((s) => s.briefing);
  const heartbeats = useMobileStore((s) => s.heartbeats);
  const crmOverview = useMobileStore((s) => s.crmOverview);

  const loadInboxData = useMobileStore((s) => s.loadInboxData);
  const refreshActiveComputer = useMobileStore((s) => s.refreshActiveComputer);
  const decideApproval = useMobileStore((s) => s.decideApproval);
  const acknowledgeBriefing = useMobileStore((s) => s.acknowledgeBriefing);
  const acknowledgeHeartbeat = useMobileStore((s) => s.acknowledgeHeartbeat);

  const [segment, setSegment] = useState<InboxSegment>('approvals');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (params.segment === 'briefing' || params.segment === 'heartbeats' || params.segment === 'approvals') {
      setSegment(params.segment);
    }
  }, [params.segment]);

  useEffect(() => {
    void loadInboxData();
  }, [activeHostDeviceId, connectionState, loadInboxData]);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canDecide = isOnline && !isReadOnly;

  const approvalsCount =
    approvalsInbox.actionApprovals.length +
    approvalsInbox.pendingProposals.length +
    approvalsInbox.highRiskMessengerLocks.length;
  const unreadBriefingCount = (briefing?.runs ?? []).filter(
    (r) => r.acknowledgedAt == null && r.status !== 'running' && r.status !== 'needs_approval',
  ).length;
  const unreadHeartbeatsCount = heartbeats.unreadRuns.filter((r) => r.unread).length;

  const handleDecision = async (
    targetKind: MuseApprovalTargetKind,
    targetId: string,
    decision: 'approve' | 'decline',
    successLabel: string,
  ) => {
    setBusyId(targetId);
    setFeedback(null);
    try {
      await decideApproval({
        targetKind,
        targetId,
        decision,
        note: notesById[targetId]?.trim() || undefined,
      });
      setFeedback(successLabel);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not submit decision.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAckBriefing = async () => {
    setBusyId('briefing-all');
    setFeedback(null);
    try {
      await acknowledgeBriefing();
      setFeedback('Marked briefing runs as read.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not acknowledge briefing.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAckHeartbeat = async (runId: string) => {
    setBusyId(runId);
    setFeedback(null);
    try {
      await acknowledgeHeartbeat(runId);
      setFeedback('Heartbeat alert acknowledged.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not acknowledge heartbeat.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.canvas }}>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + 14, paddingBottom: insets.bottom + 28 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={syncing}
            onRefresh={() => void refreshActiveComputer()}
            tintColor={palette.fgPrimary}
          />
        }
      >
        {/* Header */}
        <View style={styles.headerRow}>
          <View>
            <Text style={[styles.eyebrow, { color: palette.fgMuted }]}>CONTROL INBOX</Text>
            <Text style={[styles.title, { color: palette.fgPrimary }]}>Needs You & Briefing</Text>
          </View>
          <View
            style={[
              styles.livePill,
              {
                backgroundColor: isOnline ? palette.surface : palette.dangerSubtle,
                borderColor: isOnline ? palette.borderSubtle : palette.dangerBorder,
              },
            ]}
          >
            <View
              style={[
                styles.liveDot,
                { backgroundColor: isOnline ? palette.statusOnline : palette.statusOffline },
              ]}
            />
            <Text
              style={[
                styles.livePillText,
                { color: isOnline ? palette.fgSecondary : palette.dangerInk },
              ]}
            >
              {isOnline ? 'LIVE' : 'OFFLINE'}
            </Text>
          </View>
        </View>

        {/* Segment Switcher */}
        <View
          style={[
            styles.segmentBar,
            { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
          ]}
        >
          {(
            [
              { id: 'approvals', label: 'Needs You', count: approvalsCount },
              { id: 'briefing', label: 'Briefing', count: unreadBriefingCount },
              { id: 'heartbeats', label: 'Heartbeats', count: unreadHeartbeatsCount },
            ] as const
          ).map((tab) => {
            const active = segment === tab.id;
            return (
              <Pressable
                key={tab.id}
                onPress={() => setSegment(tab.id)}
                style={[
                  styles.segmentBtn,
                  active && { backgroundColor: palette.accent },
                ]}
              >
                <Text
                  style={[
                    styles.segmentLabel,
                    { color: active ? palette.accentFg : palette.fgSecondary },
                  ]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
                {tab.count > 0 ? (
                  <View
                    style={[
                      styles.segmentBadge,
                      { backgroundColor: active ? palette.danger : palette.dangerSubtle },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentBadgeText,
                        { color: active ? '#FFFFFF' : palette.dangerInk },
                      ]}
                    >
                      {tab.count}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {/* Feedback Toast */}
        {feedback ? (
          <View
            style={[
              styles.feedbackBanner,
              { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
            ]}
          >
            <Sparkles size={14} color={palette.danger} />
            <Text style={[styles.feedbackText, { color: palette.fgPrimary }]}>{feedback}</Text>
            <Pressable onPress={() => setFeedback(null)} hitSlop={8}>
              <X size={14} color={palette.fgMuted} />
            </Pressable>
          </View>
        ) : null}

        {/* Offline / Read-Only Live Decision Guard (D-M4) */}
        {!canDecide && segment === 'approvals' ? (
          <View
            style={[
              styles.guardBanner,
              { backgroundColor: palette.surface, borderColor: palette.dangerBorder },
            ]}
          >
            <ShieldAlert size={15} color={palette.dangerInk} />
            <Text style={[styles.guardText, { color: palette.fgSecondary }]}>
              {isReadOnly
                ? 'This phone is paired in Read-only mode. Re-pair with Full control to approve or decline actions.'
                : 'Showing cached approvals offline. Reconnect to desktop to decide — approvals are never queued offline.'}
            </Text>
          </View>
        ) : null}

        {/* ================= SEGMENT 1: NEEDS YOU (UNIFIED APPROVALS) ================= */}
        {segment === 'approvals' ? (
          <>
            {(crmOverview?.summary.pendingFollowupsCount ?? 0) > 0 ? (
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/crm', params: { tab: 'followups' } })
                }
                accessibilityLabel="Review pending CRM follow-ups"
                style={({ pressed }) => [
                  styles.guardBanner,
                  {
                    backgroundColor: palette.dangerSubtle,
                    borderColor: palette.dangerBorder,
                    opacity: pressed ? 0.84 : 1,
                  },
                ]}
              >
                <Mail size={16} color={palette.dangerInk} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.feedbackText, { color: palette.dangerInk }]}>
                    {crmOverview?.summary.pendingFollowupsCount} CRM customer{' '}
                    {crmOverview?.summary.pendingFollowupsCount === 1
                      ? 'follow-up awaits'
                      : 'follow-ups await'}{' '}
                    sign-off
                  </Text>
                  <Text style={[styles.guardText, { color: palette.fgPrimary }]}>
                    Inspect recipient, consent, and draft version in Mobile CRM.
                  </Text>
                </View>
                <ChevronRight size={16} color={palette.dangerInk} />
              </Pressable>
            ) : null}
            {approvalsCount === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <ShieldCheck size={28} color={palette.fgSecondary} />
              <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>All clear</Text>
              <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
                No pending Connected App actions, M Muse proposals, or Telegram/WhatsApp high-risk
                locks are waiting for your review.
              </Text>
            </View>
          ) : (
            <View style={styles.listStack}>
              {/* 1. Telegram / WhatsApp High-Risk Locks */}
              {approvalsInbox.highRiskMessengerLocks.map((lock) => {
                const busy = busyId === lock.id;
                return (
                  <View
                    key={lock.id}
                    style={[
                      styles.card,
                      {
                        backgroundColor: palette.surface,
                        borderColor: palette.dangerBorder,
                      },
                    ]}
                  >
                    <View style={styles.cardHeader}>
                      <View
                        style={[
                          styles.riskPill,
                          {
                            backgroundColor: palette.dangerSubtle,
                            borderColor: palette.dangerBorder,
                          },
                        ]}
                      >
                        <View style={[styles.tinyRedDot, { backgroundColor: palette.danger }]} />
                        <Text style={[styles.riskPillText, { color: palette.dangerInk }]}>
                          HIGH-RISK · BLOCKED IN {lock.platform.toUpperCase()}
                        </Text>
                      </View>
                      <Text style={[styles.timeText, { color: palette.fgMuted }]}>
                        {formatShortTime(lock.createdAt)}
                      </Text>
                    </View>

                    <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                      {lock.summary}
                    </Text>
                    <Text style={[styles.cardSub, { color: palette.fgSecondary }]}>
                      High-risk actions cannot be confirmed inside {lock.platform}. Verify details
                      here on M Bots Mobile over E2EE.
                    </Text>

                    <View style={styles.actionRow}>
                      <Pressable
                        disabled={!canDecide || busy}
                        onPress={() =>
                          void handleDecision(
                            'messenger_high_risk',
                            lock.id,
                            'approve',
                            `Confirmed high-risk action: ${lock.summary}`,
                          )
                        }
                        style={[
                          styles.approveBtn,
                          { backgroundColor: palette.danger, opacity: !canDecide || busy ? 0.42 : 1 },
                        ]}
                      >
                        <Check size={14} color="#FFFFFF" />
                        <Text style={styles.approveBtnText}>
                          {busy ? 'Working…' : 'Confirm & Execute'}
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={!canDecide || busy}
                        onPress={() =>
                          void handleDecision(
                            'messenger_high_risk',
                            lock.id,
                            'decline',
                            `Declined high-risk action: ${lock.summary}`,
                          )
                        }
                        style={[
                          styles.declineBtn,
                          {
                            backgroundColor: palette.surface2,
                            borderColor: palette.borderStrong,
                            opacity: !canDecide || busy ? 0.42 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.declineBtnText, { color: palette.fgPrimary }]}>
                          Decline
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}

              {/* 2. Connected App / Bot Action Approvals */}
              {approvalsInbox.actionApprovals.map((card) => {
                const busy = busyId === card.id;
                const isMoney = card.riskLevel === 'money';
                return (
                  <View
                    key={card.id}
                    style={[
                      styles.card,
                      {
                        backgroundColor: palette.surface,
                        borderColor: isMoney ? palette.dangerBorder : palette.borderStrong,
                      },
                    ]}
                  >
                    <View style={styles.botHeader}>
                      <MinionAvatar
                        characterId={card.minionCharacterId}
                        paletteId={card.minionPaletteId}
                        expression="waiting"
                        size={38}
                        mono={monoAvatars}
                        wellColor={palette.botWell}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.botName, { color: palette.fgPrimary }]} numberOfLines={1}>
                          {card.minionName} · {card.appName}
                        </Text>
                        <Text style={[styles.botMeta, { color: palette.fgMuted }]} numberOfLines={1}>
                          {card.minionRoleName} · {formatShortTime(card.createdAt)}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.riskPill,
                          {
                            backgroundColor: isMoney ? palette.dangerSubtle : palette.surface2,
                            borderColor: isMoney ? palette.dangerBorder : palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.riskPillText,
                            { color: isMoney ? palette.dangerInk : palette.fgSecondary },
                          ]}
                        >
                          {card.riskLevel.toUpperCase()}
                        </Text>
                      </View>
                    </View>

                    <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                      {card.actionTitle}
                    </Text>

                    {card.summaryFields && card.summaryFields.length > 0 ? (
                      <View
                        style={[
                          styles.fieldsBox,
                          { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                        ]}
                      >
                        {card.summaryFields.map((field, idx) => (
                          <View key={`${field.label}-${idx}`} style={styles.fieldLine}>
                            <Text style={[styles.fieldLabel, { color: palette.fgMuted }]}>
                              {field.label}
                            </Text>
                            <Text
                              style={[styles.fieldValue, { color: palette.fgPrimary }]}
                              numberOfLines={2}
                            >
                              {field.value}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}

                    {canDecide ? (
                      <TextInput
                        value={notesById[card.id] ?? ''}
                        onChangeText={(txt) =>
                          setNotesById((prev) => ({ ...prev, [card.id]: txt }))
                        }
                        placeholder="Optional note (e.g. reason if declining)…"
                        placeholderTextColor={palette.fgMuted}
                        style={[
                          styles.noteInput,
                          {
                            backgroundColor: palette.surface2,
                            borderColor: palette.borderSubtle,
                            color: palette.fgPrimary,
                          },
                        ]}
                      />
                    ) : null}

                    <View style={styles.actionRow}>
                      <Pressable
                        disabled={!canDecide || busy}
                        onPress={() =>
                          void handleDecision(
                            'action_approval',
                            card.id,
                            'approve',
                            `Approved ${card.appName}: ${card.actionTitle}`,
                          )
                        }
                        style={[
                          styles.approveBtn,
                          { backgroundColor: palette.danger, opacity: !canDecide || busy ? 0.42 : 1 },
                        ]}
                      >
                        <Check size={14} color="#FFFFFF" />
                        <Text style={styles.approveBtnText}>
                          {busy ? 'Working…' : 'Approve'}
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={!canDecide || busy}
                        onPress={() =>
                          void handleDecision(
                            'action_approval',
                            card.id,
                            'decline',
                            `Declined ${card.appName}: ${card.actionTitle}`,
                          )
                        }
                        style={[
                          styles.declineBtn,
                          {
                            backgroundColor: palette.surface2,
                            borderColor: palette.borderStrong,
                            opacity: !canDecide || busy ? 0.42 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.declineBtnText, { color: palette.fgPrimary }]}>
                          Decline
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}

              {/* 3. M Muse Pending Proposals */}
              {approvalsInbox.pendingProposals.map((prop) => {
                const busy = busyId === prop.id;
                const approveLabel =
                  prop.proposalKind === 'hire_bot'
                    ? 'Approve & Hire'
                    : prop.proposalKind === 'create_schedule'
                      ? 'Approve & Schedule'
                      : 'Approve';
                return (
                  <View
                    key={prop.id}
                    style={[
                      styles.card,
                      { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                    ]}
                  >
                    <View style={styles.cardHeader}>
                      <View
                        style={[
                          styles.riskPill,
                          { backgroundColor: palette.subtle, borderColor: palette.borderSubtle },
                        ]}
                      >
                        <View style={[styles.tinyRedDot, { backgroundColor: palette.danger }]} />
                        <Text style={[styles.riskPillText, { color: palette.fgPrimary }]}>
                          M MUSE PROPOSAL
                        </Text>
                      </View>
                      <Text style={[styles.timeText, { color: palette.fgMuted }]}>
                        {formatShortTime(prop.createdAt)}
                      </Text>
                    </View>
                    <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                      {prop.title}
                    </Text>
                    {prop.summaryText ? (
                      <RichText
                        text={prop.summaryText}
                        style={[styles.cardSub, { color: palette.fgSecondary }]}
                      />
                    ) : null}
                    <View style={styles.actionRow}>
                      <Pressable
                        disabled={!canDecide || busy}
                        onPress={() =>
                          void handleDecision(
                            'muse_proposal',
                            prop.id,
                            'approve',
                            `Approved M Muse proposal: ${prop.title}`,
                          )
                        }
                        style={[
                          styles.approveBtn,
                          { backgroundColor: palette.danger, opacity: !canDecide || busy ? 0.42 : 1 },
                        ]}
                      >
                        <Check size={14} color="#FFFFFF" />
                        <Text style={styles.approveBtnText}>
                          {busy ? 'Working…' : approveLabel}
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={!canDecide || busy}
                        onPress={() =>
                          void handleDecision(
                            'muse_proposal',
                            prop.id,
                            'decline',
                            `Declined M Muse proposal: ${prop.title}`,
                          )
                        }
                        style={[
                          styles.declineBtn,
                          {
                            backgroundColor: palette.surface2,
                            borderColor: palette.borderStrong,
                            opacity: !canDecide || busy ? 0.42 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.declineBtnText, { color: palette.fgPrimary }]}>
                          Decline
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
            )}
          </>
        ) : null}

        {/* ================= SEGMENT 2: MORNING BRIEFING ================= */}
        {segment === 'briefing' ? (
          <View style={styles.listStack}>
            <View
              style={[
                styles.card,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <View style={styles.cardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <Sun size={16} color={palette.danger} />
                  <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                    {briefing?.greeting ?? 'Daily Briefing'}
                  </Text>
                </View>
                {unreadBriefingCount > 0 && canDecide ? (
                  <Pressable
                    onPress={() => void handleAckBriefing()}
                    disabled={busyId === 'briefing-all'}
                    style={[
                      styles.smallActionBtn,
                      { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
                    ]}
                  >
                    <CheckCheck size={13} color={palette.fgPrimary} />
                    <Text style={[styles.smallActionText, { color: palette.fgPrimary }]}>
                      Mark All Read
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.metricsRow}>
                <MetricTile
                  label="DONE"
                  value={String(briefing?.completedCount ?? 0)}
                  palette={palette}
                />
                <MetricTile
                  label="WAITING"
                  value={String(briefing?.needsApprovalCount ?? 0)}
                  attention={(briefing?.needsApprovalCount ?? 0) > 0}
                  palette={palette}
                />
                <MetricTile
                  label="BACKUP"
                  value={String(briefing?.backupUsedCount ?? 0)}
                  palette={palette}
                />
                <MetricTile
                  label="FAILED"
                  value={String(briefing?.failedCount ?? 0)}
                  attention={(briefing?.failedCount ?? 0) > 0}
                  palette={palette}
                />
              </View>

              {briefing?.latestDigest?.summaryMarkdown ? (
                <View
                  style={[
                    styles.fieldsBox,
                    { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                  ]}
                >
                  <Text style={[styles.digestLabel, { color: palette.fgMuted }]}>
                    LATEST EXECUTIVE DIGEST
                  </Text>
                  <RichText
                    text={briefing.latestDigest.summaryMarkdown}
                    style={[styles.cardSub, { color: palette.fgPrimary }]}
                  />
                </View>
              ) : null}
            </View>

            {(briefing?.runs ?? []).length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
                  No scheduled runs in the last 24h
                </Text>
                <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
                  Completed morning briefings and overnight bot runs appear here automatically.
                </Text>
              </View>
            ) : (
              (briefing?.runs ?? []).map((run) => {
                const unread = run.acknowledgedAt == null;
                return (
                  <View
                    key={run.id}
                    style={[
                      styles.card,
                      {
                        backgroundColor: palette.surface,
                        borderColor: unread ? palette.borderStrong : palette.borderSubtle,
                      },
                    ]}
                  >
                    <View style={styles.botHeader}>
                      <MinionAvatar
                        characterId={run.minionCharacterId}
                        paletteId={run.minionPaletteId}
                        size={34}
                        mono={monoAvatars}
                        wellColor={palette.botWell}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.botName, { color: palette.fgPrimary }]} numberOfLines={1}>
                          {run.automationName}
                        </Text>
                        <Text style={[styles.botMeta, { color: palette.fgMuted }]}>
                          {run.minionName} · {formatShortTime(run.startedAt)}
                          {unread ? ' · UNREAD' : ' · READ'}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.riskPill,
                          {
                            backgroundColor:
                              run.status === 'failed' ? palette.dangerSubtle : palette.surface2,
                            borderColor:
                              run.status === 'failed' ? palette.dangerBorder : palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.riskPillText,
                            {
                              color:
                                run.status === 'failed' ? palette.dangerInk : palette.fgSecondary,
                            },
                          ]}
                        >
                          {run.status.toUpperCase()}
                        </Text>
                      </View>
                    </View>
                    {run.summaryMarkdown ? (
                      <RichText
                        text={run.summaryMarkdown}
                        style={[styles.cardSub, { color: palette.fgSecondary }]}
                      />
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        ) : null}

        {/* ================= SEGMENT 3: M MUSE HEARTBEATS ================= */}
        {segment === 'heartbeats' ? (
          <View style={styles.listStack}>
            {heartbeats.unreadRuns.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Bell size={26} color={palette.fgSecondary} />
                <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
                  Heartbeats are calm
                </Text>
                <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
                  Proactive background monitors only alert you here when something genuinely needs
                  your attention.
                </Text>
              </View>
            ) : (
              heartbeats.unreadRuns.map((run) => {
                const busy = busyId === run.id;
                return (
                  <View
                    key={run.id}
                    style={[
                      styles.card,
                      {
                        backgroundColor: palette.surface,
                        borderColor:
                          run.status === 'attention' ? palette.dangerBorder : palette.borderSubtle,
                      },
                    ]}
                  >
                    <View style={styles.cardHeader}>
                      <View
                        style={[
                          styles.riskPill,
                          {
                            backgroundColor:
                              run.status === 'attention' ? palette.dangerSubtle : palette.surface2,
                            borderColor:
                              run.status === 'attention'
                                ? palette.dangerBorder
                                : palette.borderSubtle,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.tinyRedDot,
                            {
                              backgroundColor:
                                run.status === 'attention' ? palette.danger : palette.statusOnline,
                            },
                          ]}
                        />
                        <Text
                          style={[
                            styles.riskPillText,
                            {
                              color:
                                run.status === 'attention'
                                  ? palette.dangerInk
                                  : palette.fgSecondary,
                            },
                          ]}
                        >
                          {run.heartbeatName.toUpperCase()}
                        </Text>
                      </View>
                      <Text style={[styles.timeText, { color: palette.fgMuted }]}>
                        {formatShortTime(run.createdAt)}
                      </Text>
                    </View>

                    <Text style={[styles.cardTitle, { color: palette.fgPrimary }]}>
                      {run.headline}
                    </Text>
                    {run.detail ? (
                      <Text style={[styles.cardSub, { color: palette.fgSecondary }]}>
                        {run.detail}
                      </Text>
                    ) : null}

                    {run.unread ? (
                      <Pressable
                        disabled={!canDecide || busy}
                        onPress={() => void handleAckHeartbeat(run.id)}
                        style={[
                          styles.smallActionBtn,
                          {
                            alignSelf: 'flex-start',
                            backgroundColor: palette.surface2,
                            borderColor: palette.borderStrong,
                            opacity: !canDecide || busy ? 0.45 : 1,
                          },
                        ]}
                      >
                        <Check size={13} color={palette.fgPrimary} />
                        <Text style={[styles.smallActionText, { color: palette.fgPrimary }]}>
                          {busy ? 'Marking…' : 'Mark Read'}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })
            )}

            {heartbeats.heartbeats.length > 0 ? (
              <View
                style={[
                  styles.card,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.digestLabel, { color: palette.fgMuted }]}>
                  ACTIVE MONITORS · {heartbeats.heartbeats.length}
                </Text>
                {heartbeats.heartbeats.map((hb) => (
                  <View key={hb.id} style={styles.monitorRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.botName, { color: palette.fgPrimary }]}>{hb.name}</Text>
                      <Text style={[styles.botMeta, { color: palette.fgMuted }]} numberOfLines={1}>
                        Every {hb.intervalMinutes}m · {hb.lastSummary || hb.description}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.riskPillText,
                        { color: hb.enabled ? palette.statusOnline : palette.fgMuted },
                      ]}
                    >
                      {hb.enabled ? 'ON' : 'OFF'}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

function MetricTile({
  label,
  value,
  attention = false,
  palette,
}: {
  label: string;
  value: string;
  attention?: boolean;
  palette: ReturnType<typeof useNothingTheme>['palette'];
}) {
  return (
    <View
      style={[
        styles.metricTile,
        {
          backgroundColor: palette.surface2,
          borderColor: attention ? palette.dangerBorder : palette.borderSubtle,
        },
      ]}
    >
      <Text
        style={[
          styles.metricVal,
          { color: attention ? palette.dangerInk : palette.fgPrimary },
        ]}
      >
        {value}
      </Text>
      <Text style={[styles.metricLab, { color: palette.fgMuted }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  eyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  livePillText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  segmentBar: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 999,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 8,
  },
  segmentLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  segmentBadge: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  segmentBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  feedbackText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  guardBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  guardText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  listStack: {
    gap: 12,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  botHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  botName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  botMeta: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    marginTop: 1,
  },
  riskPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  riskPillText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  tinyRedDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  timeText: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    lineHeight: 21,
  },
  cardSub: {
    fontSize: 13,
    lineHeight: 19,
  },
  fieldsBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    gap: 7,
  },
  fieldLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  fieldLabel: {
    fontSize: 12,
  },
  fieldValue: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13,
  },
  actionRow: {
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
    fontSize: 13.5,
    fontWeight: '700',
  },
  declineBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 11,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  smallActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  smallActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 7,
  },
  metricTile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 3,
  },
  metricVal: {
    fontFamily: MONO_FONT,
    fontSize: 16,
    fontWeight: '700',
  },
  metricLab: {
    fontFamily: MONO_FONT,
    fontSize: 9,
    fontWeight: '700',
  },
  digestLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  monitorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 4,
  },
});
