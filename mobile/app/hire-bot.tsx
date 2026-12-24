import React, { useEffect, useMemo, useState } from 'react';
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
  AlertTriangle,
  ArrowLeft,
  Check,
  Cpu,
  Monitor,
  Plus,
  Shield,
  Sparkles,
  UserPlus,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PixelLookPicker } from '../src/components/PixelLookPicker';
import type { MinionPaletteId } from '../src/minions/palettes';
import type { MinionCharacterId } from '../src/minions/sprites';
import { useMobileStore } from '../src/store/mobileStore';
import { MONO_FONT } from '../src/theme/tokens';
import { useNothingTheme } from '../src/theme/useNothingTheme';

const PERMISSION_OPTIONS: Array<{
  id: 'ask' | 'auto_edits' | 'full';
  label: string;
  hint: string;
}> = [
  { id: 'ask', label: 'Ask first', hint: 'Requires your approval before actions' },
  { id: 'auto_edits', label: 'Auto edits', hint: 'Edits files freely, asks on risky actions' },
  { id: 'full', label: 'Can act', hint: 'Runs autonomous tasks within safety locks' },
];

export default function HireBotScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const roles = useMobileStore((s) => s.roles);
  const providerAccounts = useMobileStore((s) => s.providerAccounts);
  const computerOptions = useMobileStore((s) => s.computerOptions);

  const loadRolesAndOptions = useMobileStore((s) => s.loadRolesAndOptions);
  const createCustomRole = useMobileStore((s) => s.createCustomRole);
  const hireMinion = useMobileStore((s) => s.hireMinion);

  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const canMutate = isOnline && !isReadOnly;

  const [name, setName] = useState('');
  const [roleId, setRoleId] = useState('ops');
  const [characterId, setCharacterId] = useState<MinionCharacterId>('saffron');
  const [paletteId, setPaletteId] = useState<MinionPaletteId>('amber');
  const [permissionLevel, setPermissionLevel] = useState<'ask' | 'auto_edits' | 'full'>('ask');
  const [modelMode, setModelMode] = useState<'auto' | 'fixed'>('auto');
  const [providerAccountId, setProviderAccountId] = useState<string | null>(null);
  const [assignedComputerId, setAssignedComputerId] = useState<string>('local');
  const [instructions, setInstructions] = useState('');

  // Inline custom role creator
  const [customRoleOpen, setCustomRoleOpen] = useState(false);
  const [customRoleName, setCustomRoleName] = useState('');
  const [customRolePurpose, setCustomRolePurpose] = useState('');
  const [customRoleInstructions, setCustomRoleInstructions] = useState('');
  const [creatingRole, setCreatingRole] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    void loadRolesAndOptions().catch(() => {
      // Fall back to cached roles if offline
    });
  }, [connectionState, loadRolesAndOptions]);

  useEffect(() => {
    if (roles.length > 0 && !roles.some((r) => r.id === roleId)) {
      setRoleId(roles[0]!.id);
    }
  }, [roles, roleId]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === roleId) ?? null,
    [roles, roleId],
  );

  const enabledAccounts = useMemo(
    () => providerAccounts.filter((a) => a.enabled),
    [providerAccounts],
  );

  const handleCreateCustomRole = async () => {
    if (!canMutate || creatingRole) return;
    if (!customRoleName.trim() || !customRolePurpose.trim()) {
      setErrorText('Enter a role name and short purpose first.');
      return;
    }
    setErrorText(null);
    setCreatingRole(true);
    try {
      const created = await createCustomRole({
        name: customRoleName.trim(),
        purpose: customRolePurpose.trim(),
        instructions:
          customRoleInstructions.trim() ||
          `Operate as ${customRoleName.trim()}: ${customRolePurpose.trim()}.`,
      });
      setRoleId(created.id);
      setCustomRoleName('');
      setCustomRolePurpose('');
      setCustomRoleInstructions('');
      setCustomRoleOpen(false);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to create custom role.');
    } finally {
      setCreatingRole(false);
    }
  };

  const handleHire = async () => {
    if (!canMutate || submitting) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setErrorText('Give your new bot a name (for example, Saffron or Nova).');
      return;
    }
    setErrorText(null);
    setSubmitting(true);
    try {
      await hireMinion({
        name: cleanName,
        roleId,
        characterId,
        paletteId,
        instructions: instructions.trim() || undefined,
        permissionLevel,
        modelSelectionMode: modelMode,
        providerAccountId: modelMode === 'fixed' ? providerAccountId : null,
        assignedComputerId,
      });
      router.back();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to hire bot.');
    } finally {
      setSubmitting(false);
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
          accessibilityLabel="Back"
          style={[
            styles.backBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]}>Hire New Bot</Text>
          <Text style={[styles.headerSub, { color: palette.fgMuted }]}>
            CREATE ON {activeComputer?.displayName?.toUpperCase() ?? 'DESKTOP'}
          </Text>
        </View>
        <View
          style={[
            styles.liveBadge,
            {
              backgroundColor: isOnline ? palette.surface2 : palette.dangerSubtle,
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
              styles.liveBadgeText,
              { color: isOnline ? palette.fgSecondary : palette.dangerInk },
            ]}
          >
            {isOnline ? 'LIVE' : 'OFFLINE'}
          </Text>
        </View>
      </View>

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
              styles.warningCard,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={16} color={palette.dangerInk} />
            <Text style={[styles.warningText, { color: palette.dangerInk }]}>
              {isReadOnly
                ? 'This phone is paired in Read-Only mode. Pair with Full Control on desktop to hire bots.'
                : 'Hiring a bot requires a live connection to your desktop and is never queued offline.'}
            </Text>
          </View>
        ) : null}

        {errorText ? (
          <View
            style={[
              styles.warningCard,
              { backgroundColor: palette.dangerSubtle, borderColor: palette.dangerBorder },
            ]}
          >
            <AlertTriangle size={16} color={palette.dangerInk} />
            <Text style={[styles.warningText, { color: palette.dangerInk }]}>{errorText}</Text>
          </View>
        ) : null}

        {/* Bot Name */}
        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: palette.fgMuted }]}>BOT NAME</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="e.g. Saffron"
            placeholderTextColor={palette.fgMuted}
            editable={canMutate}
            accessibilityLabel="Bot name"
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

        {/* Role Picker + Inline Custom Role */}
        <View style={styles.fieldGroup}>
          <View style={styles.labelRow}>
            <Text style={[styles.label, { color: palette.fgMuted }]}>ROLE</Text>
            <Pressable
              onPress={() => setCustomRoleOpen((v) => !v)}
              disabled={!canMutate}
              accessibilityLabel="Add custom role"
              style={[
                styles.smallPill,
                { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
              ]}
            >
              <Plus size={12} color={palette.fgPrimary} />
              <Text style={[styles.smallPillText, { color: palette.fgPrimary }]}>
                {customRoleOpen ? 'Close' : 'Custom Role'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.chipWrap}>
            {roles.map((r) => {
              const selected = r.id === roleId;
              return (
                <Pressable
                  key={r.id}
                  onPress={() => setRoleId(r.id)}
                  disabled={!canMutate}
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

          {selectedRole?.purpose ? (
            <Text style={[styles.helperText, { color: palette.fgSecondary }]}>
              {selectedRole.purpose}
            </Text>
          ) : null}

          {customRoleOpen ? (
            <View
              style={[
                styles.subCard,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <Text style={[styles.subCardTitle, { color: palette.fgPrimary }]}>
                New Custom Role
              </Text>
              <TextInput
                value={customRoleName}
                onChangeText={setCustomRoleName}
                placeholder="Role name (e.g. Growth Analyst)"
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
                value={customRolePurpose}
                onChangeText={setCustomRolePurpose}
                placeholder="One-line purpose (e.g. Track funnels & conversion metrics)"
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
                value={customRoleInstructions}
                onChangeText={setCustomRoleInstructions}
                placeholder="Optional default role instructions…"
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
                onPress={() => void handleCreateCustomRole()}
                disabled={creatingRole}
                style={[styles.secondaryBtn, { backgroundColor: palette.accent }]}
              >
                {creatingRole ? (
                  <ActivityIndicator size="small" color={palette.accentFg} />
                ) : (
                  <>
                    <Check size={14} color={palette.accentFg} />
                    <Text style={[styles.secondaryBtnText, { color: palette.accentFg }]}>
                      Create & Select Role
                    </Text>
                  </>
                )}
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Pixel Look Picker */}
        <PixelLookPicker
          characterId={characterId}
          paletteId={paletteId}
          onChangeCharacter={(ch) => setCharacterId(ch)}
          onChangePalette={(pal) => setPaletteId(pal)}
          palette={palette}
          monoAvatars={monoAvatars}
          disabled={!canMutate}
        />

        {/* Permission Level */}
        <View style={styles.fieldGroup}>
          <View style={styles.labelRowLeft}>
            <Shield size={13} color={palette.fgMuted} />
            <Text style={[styles.label, { color: palette.fgMuted }]}>PERMISSION LEVEL</Text>
          </View>
          <View style={styles.segmentRow}>
            {PERMISSION_OPTIONS.map((opt) => {
              const active = permissionLevel === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => setPermissionLevel(opt.id)}
                  disabled={!canMutate}
                  accessibilityLabel={`Permission ${opt.label}`}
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
          <Text style={[styles.helperText, { color: palette.fgSecondary }]}>
            {PERMISSION_OPTIONS.find((o) => o.id === permissionLevel)?.hint}
          </Text>
        </View>

        {/* AI Model Selection */}
        <View style={styles.fieldGroup}>
          <View style={styles.labelRowLeft}>
            <Cpu size={13} color={palette.fgMuted} />
            <Text style={[styles.label, { color: palette.fgMuted }]}>AI MODEL</Text>
          </View>
          <View style={styles.chipWrap}>
            <Pressable
              onPress={() => {
                setModelMode('auto');
                setProviderAccountId(null);
              }}
              disabled={!canMutate}
              style={[
                styles.chip,
                {
                  backgroundColor: modelMode === 'auto' ? palette.accent : palette.surface,
                  borderColor: modelMode === 'auto' ? palette.accent : palette.borderSubtle,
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
                Auto (Recommended)
              </Text>
            </Pressable>

            {enabledAccounts.map((acc) => {
              const active = modelMode === 'fixed' && providerAccountId === acc.id;
              return (
                <Pressable
                  key={acc.id}
                  onPress={() => {
                    setModelMode('fixed');
                    setProviderAccountId(acc.id);
                  }}
                  disabled={!canMutate}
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

        {/* Computer Assignment */}
        <View style={styles.fieldGroup}>
          <View style={styles.labelRowLeft}>
            <Monitor size={13} color={palette.fgMuted} />
            <Text style={[styles.label, { color: palette.fgMuted }]}>RUN ON COMPUTER</Text>
          </View>
          <View style={styles.chipWrap}>
            {(computerOptions.length > 0
              ? computerOptions
              : [{ id: 'local', name: activeComputer?.displayName ?? 'Host PC', platform: 'windows', isLocal: true }]
            ).map((comp) => {
              const active = assignedComputerId === comp.id;
              return (
                <Pressable
                  key={comp.id}
                  onPress={() => setAssignedComputerId(comp.id)}
                  disabled={!canMutate}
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
              onPress={() => setAssignedComputerId('auto')}
              disabled={!canMutate}
              style={[
                styles.chip,
                {
                  backgroundColor: assignedComputerId === 'auto' ? palette.accent : palette.surface,
                  borderColor:
                    assignedComputerId === 'auto' ? palette.accent : palette.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: assignedComputerId === 'auto' ? palette.accentFg : palette.fgPrimary },
                ]}
              >
                Auto
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Initial Instructions */}
        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: palette.fgMuted }]}>
            INITIAL INSTRUCTIONS (OPTIONAL)
          </Text>
          <TextInput
            value={instructions}
            onChangeText={setInstructions}
            placeholder="Optional custom AGENTS.md rules for this bot…"
            placeholderTextColor={palette.fgMuted}
            multiline
            numberOfLines={4}
            editable={canMutate}
            accessibilityLabel="Initial bot instructions"
            style={[
              styles.textArea,
              {
                backgroundColor: palette.surface,
                borderColor: palette.borderSubtle,
                color: palette.fgPrimary,
              },
            ]}
          />
        </View>

        {/* Submit CTA */}
        <Pressable
          onPress={() => void handleHire()}
          disabled={!canMutate || submitting}
          accessibilityLabel="Hire Bot"
          style={({ pressed }) => [
            styles.hireBtn,
            {
              backgroundColor: canMutate ? palette.danger : palette.surface2,
              opacity: !canMutate ? 0.55 : pressed ? 0.86 : 1,
            },
          ]}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <UserPlus size={18} color="#FFFFFF" />
              <Text style={styles.hireBtnText}>Hire Bot</Text>
            </>
          )}
        </Pressable>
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
  backBtn: {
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
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  liveBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    gap: 18,
  },
  warningCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  warningText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '500',
  },
  fieldGroup: {
    gap: 8,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  labelRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
  },
  label: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1,
  },
  helperText: {
    fontSize: 12,
    lineHeight: 17,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 15,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    minHeight: 92,
    textAlignVertical: 'top',
  },
  smallPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  smallPillText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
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
  subCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  subCardTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentPill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: 'center',
  },
  segmentText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  hireBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    borderRadius: 999,
    paddingVertical: 15,
    marginTop: 6,
  },
  hireBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
