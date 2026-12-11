/**
 * Page frame for the Petty Cash screens (Figma 07 01–05): light Ops canvas, round back button, uppercase kicker
 * ("PETTY CASH"), large title with an optional round action on the right ("…" / search), scrolling content and an
 * optional bottom action bar (Figma 02 "Send back | Approve allocation", 03 "Save draft | Submit request",
 * 04 "Save expense"). Renders inside LightThemeScope so shared sheets/pickers (useTheme) stay light.
 *
 *   <PcPage kicker="PETTY CASH" title="Request" right={{ icon: 'ellipsis-horizontal', label: 'More', onPress }} footer={<PcBottomBar>…</PcBottomBar>}>
 *     …
 *   </PcPage>
 */
import React from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, StatusBar, KeyboardAvoidingView, Platform, type RefreshControlProps } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { LightThemeScope } from '@/context/ThemeContext';
import { OC, OF, shadowCard } from '@/components/ops/theme';

type RightAction = { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; badge?: number };

export default function PcPage({
  kicker,
  title,
  right,
  onBack,
  backIcon = 'chevron-back',
  banner,
  footer,
  refreshControl,
  overlay,
  children,
}: {
  kicker?: string;
  title: string;
  right?: RightAction | null;
  onBack?: () => void;
  backIcon?: keyof typeof Ionicons.glyphMap;
  banner?: React.ReactNode;
  footer?: React.ReactNode;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  /** Floating content above the page (e.g. <PcToast/>, Figma 05). */
  overlay?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const back = onBack || (() => (router.canGoBack() ? router.back() : router.replace('/' as any)));
  return (
    <LightThemeScope>
      <View style={{ flex: 1, backgroundColor: OC.bg }}>
        <StatusBar barStyle="dark-content" />
        <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={{ paddingTop: insets.top + 10, paddingHorizontal: 20, paddingBottom: footer ? 28 : insets.bottom + 40 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            refreshControl={refreshControl}
          >
            {banner}
            <Pressable onPress={back} style={s.round} accessibilityRole="button" accessibilityLabel="Back" hitSlop={6}>
              <Ionicons name={backIcon} size={22} color={OC.text} />
            </Pressable>
            <View style={s.titleRow}>
              <View style={{ flex: 1 }}>
                {kicker ? (
                  <Text style={s.kicker} numberOfLines={1}>
                    {kicker}
                  </Text>
                ) : null}
                <Text style={s.title} numberOfLines={2}>
                  {title}
                </Text>
              </View>
              {right ? (
                <Pressable onPress={right.onPress} style={s.round} accessibilityRole="button" accessibilityLabel={right.label} hitSlop={6}>
                  <Ionicons name={right.icon} size={22} color={OC.text} />
                  {right.badge ? (
                    <View style={s.badge}>
                      <Text style={s.badgeText}>{right.badge > 99 ? '99+' : right.badge}</Text>
                    </View>
                  ) : null}
                </Pressable>
              ) : null}
            </View>
            {children}
          </ScrollView>
          {footer ? <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 10) + 6 }]}>{footer}</View> : null}
        </KeyboardAvoidingView>
        {overlay}
      </View>
    </LightThemeScope>
  );
}

/** Navy toast at the top (Figma 05 "✓ Allocation approved · ₹3,400"). Hides itself after 3.5 s. */
export function PcToast({ message, onDone }: { message: string | null; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  React.useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDone, 3500);
    return () => clearTimeout(t);
  }, [message, onDone]);
  if (!message) return null;
  return (
    <Pressable onPress={onDone} style={[s.toast, { top: insets.top + 8 }]} accessibilityRole="alert" accessibilityLabel={message}>
      <Ionicons name="checkmark" size={22} color="#fff" />
      <Text style={s.toastText} numberOfLines={2}>
        {message}
      </Text>
    </Pressable>
  );
}

/** Two-button bottom bar: ghost (grey) on the left, navy primary on the right (Figma 02 / 03). */
export function PcBottomBar({ children }: { children: React.ReactNode }) {
  return <View style={s.bar}>{children}</View>;
}

export function PcBarButton({
  label,
  onPress,
  tone = 'primary',
  disabled,
  busy,
  flex = 1,
  icon,
  accessibilityLabel,
}: {
  label?: string;
  onPress: () => void;
  tone?: 'primary' | 'ghost' | 'danger' | 'success';
  disabled?: boolean;
  busy?: boolean;
  flex?: number;
  icon?: keyof typeof Ionicons.glyphMap;
  accessibilityLabel?: string;
}) {
  const bg = tone === 'primary' ? OC.navy : tone === 'danger' ? '#FDECEC' : tone === 'success' ? OC.success : '#EEF2F4';
  const fg = tone === 'primary' || tone === 'success' ? '#fff' : tone === 'danger' ? OC.errorText : OC.text;
  const square = !label;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={{ disabled: !!(disabled || busy) }}
      style={({ pressed }) => [
        s.barBtn,
        square ? { width: 58, flex: 0 } : { flex },
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 },
      ]}
    >
      {busy ? null : icon ? <Ionicons name={icon} size={20} color={fg} /> : null}
      {label ? (
        <Text style={[s.barText, { color: fg }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {busy ? 'Working…' : label}
        </Text>
      ) : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  titleRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 18, marginBottom: 18, gap: 12 },
  kicker: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: '#8A9BB0', textTransform: 'uppercase', marginBottom: 2 },
  title: { fontFamily: OF.display, fontSize: 30, lineHeight: 38, color: OC.text },
  badge: { position: 'absolute', top: -3, right: -3, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: OC.warning, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: OC.bg },
  badgeText: { fontFamily: OF.display, fontSize: 11, color: '#fff' },
  toast: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: OC.navy, borderRadius: 22, paddingHorizontal: 18, paddingVertical: 16, ...shadowCard },
  toastText: { flex: 1, fontFamily: OF.display, fontSize: 15, color: '#fff' },
  footer: { backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: OC.hairline, paddingHorizontal: 16, paddingTop: 12 },
  bar: { flexDirection: 'row', gap: 12 },
  barBtn: { height: 56, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12 },
  barText: { fontFamily: OF.display, fontSize: 16 },
});
