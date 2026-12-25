import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Delete,
  Globe,
  Hand,
  Keyboard,
  Power,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MinionAvatar } from '../../src/components/MinionAvatar';
import { useMobileStore } from '../../src/store/mobileStore';
import { MONO_FONT } from '../../src/theme/tokens';
import { useNothingTheme } from '../../src/theme/useNothingTheme';

export default function RemoteBrowserScreen() {
  const { minionId: rawId } = useLocalSearchParams<{ minionId: string }>();
  const minionId = Array.isArray(rawId) ? rawId[0] ?? '' : rawId ?? '';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, monoAvatars } = useNothingTheme();

  const minions = useMobileStore((s) => s.minions);
  const computers = useMobileStore((s) => s.computers);
  const activeHostDeviceId = useMobileStore((s) => s.activeHostDeviceId);
  const phoneId = useMobileStore((s) => s.phoneId);
  const connectionState = useMobileStore((s) => s.connectionState);
  const browserStatus = useMobileStore((s) => s.browserStatusByMinion[minionId] ?? null);
  const browserFrame = useMobileStore((s) => s.browserFrameByMinion[minionId] ?? null);

  const openRemoteBrowser = useMobileStore((s) => s.openRemoteBrowser);
  const setBrowserControl = useMobileStore((s) => s.setBrowserControl);
  const sendBrowserInput = useMobileStore((s) => s.sendBrowserInput);
  const stopBrowserStream = useMobileStore((s) => s.stopBrowserStream);
  const closeRemoteBrowser = useMobileStore((s) => s.closeRemoteBrowser);

  const minion = useMemo(
    () => minions.find((m) => m.id === minionId) ?? null,
    [minions, minionId],
  );
  const activeComputer = useMemo(
    () => computers.find((c) => c.hostDeviceId === activeHostDeviceId) ?? null,
    [computers, activeHostDeviceId],
  );
  const isOnline = connectionState === 'online';
  const isReadOnly = activeComputer?.scope === 'read_only';
  const isInControl =
    Boolean(phoneId) && browserStatus?.controlOwnerPhoneId === phoneId;
  const lockedByOther =
    Boolean(browserStatus?.controlOwnerPhoneId) &&
    browserStatus?.controlOwnerPhoneId !== phoneId;

  const [opening, setOpening] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [urlDraft, setUrlDraft] = useState('');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [lastTapVisual, setLastTapVisual] = useState<{ x: number; y: number } | null>(null);
  const tapFadeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!minionId || !isOnline || isReadOnly) return;
    let active = true;
    setOpening(true);
    setErrorText(null);
    void openRemoteBrowser(minionId)
      .then((res) => {
        if (active && res.status.currentUrl) {
          setUrlDraft(res.status.currentUrl);
        }
      })
      .catch((err) => {
        if (active) {
          setErrorText(
            err instanceof Error ? err.message : 'Unable to connect to Remote Browser.',
          );
        }
      })
      .finally(() => {
        if (active) setOpening(false);
      });

    return () => {
      active = false;
      void stopBrowserStream(minionId);
    };
  }, [minionId, isOnline, isReadOnly, openRemoteBrowser, stopBrowserStream]);

  useEffect(() => {
    if (browserStatus?.currentUrl) {
      setUrlDraft(browserStatus.currentUrl);
    }
  }, [browserStatus?.currentUrl]);

  useEffect(() => {
    return () => {
      if (tapFadeRef.current) clearTimeout(tapFadeRef.current);
    };
  }, []);

  const handleToggleControl = async () => {
    if (!isOnline || isReadOnly || busyAction) return;
    setBusyAction('control');
    setErrorText(null);
    try {
      const next = isInControl ? 'release' : 'take';
      await setBrowserControl(minionId, next);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      if (next === 'release') setKeyboardOpen(false);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not change browser control.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCanvasLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setCanvasSize({ w: width, h: height });
    }
  };

  const handleCanvasPress = async (locX: number, locY: number) => {
    if (!isInControl) {
      setErrorText('Tap Take Control below before tapping on the remote page.');
      return;
    }
    if (canvasSize.w <= 0 || canvasSize.h <= 0 || busyAction) return;
    const xNorm = Math.max(0, Math.min(1, locX / canvasSize.w));
    const yNorm = Math.max(0, Math.min(1, locY / canvasSize.h));
    setLastTapVisual({ x: locX, y: locY });
    if (tapFadeRef.current) clearTimeout(tapFadeRef.current);
    tapFadeRef.current = setTimeout(() => setLastTapVisual(null), 650);

    setBusyAction('tap');
    setErrorText(null);
    try {
      await sendBrowserInput({ minionId, action: 'tap', xNorm, yNorm });
      void Haptics.selectionAsync();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Tap failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleNavigate = async () => {
    if (!isInControl || !urlDraft.trim() || busyAction) return;
    setBusyAction('navigate');
    setErrorText(null);
    try {
      await sendBrowserInput({ minionId, action: 'navigate', url: urlDraft.trim() });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not open that URL.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleNavAction = async (action: 'back' | 'forward' | 'reload') => {
    if (!isInControl || busyAction) return;
    setBusyAction(action);
    setErrorText(null);
    try {
      await sendBrowserInput({ minionId, action });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : `Browser ${action} failed.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleScroll = async (deltaY: number) => {
    if (!isInControl || busyAction) return;
    setBusyAction('scroll');
    setErrorText(null);
    try {
      await sendBrowserInput({
        minionId,
        action: 'scroll',
        xNorm: 0.5,
        yNorm: 0.5,
        deltaX: 0,
        deltaY,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Scroll failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendText = async () => {
    if (!isInControl || !textDraft || busyAction) return;
    setBusyAction('type');
    setErrorText(null);
    try {
      await sendBrowserInput({ minionId, action: 'type', text: textDraft });
      setTextDraft('');
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Typing failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePressKey = async (key: string) => {
    if (!isInControl || busyAction) return;
    setBusyAction(`key:${key}`);
    setErrorText(null);
    try {
      await sendBrowserInput({ minionId, action: 'key', key });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : `Key ${key} failed.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCloseBrowser = async () => {
    if (!isOnline || isReadOnly || busyAction) return;
    setBusyAction('close');
    try {
      await closeRemoteBrowser(minionId);
      router.back();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not close remote browser.');
    } finally {
      setBusyAction(null);
    }
  };

  const aspectRatio = useMemo(() => {
    const w = browserFrame?.viewportWidth ?? browserStatus?.viewportWidth ?? 180;
    const h = browserFrame?.viewportHeight ?? browserStatus?.viewportHeight ?? 270;
    if (w <= 0 || h <= 0) return 2 / 3;
    return Math.max(0.55, Math.min(1.8, w / h));
  }, [browserFrame, browserStatus]);

  const frameUri = browserFrame?.dataBase64
    ? `data:${browserFrame.mimeType || 'image/jpeg'};base64,${browserFrame.dataBase64}`
    : null;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Top Bar */}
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
          accessibilityLabel="Back from Remote Browser"
          style={[
            styles.iconBtn,
            { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
          ]}
        >
          <ArrowLeft size={18} color={palette.fgPrimary} />
        </Pressable>

        {minion ? (
          <MinionAvatar
            characterId={minion.characterId}
            paletteId={minion.paletteId}
            size={34}
            mono={monoAvatars}
            wellColor={palette.botWell}
          />
        ) : (
          <Globe size={20} color={palette.fgPrimary} />
        )}

        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headerTitle, { color: palette.fgPrimary }]} numberOfLines={1}>
            {minion?.name ?? 'Bot'} · Browser
          </Text>
          <View style={styles.pillRow}>
            <View
              style={[
                styles.modeDot,
                {
                  backgroundColor: isInControl
                    ? palette.danger
                    : isOnline
                      ? palette.fgPrimary
                      : palette.fgMuted,
                },
              ]}
            />
            <Text style={[styles.modeText, { color: isInControl ? palette.danger : palette.fgMuted }]}>
              {isInControl
                ? 'IN CONTROL · E2EE CDP'
                : lockedByOther
                  ? 'CONTROLLED BY ANOTHER PHONE'
                  : 'WATCHING · E2EE CDP'}
            </Text>
          </View>
        </View>

        <Pressable
          onPress={() => void handleCloseBrowser()}
          disabled={!isOnline || isReadOnly || busyAction === 'close'}
          accessibilityLabel="Close remote browser session"
          style={[
            styles.iconBtn,
            {
              backgroundColor: palette.surface2,
              borderColor: palette.borderSubtle,
              opacity: !isOnline || isReadOnly ? 0.45 : 1,
            },
          ]}
        >
          <Power size={16} color={palette.dangerInk} />
        </Pressable>
      </View>

      {/* URL & Navigation Bar */}
      <View
        style={[
          styles.urlBarWrap,
          { backgroundColor: palette.surface, borderBottomColor: palette.borderSubtle },
        ]}
      >
        <Pressable
          onPress={() => void handleNavAction('back')}
          disabled={!isInControl || !browserStatus?.canGoBack}
          accessibilityLabel="Browser Back"
          style={[
            styles.navBtn,
            {
              backgroundColor: palette.surface2,
              borderColor: palette.borderSubtle,
              opacity: isInControl && browserStatus?.canGoBack ? 1 : 0.4,
            },
          ]}
        >
          <ChevronLeft size={16} color={palette.fgPrimary} />
        </Pressable>
        <Pressable
          onPress={() => void handleNavAction('forward')}
          disabled={!isInControl || !browserStatus?.canGoForward}
          accessibilityLabel="Browser Forward"
          style={[
            styles.navBtn,
            {
              backgroundColor: palette.surface2,
              borderColor: palette.borderSubtle,
              opacity: isInControl && browserStatus?.canGoForward ? 1 : 0.4,
            },
          ]}
        >
          <ChevronRight size={16} color={palette.fgPrimary} />
        </Pressable>
        <Pressable
          onPress={() => void handleNavAction('reload')}
          disabled={!isInControl}
          accessibilityLabel="Browser Reload"
          style={[
            styles.navBtn,
            {
              backgroundColor: palette.surface2,
              borderColor: palette.borderSubtle,
              opacity: isInControl ? 1 : 0.4,
            },
          ]}
        >
          <RefreshCw size={14} color={palette.fgPrimary} />
        </Pressable>

        <TextInput
          value={urlDraft}
          onChangeText={setUrlDraft}
          editable={isInControl}
          onSubmitEditing={() => void handleNavigate()}
          placeholder="https://…"
          placeholderTextColor={palette.fgMuted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          accessibilityLabel="Remote browser URL"
          style={[
            styles.urlInput,
            {
              color: palette.fgPrimary,
              backgroundColor: palette.surface2,
              borderColor: isInControl ? palette.borderStrong : palette.borderSubtle,
            },
          ]}
        />

        <Pressable
          onPress={() => void handleNavigate()}
          disabled={!isInControl || !urlDraft.trim()}
          accessibilityLabel="Go to URL"
          style={[
            styles.goBtn,
            {
              backgroundColor: isInControl ? palette.accent : palette.surface2,
              opacity: isInControl && urlDraft.trim() ? 1 : 0.45,
            },
          ]}
        >
          <Text
            style={[
              styles.goBtnText,
              { color: isInControl ? palette.accentFg : palette.fgMuted },
            ]}
          >
            Go
          </Text>
        </Pressable>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.scrollBody}
        keyboardShouldPersistTaps="handled"
      >
        {!isOnline ? (
          <View
            style={[
              styles.stateCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <WifiOff size={26} color={palette.danger} />
            <Text style={[styles.stateTitle, { color: palette.fgPrimary }]}>
              Desktop is offline
            </Text>
            <Text style={[styles.stateSub, { color: palette.fgSecondary }]}>
              Remote Browser Live View streams encrypted frames live from your computer and is
              unavailable offline.
            </Text>
          </View>
        ) : isReadOnly ? (
          <View
            style={[
              styles.stateCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <ShieldCheck size={26} color={palette.fgMuted} />
            <Text style={[styles.stateTitle, { color: palette.fgPrimary }]}>
              Read-only pairing
            </Text>
            <Text style={[styles.stateSub, { color: palette.fgSecondary }]}>
              Re-pair this phone with Full control on desktop to open and control a bot&apos;s
              Remote Browser.
            </Text>
          </View>
        ) : (
          <>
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

            {/* Live Encrypted Screencast Viewport */}
            <View
              style={[
                styles.viewportShell,
                {
                  backgroundColor: palette.surface,
                  borderColor: isInControl ? palette.danger : palette.borderStrong,
                },
              ]}
            >
              {opening && !frameUri ? (
                <View style={styles.loadingFrame}>
                  <ActivityIndicator color={palette.danger} size="large" />
                  <Text style={[styles.loadingText, { color: palette.fgSecondary }]}>
                    Starting pure-Rust CDP screencast…
                  </Text>
                </View>
              ) : frameUri ? (
                <Pressable
                  onLayout={handleCanvasLayout}
                  onPress={(e) =>
                    void handleCanvasPress(e.nativeEvent.locationX, e.nativeEvent.locationY)
                  }
                  accessibilityLabel="Remote browser viewport"
                  style={[styles.canvasTouch, { aspectRatio }]}
                >
                  <Image
                    source={{ uri: frameUri }}
                    style={styles.frameImage}
                    resizeMode="contain"
                    fadeDuration={0}
                  />
                  {lastTapVisual ? (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.tapRipple,
                        {
                          left: lastTapVisual.x - 14,
                          top: lastTapVisual.y - 14,
                          borderColor: palette.danger,
                        },
                      ]}
                    />
                  ) : null}
                </Pressable>
              ) : (
                <View style={styles.loadingFrame}>
                  <Globe size={28} color={palette.fgMuted} />
                  <Text style={[styles.loadingText, { color: palette.fgSecondary }]}>
                    Waiting for first encrypted frame…
                  </Text>
                </View>
              )}

              <View
                style={[
                  styles.viewportMeta,
                  { backgroundColor: palette.surface2, borderTopColor: palette.borderSubtle },
                ]}
              >
                <Text style={[styles.metaTitle, { color: palette.fgPrimary }]} numberOfLines={1}>
                  {browserStatus?.currentTitle || browserFrame?.currentTitle || 'Managed Browser'}
                </Text>
                <Text style={[styles.metaSeq, { color: palette.fgMuted }]}>
                  FRAME #{browserFrame?.seq ?? browserStatus?.frameSeq ?? 0}
                </Text>
              </View>
            </View>

            {/* Quick Scroll Controls when In Control */}
            {isInControl ? (
              <View style={styles.scrollControlsRow}>
                <Pressable
                  onPress={() => void handleScroll(-320)}
                  accessibilityLabel="Scroll page up"
                  style={[
                    styles.miniBtn,
                    { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                  ]}
                >
                  <ArrowUp size={14} color={palette.fgPrimary} />
                  <Text style={[styles.miniBtnText, { color: palette.fgPrimary }]}>Scroll Up</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleScroll(320)}
                  accessibilityLabel="Scroll page down"
                  style={[
                    styles.miniBtn,
                    { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                  ]}
                >
                  <ArrowDown size={14} color={palette.fgPrimary} />
                  <Text style={[styles.miniBtnText, { color: palette.fgPrimary }]}>
                    Scroll Down
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {/* Collapsible Mobile Input Bar */}
            {isInControl && keyboardOpen ? (
              <View
                style={[
                  styles.keyboardCard,
                  { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                ]}
              >
                <Text style={[styles.kbLabel, { color: palette.fgMuted }]}>
                  SEND TEXT TO REMOTE PAGE (E2EE · NEVER LOGGED)
                </Text>
                <View style={styles.kbRow}>
                  <TextInput
                    value={textDraft}
                    onChangeText={setTextDraft}
                    placeholder="Type into focused input…"
                    placeholderTextColor={palette.fgMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onSubmitEditing={() => void handleSendText()}
                    accessibilityLabel="Remote browser text input"
                    style={[
                      styles.kbInput,
                      {
                        color: palette.fgPrimary,
                        backgroundColor: palette.surface2,
                        borderColor: palette.borderStrong,
                      },
                    ]}
                  />
                  <Pressable
                    onPress={() => void handleSendText()}
                    disabled={!textDraft}
                    accessibilityLabel="Send text to browser"
                    style={[
                      styles.kbSendBtn,
                      { backgroundColor: palette.accent, opacity: textDraft ? 1 : 0.45 },
                    ]}
                  >
                    <Text style={[styles.kbSendText, { color: palette.accentFg }]}>Send</Text>
                  </Pressable>
                </View>
                <View style={styles.keyChipsRow}>
                  {(
                    [
                      { key: 'Enter', label: 'Enter', icon: CornerDownLeft },
                      { key: 'Backspace', label: 'Back', icon: Delete },
                      { key: 'Tab', label: 'Tab', icon: null },
                      { key: 'Escape', label: 'Esc', icon: null },
                    ] as const
                  ).map((item) => (
                    <Pressable
                      key={item.key}
                      onPress={() => void handlePressKey(item.key)}
                      accessibilityLabel={`Send ${item.key} key`}
                      style={[
                        styles.keyChip,
                        { backgroundColor: palette.surface2, borderColor: palette.borderSubtle },
                      ]}
                    >
                      <Text style={[styles.keyChipText, { color: palette.fgPrimary }]}>
                        {item.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {/* Security Boundary Note */}
            <View style={styles.privacyRow}>
              <ShieldCheck size={13} color={palette.fgMuted} />
              <Text style={[styles.privacyText, { color: palette.fgMuted }]}>
                Cookies, logins, and browser profiles stay strictly on your desktop PC.
              </Text>
            </View>
          </>
        )}
      </ScrollView>

      {/* Bottom Take / Release Control Toolbar */}
      {isOnline && !isReadOnly ? (
        <View
          style={[
            styles.bottomBar,
            {
              paddingBottom: Math.max(12, insets.bottom + 8),
              backgroundColor: palette.surface,
              borderTopColor: palette.borderSubtle,
            },
          ]}
        >
          <Pressable
            onPress={() => void handleToggleControl()}
            disabled={busyAction === 'control' || lockedByOther}
            accessibilityLabel={isInControl ? 'Release Control' : 'Take Control'}
            style={({ pressed }) => [
              styles.controlBtn,
              {
                backgroundColor: isInControl ? palette.accent : palette.danger,
                opacity: busyAction === 'control' || lockedByOther || pressed ? 0.78 : 1,
              },
            ]}
          >
            {busyAction === 'control' ? (
              <ActivityIndicator size="small" color={isInControl ? palette.accentFg : '#FFFFFF'} />
            ) : (
              <Hand size={16} color={isInControl ? palette.accentFg : '#FFFFFF'} />
            )}
            <Text
              style={[
                styles.controlBtnText,
                { color: isInControl ? palette.accentFg : '#FFFFFF' },
              ]}
            >
              {isInControl ? 'Release Control' : 'Take Control'}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setKeyboardOpen((v) => !v)}
            disabled={!isInControl}
            accessibilityLabel="Toggle browser keyboard"
            style={[
              styles.kbToggleBtn,
              {
                backgroundColor: keyboardOpen ? palette.accent : palette.surface2,
                borderColor: keyboardOpen ? palette.accent : palette.borderStrong,
                opacity: isInControl ? 1 : 0.4,
              },
            ]}
          >
            <Keyboard
              size={18}
              color={keyboardOpen ? palette.accentFg : palette.fgPrimary}
            />
          </Pressable>
        </View>
      ) : null}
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
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  modeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  modeText: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  urlBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  navBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  urlInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontFamily: MONO_FONT,
    fontSize: 11.5,
  },
  goBtn: {
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  goBtnText: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    fontWeight: '700',
  },
  scrollBody: {
    padding: 14,
    gap: 12,
  },
  stateCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  stateSub: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  viewportShell: {
    borderWidth: 1.5,
    borderRadius: 16,
    overflow: 'hidden',
  },
  loadingFrame: {
    minHeight: 320,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 20,
  },
  loadingText: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
  },
  canvasTouch: {
    width: '100%',
    maxHeight: 460,
    alignSelf: 'center',
    backgroundColor: '#0B0C0F',
    position: 'relative',
  },
  frameImage: {
    width: '100%',
    height: '100%',
  },
  tapRipple: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    backgroundColor: 'rgba(215, 25, 33, 0.25)',
  },
  viewportMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  metaTitle: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  metaSeq: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
  },
  scrollControlsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  miniBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 9,
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  keyboardCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  kbLabel: {
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  kbRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kbInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  kbSendBtn: {
    borderRadius: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kbSendText: {
    fontSize: 13,
    fontWeight: '700',
  },
  keyChipsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  keyChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 7,
    alignItems: 'center',
  },
  keyChipText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
  },
  privacyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  privacyText: {
    fontSize: 11,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  controlBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 999,
    paddingVertical: 13,
  },
  controlBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  kbToggleBtn: {
    width: 48,
    height: 46,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
