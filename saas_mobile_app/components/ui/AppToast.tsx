/**
 * AppToast — themed host for react-native-toast-message.
 *
 * Mount ONE at the app root (done in app/_layout.tsx). It renders the four
 * kinds used by lib/toast.ts — success | error | info | warning — as a themed
 * card, and also styles any direct `Toast.show({ type, text1, text2 })` call.
 *
 * Above modals:
 *   - iOS: the root host is wrapped in react-native-screens' FullWindowOverlay,
 *     so it draws above native <Modal>s.
 *   - Android: a <Modal> is its own window, so render <AppToast /> inside the
 *     modal too (AppSheet already does). The library always uses the most
 *     recently mounted host, and falls back to the root one when it unmounts.
 *
 * Usage:
 *   <AppToast />                      // root (already mounted)
 *   <Modal ...>{...}<AppToast /></Modal>   // only for raw Modals on Android
 *   // then just call toast.success('Saved') from '@/lib/toast'
 */
import React from 'react';
import { View, Text, StyleSheet, Platform, Pressable } from 'react-native';
import Toast, { ToastConfig, ToastConfigParams } from 'react-native-toast-message';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { useTheme } from '@/context';

type Kind = 'success' | 'error' | 'info' | 'warning';

const ICONS: Record<Kind, keyof typeof Ionicons.glyphMap> = {
  success: 'checkmark-circle',
  error: 'alert-circle',
  info: 'information-circle',
  warning: 'warning',
};

function ThemedToast({ kind, text1, text2 }: { kind: Kind; text1?: string; text2?: string }) {
  const { colors, isDark } = useTheme();
  const accent =
    kind === 'success' ? colors.success
    : kind === 'error' ? colors.error
    : kind === 'warning' ? colors.warning
    : colors.info;

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.card,
        {
          backgroundColor: isDark ? '#1E1E22' : '#FFFFFF',
          borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
          shadowOpacity: isDark ? 0.4 : 0.12,
        },
      ]}
    >
      <View style={[styles.iconWrap, { backgroundColor: accent + '22' }]}>
        <Ionicons name={ICONS[kind]} size={20} color={accent} />
      </View>
      <View style={styles.textWrap}>
        {!!text1 && (
          <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={2}>
            {text1}
          </Text>
        )}
        {!!text2 && (
          <Text style={[styles.message, { color: colors.textSecondary }]} numberOfLines={3}>
            {text2}
          </Text>
        )}
      </View>
    </View>
  );
}

/** "Deleted · Undo" (audit 2026-11-20): the action runs only after the toast closes. */
function UndoToast({ text1, onUndo }: { text1?: string; onUndo?: () => void }) {
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.card, styles.undoCard]}>
      <Text style={styles.undoText} numberOfLines={2}>{text1}</Text>
      <Pressable onPress={onUndo} hitSlop={10} style={styles.undoBtn} accessibilityRole="button" accessibilityLabel="Undo">
        <Text style={styles.undoBtnText}>Undo</Text>
      </Pressable>
    </View>
  );
}

const render = (kind: Kind) => (p: ToastConfigParams<any>) =>
  <ThemedToast kind={kind} text1={p.text1} text2={p.text2} />;

export const toastConfig: ToastConfig = {
  success: render('success'),
  error: render('error'),
  info: render('info'),
  warning: render('warning'),
  undo: (p: ToastConfigParams<any>) => <UndoToast text1={p.text1} onUndo={p.props?.onUndo} />,
};

export function AppToast({ overlay = false }: { overlay?: boolean }) {
  const insets = useSafeAreaInsets();
  const host = (
    <Toast
      config={toastConfig}
      topOffset={Math.max(insets.top, 12) + 8}
      // Bottom, above the floating bottom bar (audit 2026-11-20): top toasts covered the header
      // and the connection pill.
      bottomOffset={Math.max(insets.bottom, 10) + 100}
    />
  );
  if (overlay && Platform.OS === 'ios') {
    return <FullWindowOverlay>{host}</FullWindowOverlay>;
  }
  return host;
}

export default AppToast;

const styles = StyleSheet.create({
  card: {
    width: '92%',
    maxWidth: 440,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 18,
    elevation: 6,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  undoCard: { backgroundColor: '#1D4E56', borderColor: 'transparent', paddingVertical: 14, shadowOpacity: 0.2 },
  undoText: { flex: 1, fontSize: 14, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
  undoBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.16)' },
  undoBtnText: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: '#FFFFFF' },
  title: { fontSize: 14, fontFamily: 'Urbanist-Bold', letterSpacing: 0.1 },
  message: { fontSize: 13, fontFamily: 'Urbanist-Medium', marginTop: 2, lineHeight: 18 },
});
