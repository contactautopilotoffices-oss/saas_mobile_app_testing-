/**
 * Live camera for Move Stock: rounded corner-bracket frame, a scan line that sweeps
 * on the UI thread (Reanimated), a torch toggle and the "Scan multiple items
 * continuously" pill. Scanning stops while `active` is false (review screen).
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Linking, LayoutChangeEvent } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withSequence,
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
} from 'react-native-reanimated';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import type { MoveStockTokens } from './moveStockTheme';

export const BARCODE_TYPES: BarcodeType[] = [
  'qr', 'code128', 'code39', 'code93', 'ean13', 'ean8', 'upc_a', 'upc_e',
  'aztec', 'datamatrix', 'pdf417', 'codabar', 'itf14',
];

interface Props {
  t: MoveStockTokens;
  active: boolean;
  onScanned: (data: string) => void;
  /** Lookup in flight. */
  busy: boolean;
  /** Height covered by the scanned-items panel; the frame centres above it. */
  bottomInset: number;
  /** Short confirmation in the pill after a scan ("Coffee Premix added"). */
  flash: { text: string; kind: 'ok' | 'error' } | null;
}

const CORNER = 34;

export default function ScanCameraView({ t, active, onScanned, busy, bottomInset, flash }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const visibleH = Math.max(0, size.h - bottomInset);
  const frame = Math.max(160, Math.min(size.w * 0.72, visibleH - 150, 300));
  const frameTop = Math.max(64, (visibleH - frame) / 2 - 10);

  const sweep = useSharedValue(0);
  useEffect(() => {
    if (active && permission?.granted) {
      sweep.value = 0;
      sweep.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 1700, easing: Easing.inOut(Easing.quad) }),
          withTiming(0, { duration: 1700, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      );
    } else {
      cancelAnimation(sweep);
    }
    return () => cancelAnimation(sweep);
  }, [active, permission?.granted, sweep]);

  // Torch off when leaving the camera.
  useEffect(() => {
    if (!active) setTorch(false);
  }, [active]);

  const lineStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: 10 + sweep.value * (frame - 20) }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== size.w || height !== size.h) setSize({ w: width, h: height });
  };

  if (!permission) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: t.background }]}>
        <ActivityIndicator color={t.accent} />
      </View>
    );
  }

  if (!permission.granted) {
    const blocked = permission.canAskAgain === false;
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: t.background, padding: 32 }]}>
        <View style={[styles.permIcon, { backgroundColor: t.accentSoft }]}>
          <Ionicons name="camera-outline" size={34} color={t.accent} />
        </View>
        <Text style={[styles.permTitle, { color: t.text }]}>Camera access needed</Text>
        <Text style={[styles.permText, { color: t.subtext }]}>
          {blocked
            ? 'Camera access is turned off for this app. Turn it on in Settings, or use Photo / Manual.'
            : 'Allow the camera to scan item QR codes and barcodes.'}
        </Text>
        <PressableScale
          onPress={() => (blocked ? Linking.openSettings() : requestPermission())}
          style={[styles.permBtn, { backgroundColor: t.accent }]}
        >
          <Text style={[styles.permBtnText, { color: t.onAccent }]}>{blocked ? 'Open Settings' : 'Allow Camera'}</Text>
        </PressableScale>
      </View>
    );
  }

  const pillText = flash?.text ?? 'Scan multiple items continuously';
  const pillIcon: keyof typeof Ionicons.glyphMap =
    flash?.kind === 'ok' ? 'checkmark-circle' : flash?.kind === 'error' ? 'alert-circle' : 'scan-outline';
  const pillIconColor = flash?.kind === 'ok' ? t.success : flash?.kind === 'error' ? t.danger : t.cameraText;

  return (
    <View style={[styles.fill, { backgroundColor: t.cameraBg }]} onLayout={onLayout}>
      <CameraView
        style={StyleSheet.absoluteFill}
        active={active}
        enableTorch={torch}
        onBarcodeScanned={active ? ({ data }) => onScanned(data) : undefined}
        barcodeScannerSettings={{ barcodeTypes: BARCODE_TYPES }}
      />

      {size.w > 0 && (
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          {/* Frame */}
          <View
            pointerEvents="none"
            style={[styles.frame, { width: frame, height: frame, top: frameTop, left: (size.w - frame) / 2 }]}
          >
            <View style={[styles.corner, styles.tl, { borderColor: t.accent, shadowColor: t.accent }]} />
            <View style={[styles.corner, styles.tr, { borderColor: t.accent, shadowColor: t.accent }]} />
            <View style={[styles.corner, styles.bl, { borderColor: t.accent, shadowColor: t.accent }]} />
            <View style={[styles.corner, styles.br, { borderColor: t.accent, shadowColor: t.accent }]} />
            <Animated.View
              style={[styles.line, { backgroundColor: t.accent, shadowColor: t.accent }, lineStyle]}
            />
            {busy && (
              <View style={[styles.busy, { backgroundColor: t.cameraScrim }]}>
                <ActivityIndicator size="large" color={t.cameraText} />
              </View>
            )}
          </View>

          {/* Torch */}
          <IconButton
            accessibilityLabel={torch ? 'Turn torch off' : 'Turn torch on'}
            onPress={() => setTorch(v => !v)}
            style={[styles.torch, { backgroundColor: torch ? t.accent : t.cameraScrim }]}
          >
            <Ionicons name={torch ? 'flashlight' : 'flashlight-outline'} size={20} color={t.cameraText} />
          </IconButton>

          {/* Pill */}
          <View
            pointerEvents="none"
            style={[styles.pillWrap, { top: Math.min(frameTop + frame + 22, Math.max(frameTop + frame + 8, visibleH - 58)) }]}
          >
            <Animated.View
              key={pillText}
              entering={FadeIn.duration(160)}
              exiting={FadeOut.duration(120)}
              style={[styles.pill, { backgroundColor: t.cameraScrim }]}
            >
              <Ionicons name={pillIcon} size={18} color={pillIconColor} />
              <Text style={[styles.pillText, { color: t.cameraText }]} numberOfLines={1}>{pillText}</Text>
            </Animated.View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  permIcon: { width: 72, height: 72, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  permTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, textAlign: 'center' },
  permText: { fontFamily: 'Urbanist-Regular', fontSize: 14, textAlign: 'center', marginTop: 6, lineHeight: 20 },
  permBtn: { marginTop: 20, paddingHorizontal: 28, paddingVertical: 13, borderRadius: 14 },
  permBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },

  frame: { position: 'absolute' },
  corner: {
    position: 'absolute',
    width: CORNER,
    height: CORNER,
    borderWidth: 4,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 8,
  },
  tl: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 18 },
  tr: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 18 },
  bl: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 18 },
  br: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 18 },
  line: {
    position: 'absolute',
    left: -14,
    right: -14,
    top: 0,
    height: 2,
    borderRadius: 1,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 10,
    elevation: 6,
  },
  busy: { ...StyleSheet.absoluteFill, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  torch: { position: 'absolute', top: 14, right: 14, width: 46, height: 46, borderRadius: 23 },
  pillWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 24,
    maxWidth: '100%',
  },
  pillText: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, flexShrink: 1 },
});
