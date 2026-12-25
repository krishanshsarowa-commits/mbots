import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Bell, Lock, ShieldCheck, Smartphone, Trash2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  MOBILE_PROTOCOL_VERSION,
  MUSE_MOBILE_NAMESPACE_VERSION,
} from '../../../shared/mobile-protocol';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import {
  getAlertPermissionStatus,
  requestAlertPermissions,
  sendLocalAlert,
} from '../../src/notifications/alertsService';
import { MOBILE_APP_VERSION, useMobileStore } from '../../src/store/mobileStore';
import {
  MONO_FONT,
  type AvatarStyleMode,
  type ThemePreference,
} from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

const AVATAR_OPTIONS: Array<{ value: AvatarStyleMode; label: string }> = [
  { value: 'colour', label: 'Colour' },
  { value: 'mono', label: 'Mono' },
];

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const themePreference = useMobileStore((s) => s.themePreference);
  const avatarStyle = useMobileStore((s) => s.avatarStyle);
  const backgroundAlertsEnabled = useMobileStore((s) => s.backgroundAlertsEnabled);
  const phoneDisplayName = useMobileStore((s) => s.phoneDisplayName);
  const phoneId = useMobileStore((s) => s.phoneId);
  const minionsCount = useMobileStore((s) => s.minions.length);
  const computersCount = useMobileStore((s) => s.computers.length);

  const setThemePreference = useMobileStore((s) => s.setThemePreference);
  const setAvatarStyle = useMobileStore((s) => s.setAvatarStyle);
  const setBackgroundAlertsEnabled = useMobileStore((s) => s.setBackgroundAlertsEnabled);
  const setPhoneDisplayName = useMobileStore((s) => s.setPhoneDisplayName);
  const clearOfflineCache = useMobileStore((s) => s.clearOfflineCache);

  const [nameDraft, setNameDraft] = useState(phoneDisplayName);
  const [alertPerm, setAlertPerm] = useState<'granted' | 'denied' | 'undetermined'>('undetermined');
  const [alertFeedback, setAlertFeedback] = useState<string | null>(null);

  useEffect(() => {
    void getAlertPermissionStatus().then(setAlertPerm);
  }, []);

  const handleToggleBackgroundAlerts = async (next: boolean) => {
    setAlertFeedback(null);
    await setBackgroundAlertsEnabled(next);
    const updatedPerm = await getAlertPermissionStatus();
    setAlertPerm(updatedPerm);
    setAlertFeedback(
      next
        ? 'Background zero-cloud alerts enabled (live status notification active).'
        : 'Background foreground service stopped.',
    );
  };

  const handleSendTestAlert = async () => {
    setAlertFeedback(null);
    const granted = await requestAlertPermissions();
    setAlertPerm(granted ? 'granted' : 'denied');
    if (!granted) {
      setAlertFeedback('Allow Android notifications to receive local zero-cloud alerts.');
      return;
    }
    const ok = await sendLocalAlert({
      channel: 'approvals',
      title: 'M Bots · Zero-Cloud Alert Test',
      body: 'Direct encrypted notifications are working — tap to open Inbox.',
      route: '/(tabs)/inbox',
      tabSegment: 'approvals',
    });
    setAlertFeedback(ok ? 'Sent local Android alert notification.' : 'Could not trigger local alert.');
  };

  const handleSaveName = () => {
    setPhoneDisplayName(nameDraft);
    Alert.alert('Saved', 'Your updated phone name will appear on desktop on next connect.');
  };

  const handleClearCache = () => {
    Alert.alert(
      'Clear offline cache?',
      'Removes cached team rosters and pulse snapshots. Your paired computers stay connected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Cache',
          style: 'destructive',
          onPress: () => clearOfflineCache(),
        },
      ],
    );
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      contentContainerStyle={[
        styles.container,
        { paddingTop: insets.top + 14, paddingBottom: insets.bottom + 28 },
      ]}
    >
      <View>
        <Text style={[styles.eyebrow, { color: palette.fgMuted }]}>PREFERENCES</Text>
        <Text style={[styles.title, { color: palette.fgPrimary }]}>Settings</Text>
      </View>

      {/* Appearance */}
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
        ]}
      >
        <Text style={[styles.cardEyebrow, { color: palette.fgMuted }]}>APPEARANCE · NOTHING OS</Text>
        <View style={styles.segmentRow}>
          {THEME_OPTIONS.map((opt) => {
            const active = opt.value === themePreference;
            return (
              <Pressable
                key={opt.value}
                onPress={() => setThemePreference(opt.value)}
                style={[
                  styles.segmentBtn,
                  {
                    backgroundColor: active ? palette.accent : palette.surface2,
                    borderColor: active ? palette.accent : palette.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: active ? palette.accentFg : palette.fgSecondary },
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Pixel Avatars */}
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
        ]}
      >
        <Text style={[styles.cardEyebrow, { color: palette.fgMuted }]}>PIXEL AVATARS</Text>
        <View style={styles.previewStrip}>
          <MinionAvatar characterId="bramble" paletteId="sky" size={44} mono={monoAvatars} wellColor={palette.botWell} />
          <MinionAvatar characterId="kip" paletteId="mint" size={44} mono={monoAvatars} wellColor={palette.botWell} />
          <MinionAvatar characterId="mochi" paletteId="lilac" size={44} mono={monoAvatars} wellColor={palette.botWell} />
          <MinionAvatar characterId="cobalt" paletteId="amber" size={44} mono={monoAvatars} wellColor={palette.botWell} />
        </View>
        <View style={styles.segmentRow}>
          {AVATAR_OPTIONS.map((opt) => {
            const active = opt.value === avatarStyle;
            return (
              <Pressable
                key={opt.value}
                onPress={() => setAvatarStyle(opt.value)}
                style={[
                  styles.segmentBtn,
                  {
                    backgroundColor: active ? palette.accent : palette.surface2,
                    borderColor: active ? palette.accent : palette.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: active ? palette.accentFg : palette.fgSecondary },
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Zero-Cloud Alerts (#6, D-M5) */}
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
        ]}
      >
        <View style={styles.cardHeaderRow}>
          <Bell size={15} color={palette.fgPrimary} />
          <Text style={[styles.cardEyebrow, { color: palette.fgMuted }]}>
            ZERO-CLOUD ALERTS (#6)
          </Text>
        </View>
        <View style={styles.toggleRow}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={[styles.toggleTitle, { color: palette.fgPrimary }]}>
              Background Alerts Service
            </Text>
            <Text style={[styles.bodyText, { color: palette.fgSecondary }]}>
              Opt-in Android live status notification keeps direct E2EE alerts running without any
              cloud push servers.
            </Text>
          </View>
          <Switch
            value={backgroundAlertsEnabled}
            onValueChange={(val) => void handleToggleBackgroundAlerts(val)}
            trackColor={{ false: palette.surface2, true: palette.danger }}
            thumbColor="#FFFFFF"
            accessibilityLabel="Toggle Background Alerts Service"
          />
        </View>
        <Text style={[styles.monoSub, { color: palette.fgMuted }]}>
          Android Notification Permission: {alertPerm.toUpperCase()}
        </Text>
        {alertFeedback ? (
          <Text style={[styles.bodyText, { color: palette.fgPrimary }]}>{alertFeedback}</Text>
        ) : null}
        <Pressable
          onPress={() => void handleSendTestAlert()}
          style={[
            styles.outlineBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
          ]}
        >
          <Bell size={14} color={palette.fgPrimary} />
          <Text style={[styles.outlineBtnText, { color: palette.fgPrimary }]}>
            Send Test Local Alert
          </Text>
        </Pressable>
      </View>

      {/* Phone Identity */}
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
        ]}
      >
        <View style={styles.cardHeaderRow}>
          <Smartphone size={15} color={palette.fgPrimary} />
          <Text style={[styles.cardEyebrow, { color: palette.fgMuted }]}>THIS PHONE</Text>
        </View>
        <View style={styles.nameEditRow}>
          <TextInput
            value={nameDraft}
            onChangeText={setNameDraft}
            placeholder="My Android Phone"
            placeholderTextColor={palette.fgMuted}
            maxLength={48}
            style={[
              styles.input,
              {
                color: palette.fgPrimary,
                backgroundColor: palette.surface2,
                borderColor: palette.borderStrong,
              },
            ]}
          />
          <Pressable
            onPress={handleSaveName}
            style={[styles.saveBtn, { backgroundColor: palette.accent }]}
          >
            <Text style={[styles.saveBtnText, { color: palette.accentFg }]}>Save</Text>
          </Pressable>
        </View>
        <Text style={[styles.monoSub, { color: palette.fgMuted }]}>
          Device ID: {phoneId ?? 'Generating…'}
        </Text>
      </View>

      {/* Offline Cache */}
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
        ]}
      >
        <Text style={[styles.cardEyebrow, { color: palette.fgMuted }]}>OFFLINE CACHE</Text>
        <Text style={[styles.bodyText, { color: palette.fgSecondary }]}>
          {computersCount} paired {computersCount === 1 ? 'computer' : 'computers'} · {minionsCount}{' '}
          cached {minionsCount === 1 ? 'bot' : 'bots'} ready for instant offline launch.
        </Text>
        <Pressable
          onPress={handleClearCache}
          style={[
            styles.outlineBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <Trash2 size={14} color={palette.dangerInk} />
          <Text style={[styles.outlineBtnText, { color: palette.dangerInk }]}>
            Clear Cached Team Data
          </Text>
        </Pressable>
      </View>

      {/* Security & Privacy Boundary */}
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
        ]}
      >
        <View style={styles.cardHeaderRow}>
          <ShieldCheck size={15} color={palette.fgPrimary} />
          <Text style={[styles.cardEyebrow, { color: palette.fgPrimary }]}>
            SECURITY & PRIVACY BOUNDARY
          </Text>
        </View>
        <View style={styles.bulletList}>
          <BulletRow
            text="Device session token is locked inside Android Keystore — never stored in SQLite."
            palette={palette}
          />
          <BulletRow
            text="End-to-end encrypted direct tunnel (X25519 + ChaCha20-HMAC-SHA256) with pinned host fingerprint."
            palette={palette}
          />
          <BulletRow
            text="AI provider logins, Connected App secrets, browser cookies, and messenger tokens stay strictly on your desktop."
            palette={palette}
          />
        </View>
        <View style={styles.protoRow}>
          <Lock size={12} color={palette.fgMuted} />
          <Text style={[styles.monoSub, { color: palette.fgMuted }]}>
            {MOBILE_PROTOCOL_VERSION} · {MUSE_MOBILE_NAMESPACE_VERSION} · v{MOBILE_APP_VERSION}
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

function BulletRow({
  text,
  palette,
}: {
  text: string;
  palette: ReturnType<typeof useNothingTheme>['palette'];
}) {
  return (
    <View style={styles.bulletRow}>
      <View style={[styles.bulletDot, { backgroundColor: palette.danger }]} />
      <Text style={[styles.bodyText, { color: palette.fgSecondary, flex: 1 }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    gap: 14,
  },
  eyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  sectionCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  cardEyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: 'center',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '700',
  },
  previewStrip: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 4,
  },
  nameEditRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  saveBtn: {
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  saveBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  bodyText: {
    fontSize: 13,
    lineHeight: 18,
  },
  monoSub: {
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  outlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
  },
  outlineBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  bulletList: {
    gap: 7,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
    marginTop: 6,
  },
  protoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
});
