import React, { useEffect, useRef, useState } from 'react';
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
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Camera,
  CheckCircle2,
  Keyboard,
  ShieldCheck,
  Wifi,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  formatPairingCode,
  normalizePairingCode,
  parseMobilePairingUri,
  type MobilePairingUriPayload,
  type MobileRouteKind,
} from '../../shared/mobile-protocol';
import {
  normalizeGatewayWsUrl,
  probeGatewayHealth,
} from '../src/net/gatewayClient';
import { useMobileStore } from '../src/store/mobileStore';
import { MONO_FONT } from '../src/theme/tokens';
import { useNothingTheme } from '../src/theme/useNothingTheme';

const MANUAL_ROUTES: Array<{ kind: MobileRouteKind; label: string; placeholder: string }> = [
  { kind: 'lan', label: 'LAN Wi-Fi', placeholder: '192.168.1.42:48164' },
  { kind: 'tailscale', label: 'Tailscale', placeholder: '100.80.12.34:48164' },
  { kind: 'cloudflare', label: 'Cloudflare', placeholder: 'https://mbots.yourdomain.com' },
  {
    kind: 'relay',
    label: 'E2EE Relay',
    placeholder: 'wss://relay.yourdomain.com/ws/mobile?host=dev-...',
  },
];

export default function PairComputerScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; uri?: string }>();
  const { palette } = useNothingTheme();
  const pairComputer = useMobileStore((s) => s.pairComputer);

  const [mode, setMode] = useState<'qr' | 'manual'>(params.tab === 'manual' ? 'manual' : 'qr');
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState<MobilePairingUriPayload | null>(null);
  const scanLockRef = useRef(false);

  const [routeKind, setRouteKind] = useState<MobileRouteKind>('lan');
  const [hostInput, setHostInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [probedHost, setProbedHost] = useState<{
    hostDisplayName: string;
    fingerprintPrefix: string;
  } | null>(null);
  const [probing, setProbing] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Support deep-link mbots-mobile://1?... passed via route param
  useEffect(() => {
    if (typeof params.uri === 'string' && params.uri.length > 0) {
      const parsed = parseMobilePairingUri(params.uri);
      if (parsed) {
        setScanned(parsed);
        setMode('qr');
        setErrorText(null);
      }
    }
  }, [params.uri]);

  const handleBarcode = ({ data }: { data: string }) => {
    if (scanLockRef.current || scanned) return;
    const parsed = parseMobilePairingUri(data);
    if (!parsed) {
      setErrorText('Not an M Bots pairing QR code. Open Settings → Phone Access on your computer.');
      return;
    }
    scanLockRef.current = true;
    setErrorText(null);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setScanned(parsed);
  };

  const resetScanner = () => {
    scanLockRef.current = false;
    setScanned(null);
    setErrorText(null);
  };

  const handleConfirmQrPair = async () => {
    if (!scanned) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      await pairComputer({
        wsUrl: scanned.wsUrl,
        routeKind: scanned.routeKind,
        pairingCode: scanned.pairingCode,
        expectedFingerprintPrefix: scanned.hostFingerprintPrefix,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace('/(tabs)');
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setErrorText(err instanceof Error ? err.message : 'Pairing failed. Try a fresh code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleProbeHost = async () => {
    setErrorText(null);
    setProbedHost(null);
    setProbing(true);
    try {
      const wsUrl = normalizeGatewayWsUrl(hostInput, routeKind);
      const health = await probeGatewayHealth(wsUrl);
      setProbedHost({
        hostDisplayName: health.hostDisplayName,
        fingerprintPrefix: health.fingerprintPrefix,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not reach host.');
    } finally {
      setProbing(false);
    }
  };

  const handleManualPair = async () => {
    setErrorText(null);
    const cleanCode = normalizePairingCode(codeInput);
    if (cleanCode.length < 8) {
      setErrorText('Enter the full 8-character pairing code shown on M Bots Desktop.');
      return;
    }
    setSubmitting(true);
    try {
      const wsUrl = normalizeGatewayWsUrl(hostInput, routeKind);
      await pairComputer({
        wsUrl,
        routeKind,
        pairingCode: cleanCode,
        expectedFingerprintPrefix: probedHost?.fingerprintPrefix,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace('/(tabs)');
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setErrorText(err instanceof Error ? err.message : 'Pairing failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeRouteMeta = MANUAL_ROUTES.find((r) => r.kind === routeKind) ?? MANUAL_ROUTES[0]!;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 12, borderBottomColor: palette.borderSubtle },
        ]}
      >
        <View>
          <Text style={[styles.eyebrow, { color: palette.fgMuted }]}>END-TO-END ENCRYPTED</Text>
          <Text style={[styles.title, { color: palette.fgPrimary }]}>Pair Computer</Text>
        </View>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Close pairing">
          <X size={22} color={palette.fgPrimary} />
        </Pressable>
      </View>

      {/* Mode Switcher */}
      <View style={styles.modeRow}>
        <Pressable
          onPress={() => {
            setMode('qr');
            setErrorText(null);
          }}
          style={[
            styles.modeBtn,
            {
              backgroundColor: mode === 'qr' ? palette.accent : palette.surface,
              borderColor: mode === 'qr' ? palette.accent : palette.borderSubtle,
            },
          ]}
        >
          <Camera size={15} color={mode === 'qr' ? palette.accentFg : palette.fgSecondary} />
          <Text
            style={[
              styles.modeText,
              { color: mode === 'qr' ? palette.accentFg : palette.fgSecondary },
            ]}
          >
            Scan QR
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            setMode('manual');
            setErrorText(null);
          }}
          style={[
            styles.modeBtn,
            {
              backgroundColor: mode === 'manual' ? palette.accent : palette.surface,
              borderColor: mode === 'manual' ? palette.accent : palette.borderSubtle,
            },
          ]}
        >
          <Keyboard size={15} color={mode === 'manual' ? palette.accentFg : palette.fgSecondary} />
          <Text
            style={[
              styles.modeText,
              { color: mode === 'manual' ? palette.accentFg : palette.fgSecondary },
            ]}
          >
            Manual Code
          </Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 28 }]}
        keyboardShouldPersistTaps="handled"
      >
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

        {mode === 'qr' ? (
          scanned ? (
            /* Explicit Host Fingerprint Confirmation Card (D-M2) */
            <View
              style={[
                styles.confirmCard,
                { backgroundColor: palette.surface, borderColor: palette.borderStrong },
              ]}
            >
              <View style={styles.confirmHeader}>
                <ShieldCheck size={20} color={palette.danger} />
                <Text style={[styles.confirmTitle, { color: palette.fgPrimary }]}>
                  Verify Computer Fingerprint
                </Text>
              </View>
              <Text style={[styles.helperText, { color: palette.fgSecondary }]}>
                Check that the fingerprint prefix below matches Settings → Phone Access on your
                desktop before confirming.
              </Text>

              <View
                style={[
                  styles.fingerprintBox,
                  { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
                ]}
              >
                <Text style={[styles.fpLabel, { color: palette.fgMuted }]}>HOST FINGERPRINT</Text>
                <Text style={[styles.fpValue, { color: palette.fgPrimary }]}>
                  {scanned.hostFingerprintPrefix}…
                </Text>
                <Text style={[styles.fpMeta, { color: palette.fgSecondary }]}>
                  {scanned.hostDisplayName || 'M Bots Desktop'} · {scanned.routeKind.toUpperCase()}
                </Text>
                <Text style={[styles.fpUrl, { color: palette.fgMuted }]} numberOfLines={1}>
                  {scanned.wsUrl}
                </Text>
              </View>

              <Pressable
                onPress={() => void handleConfirmQrPair()}
                disabled={submitting}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: palette.danger, opacity: submitting || pressed ? 0.8 : 1 },
                ]}
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.primaryBtnText}>Confirm & Pair Computer</Text>
                )}
              </Pressable>

              <Pressable
                onPress={resetScanner}
                disabled={submitting}
                style={[styles.secondaryBtn, { borderColor: palette.borderStrong }]}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.fgPrimary }]}>
                  Scan a Different QR Code
                </Text>
              </Pressable>
            </View>
          ) : !permission?.granted ? (
            <View
              style={[
                styles.permCard,
                { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
              ]}
            >
              <Camera size={30} color={palette.fgPrimary} />
              <Text style={[styles.confirmTitle, { color: palette.fgPrimary }]}>
                Allow Camera to Scan QR
              </Text>
              <Text style={[styles.helperText, { color: palette.fgSecondary, textAlign: 'center' }]}>
                M Bots uses the camera strictly to read the single-use pairing QR code on your
                desktop screen.
              </Text>
              <Pressable
                onPress={() => void requestPermission()}
                style={[styles.primaryBtn, { backgroundColor: palette.danger, width: '100%' }]}
              >
                <Text style={styles.primaryBtnText}>Enable Camera</Text>
              </Pressable>
              <Pressable
                onPress={() => setMode('manual')}
                style={[styles.secondaryBtn, { borderColor: palette.borderSubtle, width: '100%' }]}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.fgPrimary }]}>
                  Use Manual Code Instead
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.scannerWrap}>
              <View style={[styles.cameraFrame, { borderColor: palette.borderStrong }]}>
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={handleBarcode}
                />
                <View style={styles.reticle} pointerEvents="none" />
              </View>
              <Text style={[styles.helperText, { color: palette.fgSecondary, textAlign: 'center' }]}>
                Point at the QR code shown in M Bots Desktop → Settings → Phone Access.
              </Text>
            </View>
          )
        ) : (
          /* Manual Pairing Code Form */
          <View
            style={[
              styles.confirmCard,
              { backgroundColor: palette.surface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.fieldLabel, { color: palette.fgMuted }]}>CONNECTION ROUTE</Text>
            <View style={styles.routeRow}>
              {MANUAL_ROUTES.map((r) => {
                const active = r.kind === routeKind;
                return (
                  <Pressable
                    key={r.kind}
                    onPress={() => {
                      setRouteKind(r.kind);
                      setProbedHost(null);
                    }}
                    style={[
                      styles.routeChip,
                      {
                        backgroundColor: active ? palette.accent : palette.surface2,
                        borderColor: active ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.routeChipText,
                        { color: active ? palette.accentFg : palette.fgSecondary },
                      ]}
                    >
                      {r.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.fieldLabel, { color: palette.fgMuted }]}>
              {routeKind === 'relay' ? 'SELF-HOSTED RELAY ENDPOINT' : 'COMPUTER ADDRESS'}
            </Text>
            {routeKind === 'relay' ? (
              <Text style={[styles.helperText, { color: palette.fgSecondary }]}>
                Paste the Relay WebSocket URL from M Bots Desktop → Settings → Phone Access → E2EE
                Relay (or scan the Relay QR code to auto-fill).
              </Text>
            ) : null}
            <View style={styles.probeRow}>
              <TextInput
                value={hostInput}
                onChangeText={(t) => {
                  setHostInput(t);
                  setProbedHost(null);
                }}
                placeholder={activeRouteMeta.placeholder}
                placeholderTextColor={palette.fgMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.input,
                  {
                    flex: 1,
                    color: palette.fgPrimary,
                    backgroundColor: palette.surface2,
                    borderColor: palette.borderStrong,
                  },
                ]}
              />
              <Pressable
                onPress={() => void handleProbeHost()}
                disabled={probing || !hostInput.trim()}
                style={[
                  styles.probeBtn,
                  {
                    backgroundColor: palette.surface2,
                    borderColor: palette.borderStrong,
                    opacity: !hostInput.trim() ? 0.5 : 1,
                  },
                ]}
              >
                {probing ? (
                  <ActivityIndicator size="small" color={palette.fgPrimary} />
                ) : (
                  <Wifi size={16} color={palette.fgPrimary} />
                )}
              </Pressable>
            </View>

            {probedHost ? (
              <View
                style={[
                  styles.probeOk,
                  { backgroundColor: palette.surface2, borderColor: palette.borderStrong },
                ]}
              >
                <CheckCircle2 size={15} color={palette.fgPrimary} />
                <Text style={[styles.probeOkText, { color: palette.fgPrimary }]}>
                  Found {probedHost.hostDisplayName} · FP {probedHost.fingerprintPrefix}…
                </Text>
              </View>
            ) : null}

            <Text style={[styles.fieldLabel, { color: palette.fgMuted }]}>
              8-CHARACTER PAIRING CODE
            </Text>
            <TextInput
              value={codeInput}
              onChangeText={(t) => setCodeInput(formatPairingCode(t))}
              placeholder="XXXX-XXXX"
              placeholderTextColor={palette.fgMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={9}
              style={[
                styles.codeInput,
                {
                  color: palette.fgPrimary,
                  backgroundColor: palette.surface2,
                  borderColor: palette.borderStrong,
                },
              ]}
            />

            <Pressable
              onPress={() => void handleManualPair()}
              disabled={submitting || !hostInput.trim() || normalizePairingCode(codeInput).length < 8}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: palette.danger,
                  opacity:
                    submitting ||
                    pressed ||
                    !hostInput.trim() ||
                    normalizePairingCode(codeInput).length < 8
                      ? 0.65
                      : 1,
                },
              ]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.primaryBtnText}>Connect & Pair</Text>
              )}
            </Pressable>
          </View>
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
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  eyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  title: {
    fontSize: 21,
    fontWeight: '700',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 11,
  },
  modeText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  body: {
    padding: 16,
    gap: 14,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  scannerWrap: {
    gap: 14,
    alignItems: 'center',
  },
  cameraFrame: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reticle: {
    width: 210,
    height: 210,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: '#D71921',
  },
  permCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 22,
    alignItems: 'center',
    gap: 12,
  },
  confirmCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 12,
  },
  confirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  confirmTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  helperText: {
    fontSize: 13,
    lineHeight: 18,
  },
  fingerprintBox: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    gap: 4,
  },
  fpLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  fpValue: {
    fontFamily: MONO_FONT,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  fpMeta: {
    fontSize: 13,
    fontWeight: '600',
  },
  fpUrl: {
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  primaryBtn: {
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  fieldLabel: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.9,
    marginTop: 2,
  },
  routeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  routeChip: {
    minWidth: '46%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  routeChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  probeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontFamily: MONO_FONT,
    fontSize: 13.5,
  },
  probeBtn: {
    borderWidth: 1,
    borderRadius: 12,
    width: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  probeOk: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  probeOkText: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    fontWeight: '700',
  },
  codeInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontFamily: MONO_FONT,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 3,
    textAlign: 'center',
  },
});
