import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Globe,
  MessageSquare,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type {
  MobileAppAccessMode,
  MobileMinionProfileResult,
} from '../../../shared/mobile-protocol';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import { PixelLookPicker } from '../../src/components/PixelLookPicker';
import type { MinionPaletteId } from '../../src/minions/palettes';
import type { MinionCharacterId } from '../../src/minions/sprites';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

type ProfileTab = 'overview' | 'apps' | 'instructions' | 'memory' | 'runlog';

const PERM_CHOICES: Array<{ id: 'ask' | 'auto_edits' | 'full'; label: string }> = [
  { id: 'ask', label: 'Ask first' },
  { id: 'auto_edits', label: 'Auto edits' },
  { id: 'full', label: 'Can act' },
];

const APP_MODE_CHOICES: Array<{ id: MobileAppAccessMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'read_only', label: 'Read only' },
  { id: 'ask_to_act', label: 'Can act' },
];

export default function BotProfileScreen() {
  const { minionId: rawId, tab: rawTab } = useLocalSearchParams<{
    minionId: string;
    tab?: string;
  }>();
  const minionId = Array.isArray(rawId) ? rawId[0] ?? '' : rawId ?? '';
  const initialTab = (Array.isArray(rawTab) ? rawTab[0] : rawTab) as ProfileTab | undefined;

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const minions = useMobileStore((s) => s.minions);
  const connectionState = useMobileStore((s) => s.connectionState);

  const loadMinionProfile = useMobileStore((s) => s.loadMinionProfile);
  const updateMinionProfile = useMobileStore((s) => s.updateMinionProfile);
  const saveMinionInstructions = useMobileStore((s) => s.saveMinionInstructions);
  const saveMinionMemory = useMobileStore((s) => s.saveMinionMemory);
  const setAppPermission = useMobileStore((s) => s.setAppPermission);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const cachedMinion = useMemo(
    () => minions.find((m) => m.id === minionId) ?? null,
    [minions, minionId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const [activeTab, setActiveTab] = useState<ProfileTab>(
    initialTab && ['overview', 'apps', 'instructions', 'memory', 'runlog'].includes(initialTab)
      ? initialTab
      : 'overview',
  );
  const [profile, setProfile] = useState<MobileMinionProfileResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [successText, setSuccessText] = useState<string | null>(null);

  // Editable Overview fields
  const [name, setName] = useState(cachedMinion?.name ?? '');
  const [roleId, setRoleId] = useState(cachedMinion?.roleId ?? 'ops');
  const [characterId, setCharacterId] = useState<MinionCharacterId>(
    (cachedMinion?.characterId as MinionCharacterId) ?? 'bramble',
  );
  const [paletteId, setPaletteId] = useState<MinionPaletteId>(
    (cachedMinion?.paletteId as MinionPaletteId) ?? 'sky',
  );
  const [permissionLevel, setPermissionLevel] = useState<'ask' | 'auto_edits' | 'full'>(
    (cachedMinion?.permissionLevel as 'ask' | 'auto_edits' | 'full') ?? 'ask',
  );
  const [pinned, setPinned] = useState(cachedMinion?.pinned ?? false);
  const [modelMode, setModelMode] = useState<'auto' | 'fixed'>('auto');
  const [providerAccountId, setProviderAccountId] = useState<string | null>(null);
  const [assignedComputerId, setAssignedComputerId] = useState<string>('local');

  // Markdown files
  const [instructions, setInstructions] = useState('');
  const [memory, setMemory] = useState('');

  const hydrateFromProfile = useCallback((p: MobileMinionProfileResult) => {
    setProfile(p);
    setName(p.minion.name);
    setRoleId(p.minion.roleId);
    setCharacterId(p.minion.characterId as MinionCharacterId);
    setPaletteId(p.minion.paletteId as MinionPaletteId);
    setPermissionLevel(
      p.minion.permissionLevel === 'full' || p.minion.permissionLevel === 'auto_edits'
        ? p.minion.permissionLevel
        : 'ask',
    );
    setPinned(p.minion.pinned);
    setModelMode(p.minion.modelSelectionMode === 'fixed' ? 'fixed' : 'auto');
    setProviderAccountId(p.minion.providerAccountId ?? null);
    setAssignedComputerId(
      p.minion.computerAssignmentMode === 'auto'
        ? 'auto'
        : p.minion.assignedComputerId ?? 'local',
    );
    setInstructions(p.instructions);
    setMemory(p.memory);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!minionId) return;
    if (!isOnline) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorText(null);
    try {
      const p = await loadMinionProfile(minionId);
      hydrateFromProfile(p);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to load bot profile.');
    } finally {
      setLoading(false);
    }
  }, [minionId, isOnline, loadMinionProfile, hydrateFromProfile]);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  const flashSuccess = (msg: string) => {
    setSuccessText(msg);
    setTimeout(() => setSuccessText(null), 2600);
  };

  const handleSaveOverview = async () => {
    if (!canMutate || saving) return;
    if (!name.trim()) {
      setErrorText('Bot name cannot be empty.');
      return;
    }
    setSaving(true);
    setErrorText(null);
    try {
      await updateMinionProfile({
        minionId,
        name: name.trim(),
        roleId,
        characterId,
        paletteId,
        permissionLevel,
        pinned,
        modelSelectionMode: modelMode,
        providerAccountId: modelMode === 'fixed' ? providerAccountId : null,
        assignedComputerId,
      });
      await refreshProfile();
      flashSuccess('Bot profile saved on desktop.');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to save bot profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveInstructions = async () => {
    if (!canMutate || saving) return;
    setSaving(true);
    setErrorText(null);
    try {
      await saveMinionInstructions(minionId, instructions);
      flashSuccess('Instructions (AGENTS.md) saved.');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to save instructions.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMemory = async () => {
    if (!canMutate || saving) return;
    setSaving(true);
    setErrorText(null);
    try {
      await saveMinionMemory(minionId, memory);
      flashSuccess('Memory (MEMORY.md) saved.');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to save memory.');
    } finally {
      setSaving(false);
    }
  };

  const handleAppModeChange = async (appId: string, mode: MobileAppAccessMode) => {
    if (!canMutate || busyAppId) return;
    setBusyAppId(appId);
    setErrorText(null);
    try {
      await setAppPermission(minionId, appId, mode);
      const updated = await loadMinionProfile(minionId);
      hydrateFromProfile(updated);
      flashSuccess(
        mode === 'off'
          ? 'App access removed for this bot.'
          : mode === 'read_only'
            ? 'App access set to Read only.'
            : 'App access set to Can act.',
      );
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to update app permission.');
    } finally {
      setBusyAppId(null);
    }
  };

  const getAppMode = (appId: string): MobileAppAccessMode => {
    const hit = profile?.appPermissions.find((p) => p.appId === appId);
    if (!hit) return 'off';
    return hit.accessMode === 'ask_to_act' ? 'ask_to_act' : 'read_only';
  };

  const displayName = name || cachedMinion?.name || 'Bot Profile';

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
          accessibilityLabel="Back"
          style={[
            styles.iconBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>

        <MinionAvatar
          characterId={characterId}
          paletteId={paletteId}
          size={36}
          mono={monoAvatars}
          wellColor={palette.botWell}
        />

        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headerName, { color: palette.fgPrimary }]} numberOfLines={1}>
            {displayName}
          </Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]}>
            BOT PROFILE & APPS
          </Text>
        </View>

        <Pressable
          onPress={() =>
            router.push({ pathname: '/browser/[minionId]', params: { minionId } })
          }
          accessibilityLabel="Open Remote Browser"
          style={[
            styles.iconBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
          ]}
        >
          <Globe size={16} color={palette.fgPrimary} />
        </Pressable>

        <Pressable
          onPress={() =>
            router.push({ pathname: '/chat/[minionId]', params: { minionId } })
          }
          accessibilityLabel="Open bot chat"
          style={[
            styles.iconBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
          ]}
        >
          <MessageSquare size={16} color={palette.fgPrimary} />
        </Pressable>
      </View>

      {/* Segmented Tabs */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[
          styles.tabBarWrap,
          { backgroundColor: palette.surface, borderBottomColor: palette.borderSubtle },
        ]}
        contentContainerStyle={styles.tabBarContent}
      >
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'apps', label: `Apps (${profile?.apps.length ?? 0})` },
            { id: 'instructions', label: 'Instructions' },
            { id: 'memory', label: 'Memory' },
            { id: 'runlog', label: 'Run Log' },
          ] as Array<{ id: ProfileTab; label: string }>
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              onPress={() => setActiveTab(tab.id)}
              accessibilityLabel={`Tab ${tab.label}`}
              style={[
                styles.tabPill,
                {
                  backgroundColor: active ? palette.danger : palette.surface2,
                  borderColor: active ? palette.danger : palette.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.tabPillText,
                  { color: active ? '#FFFFFF' : palette.fgPrimary },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 32 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {!canMutate ? (
          <View
            style={[
              styles.banner,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={15} color={palette.dangerInk} />
            <Text style={[styles.bannerText, { color: palette.dangerInk }]}>
              {isReadOnly
                ? 'Read-Only mode: viewing bot settings only.'
                : 'Offline: reconnect to desktop to load or edit bot settings.'}
            </Text>
          </View>
        ) : null}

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

        {successText ? (
          <View
            style={[
              styles.banner,
              { backgroundColor: palette.surface, borderColor: palette.statusOnline },
            ]}
          >
            <CheckCircle2 size={15} color={palette.statusOnline} />
            <Text style={[styles.bannerText, { color: palette.fgPrimary }]}>{successText}</Text>
          </View>
        ) : null}

        {loading && !profile ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color={palette.fgPrimary} />
            <Text style={[styles.loadingText, { color: palette.fgMuted }]}>
              Loading profile from desktop…
            </Text>
          </View>
        ) : null}

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' ? (
          <View style={styles.sectionStack}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: palette.fgMuted }]}>NAME</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                editable={canMutate}
                accessibilityLabel="Edit bot name"
                style={[
                  styles.input,
                  {
                    backgroundColor: palette.surface,
                    borderColor: palette.borderStrong,
                    color: palette.fgPrimary,
                  },
                ]}
              />
            </View>

            <View
              style={[
                styles.switchRow,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: palette.fgPrimary }]}>
                  Pin to top of Team
                </Text>
                <Text style={[styles.switchHint, { color: palette.fgMuted }]}>
                  Keep this bot pinned at the top of your roster.
                </Text>
              </View>
              <Switch
                value={pinned}
                onValueChange={setPinned}
                disabled={!canMutate}
                trackColor={{ false: palette.surface2, true: palette.danger }}
                thumbColor="#FFFFFF"
              />
            </View>

            <PixelLookPicker
              characterId={characterId}
              paletteId={paletteId}
              onChangeCharacter={setCharacterId}
              onChangePalette={setPaletteId}
              palette={palette}
              monoAvatars={monoAvatars}
              disabled={!canMutate}
            />

            {profile && profile.roles.length > 0 ? (
              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: palette.fgMuted }]}>ROLE</Text>
                <View style={styles.chipWrap}>
                  {profile.roles.map((r) => {
                    const selected = r.id === roleId;
                    return (
                      <Pressable
                        key={r.id}
                        disabled={!canMutate}
                        onPress={() => setRoleId(r.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: selected ? palette.accent : palette.surface,
                            borderColor: selected ? palette.accent : palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: selected ? palette.accentFg : palette.fgPrimary },
                          ]}
                        >
                          {r.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: palette.fgMuted }]}>PERMISSION LEVEL</Text>
              <View style={styles.segmentRow}>
                {PERM_CHOICES.map((opt) => {
                  const active = permissionLevel === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      disabled={!canMutate}
                      onPress={() => setPermissionLevel(opt.id)}
                      style={[
                        styles.segmentPill,
                        {
                          backgroundColor: active ? palette.danger : palette.surface,
                          borderColor: active ? palette.danger : palette.borderSubtle,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.segmentText,
                          { color: active ? '#FFFFFF' : palette.fgPrimary },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {profile ? (
              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: palette.fgMuted }]}>AI MODEL</Text>
                <View style={styles.chipWrap}>
                  <Pressable
                    disabled={!canMutate}
                    onPress={() => {
                      setModelMode('auto');
                      setProviderAccountId(null);
                    }}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: modelMode === 'auto' ? palette.accent : palette.surface,
                        borderColor:
                          modelMode === 'auto' ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <Sparkles
                      size={12}
                      color={modelMode === 'auto' ? palette.accentFg : palette.fgPrimary}
                    />
                    <Text
                      style={[
                        styles.chipText,
                        { color: modelMode === 'auto' ? palette.accentFg : palette.fgPrimary },
                      ]}
                    >
                      Auto
                    </Text>
                  </Pressable>
                  {profile.accounts
                    .filter((a) => a.enabled)
                    .map((acc) => {
                      const active = modelMode === 'fixed' && providerAccountId === acc.id;
                      return (
                        <Pressable
                          key={acc.id}
                          disabled={!canMutate}
                          onPress={() => {
                            setModelMode('fixed');
                            setProviderAccountId(acc.id);
                          }}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? palette.accent : palette.surface,
                              borderColor: active ? palette.accent : palette.borderSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              { color: active ? palette.accentFg : palette.fgPrimary },
                            ]}
                          >
                            {acc.name} ({acc.providerId})
                          </Text>
                        </Pressable>
                      );
                    })}
                </View>
              </View>
            ) : null}

            {profile ? (
              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: palette.fgMuted }]}>ASSIGNED COMPUTER</Text>
                <View style={styles.chipWrap}>
                  {profile.computers.map((comp) => {
                    const active = assignedComputerId === comp.id;
                    return (
                      <Pressable
                        key={comp.id}
                        disabled={!canMutate}
                        onPress={() => setAssignedComputerId(comp.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? palette.accent : palette.surface,
                            borderColor: active ? palette.accent : palette.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: active ? palette.accentFg : palette.fgPrimary },
                          ]}
                        >
                          {comp.isLocal ? `${comp.name} (Host)` : comp.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    disabled={!canMutate}
                    onPress={() => setAssignedComputerId('auto')}
                    style={[
                      styles.chip,
                      {
                        backgroundColor:
                          assignedComputerId === 'auto' ? palette.accent : palette.surface,
                        borderColor:
                          assignedComputerId === 'auto' ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {
                          color:
                            assignedComputerId === 'auto' ? palette.accentFg : palette.fgPrimary,
                        },
                      ]}
                    >
                      Auto
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            <Pressable
              onPress={() => void handleSaveOverview()}
              disabled={!canMutate || saving}
              accessibilityLabel="Save Bot Profile"
              style={({ pressed }) => [
                styles.saveBtn,
                {
                  backgroundColor: canMutate ? palette.danger : palette.surface2,
                  opacity: !canMutate ? 0.55 : pressed ? 0.86 : 1,
                },
              ]}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Save size={16} color="#FFFFFF" />
                  <Text style={styles.saveBtnText}>Save Profile</Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* TAB 2: CONNECTED APPS PERMISSIONS (#4) */}
        {activeTab === 'apps' ? (
          <View style={styles.sectionStack}>
            <View
              style={[
                styles.trustStrip,
                { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
              ]}
            >
              <ShieldCheck size={16} color={palette.fgSecondary} />
              <Text style={[styles.trustText, { color: palette.fgSecondary }]}>
                OAuth logins & API keys stay strictly on your desktop. Grant or revoke{' '}
                {displayName}&apos;s app permissions live below.
              </Text>
            </View>

            {!profile || profile.apps.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.emptyTitle, { color: palette.fgPrimary }]}>
                  No Connected Apps on desktop yet
                </Text>
                <Text style={[styles.emptyBody, { color: palette.fgSecondary }]}>
                  Connect Gmail, Stripe, Slack, or MCP apps in Desktop Settings → Connected Apps,
                  then control per-bot permissions right from your phone.
                </Text>
              </View>
            ) : (
              profile.apps.map((app) => {
                const mode = getAppMode(app.id);
                const busy = busyAppId === app.id;
                const statusColor =
                  app.status === 'connected'
                    ? palette.statusOnline
                    : app.status === 'error'
                      ? palette.danger
                      : palette.fgMuted;
                return (
                  <View
                    key={app.id}
                    style={[
                      styles.appCard,
                      { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
                    ]}
                  >
                    <View style={styles.appHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.appName, { color: palette.fgPrimary }]}>
                          {app.name}
                        </Text>
                        <Text style={[styles.appMeta, { color: palette.fgMuted }]}>
                          {app.category.toUpperCase()} · {app.toolCount}{' '}
                          {app.toolCount === 1 ? 'TOOL' : 'TOOLS'}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusBadge,
                          {
                            backgroundColor: palette.surface2,
                            borderColor: statusColor,
                          },
                        ]}
                      >
                        <View style={[styles.liveDot, { backgroundColor: statusColor }]} />
                        <Text style={[styles.statusBadgeText, { color: statusColor }]}>
                          {app.status.replace('_', ' ').toUpperCase()}
                        </Text>
                      </View>
                    </View>

                    {app.lastError ? (
                      <Text style={[styles.appError, { color: palette.dangerInk }]}>
                        {app.lastError}
                      </Text>
                    ) : null}

                    <View style={styles.segmentRow}>
                      {APP_MODE_CHOICES.map((choice) => {
                        const selected = mode === choice.id;
                        return (
                          <Pressable
                            key={choice.id}
                            disabled={!canMutate || busy}
                            onPress={() => void handleAppModeChange(app.id, choice.id)}
                            accessibilityLabel={`${app.name} ${choice.label}`}
                            style={[
                              styles.segmentPill,
                              {
                                backgroundColor: selected
                                  ? choice.id === 'ask_to_act'
                                    ? palette.danger
                                    : palette.accent
                                  : palette.surface2,
                                borderColor: selected
                                  ? choice.id === 'ask_to_act'
                                    ? palette.danger
                                    : palette.accent
                                  : palette.borderSubtle,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.segmentText,
                                {
                                  color: selected
                                    ? choice.id === 'ask_to_act'
                                      ? '#FFFFFF'
                                      : palette.accentFg
                                    : palette.fgPrimary,
                                },
                              ]}
                            >
                              {choice.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })
            )}
          </View>
        ) : null}

        {/* TAB 3: INSTRUCTIONS (AGENTS.md) */}
        {activeTab === 'instructions' ? (
          <View style={styles.sectionStack}>
            <Text style={[styles.label, { color: palette.fgMuted }]}>
              AGENTS.MD · BOT INSTRUCTIONS
            </Text>
            <TextInput
              value={instructions}
              onChangeText={setInstructions}
              editable={canMutate}
              multiline
              placeholder="Write instructions, tone, and operating guidelines for this bot…"
              placeholderTextColor={palette.fgMuted}
              accessibilityLabel="Bot instructions editor"
              style={[
                styles.editorArea,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.borderStrong,
                  color: palette.fgPrimary,
                },
              ]}
            />
            <Pressable
              onPress={() => void handleSaveInstructions()}
              disabled={!canMutate || saving}
              accessibilityLabel="Save Instructions"
              style={({ pressed }) => [
                styles.saveBtn,
                {
                  backgroundColor: canMutate ? palette.danger : palette.surface2,
                  opacity: !canMutate ? 0.55 : pressed ? 0.86 : 1,
                },
              ]}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Save size={16} color="#FFFFFF" />
                  <Text style={styles.saveBtnText}>Save Instructions</Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* TAB 4: MEMORY (MEMORY.md) */}
        {activeTab === 'memory' ? (
          <View style={styles.sectionStack}>
            <Text style={[styles.label, { color: palette.fgMuted }]}>
              MEMORY.MD · PERSISTENT FACTS
            </Text>
            <TextInput
              value={memory}
              onChangeText={setMemory}
              editable={canMutate}
              multiline
              placeholder="Persistent business facts, preferences, and standing context…"
              placeholderTextColor={palette.fgMuted}
              accessibilityLabel="Bot memory editor"
              style={[
                styles.editorArea,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.borderStrong,
                  color: palette.fgPrimary,
                },
              ]}
            />
            <Pressable
              onPress={() => void handleSaveMemory()}
              disabled={!canMutate || saving}
              accessibilityLabel="Save Memory"
              style={({ pressed }) => [
                styles.saveBtn,
                {
                  backgroundColor: canMutate ? palette.danger : palette.surface2,
                  opacity: !canMutate ? 0.55 : pressed ? 0.86 : 1,
                },
              ]}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Save size={16} color="#FFFFFF" />
                  <Text style={styles.saveBtnText}>Save Memory</Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* TAB 5: RUN LOG (RUN-LOG.md) */}
        {activeTab === 'runlog' ? (
          <View style={styles.sectionStack}>
            <Text style={[styles.label, { color: palette.fgMuted }]}>
              RUN-LOG.MD · RECENT ACTIVITY
            </Text>
            <View
              style={[
                styles.runLogBox,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.runLogText, { color: palette.fgPrimary }]}>
                {profile?.runLog?.trim()
                  ? profile.runLog
                  : 'No run log entries recorded for this bot yet.'}
              </Text>
            </View>
          </View>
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
    paddingBottom: 10,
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
  headerName: {
    fontSize: 16,
    fontWeight: '700',
  },
  headerSub: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  tabBarWrap: {
    flexGrow: 0,
    borderBottomWidth: 1,
  },
  tabBarContent: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 7,
  },
  tabPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  tabPillText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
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
    lineHeight: 17,
  },
  loadingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 16,
  },
  loadingText: {
    fontSize: 13,
  },
  sectionStack: {
    gap: 14,
  },
  fieldGroup: {
    gap: 7,
  },
  label: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 15,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  switchHint: {
    fontSize: 12,
    marginTop: 2,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 7,
  },
  segmentPill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 9,
    alignItems: 'center',
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '700',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 999,
    paddingVertical: 14,
    marginTop: 4,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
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
  emptyCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  appCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 11,
  },
  appHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  appName: {
    fontSize: 15,
    fontWeight: '700',
  },
  appMeta: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  statusBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  appError: {
    fontSize: 12,
    lineHeight: 17,
  },
  editorArea: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    fontSize: 13.5,
    lineHeight: 20,
    minHeight: 240,
    textAlignVertical: 'top',
    fontFamily: MONO_FONT,
  },
  runLogBox: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
  },
  runLogText: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
  },
});
