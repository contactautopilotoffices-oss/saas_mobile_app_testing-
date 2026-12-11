// @ts-nocheck
/**
 * Small shared UI pieces for the procurement Manage Items / Monthly Feedback / Settings tabs.
 * Colours follow app/property/[propertyId]/procurement/index.tsx (accent #708F96).
 */
import React from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import { friendlyError } from '@/lib/errors';

export const ACCENT = '#708F96';
export const DANGER = '#F43F5E';
export const WARN = '#F59E0B';
export const SUCCESS = '#10B981';
export const INFO = '#3B82F6';

/**
 * Status / accent colours are tuned for dark backgrounds. When one of them is used as TEXT
 * (or an outline label) on a light surface it needs a darker shade to stay readable
 * (>= 4.5:1 on white). Dark mode keeps the original colour.
 */
const LIGHT_TEXT_TONES: Record<string, string> = {
  '#7CB9A8': '#4A6168',
  '#708F96': '#4A6168',
  '#10B981': '#047857',
  '#22C55E': '#15803D',
  '#F59E0B': '#B45309',
  '#F43F5E': '#BE123C',
  '#EF4444': '#DC2626',
  '#3B82F6': '#1D4ED8',
  '#0EA5E9': '#0369A1',
  '#06B6D4': '#0E7490',
  '#007AFF': '#0062CC',
  '#8B5CF6': '#6D28D9',
  '#64748B': '#475569',
  '#94A3B8': '#64748B',
  '#6B7280': '#4B5563',
};

export function toneText(color: string, isDark: boolean): string {
  if (isDark || !color) return color;
  return LIGHT_TEXT_TONES[String(color).toUpperCase()] || color;
}

export function usePalette() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  return {
    isDark,
    text: isDark ? '#FFFFFF' : '#0F172A',
    subtext: isDark ? '#94A3B8' : '#64748B',
    muted: isDark ? '#64748B' : '#6B7280',
    card: isDark ? 'rgba(30,41,59,0.5)' : '#FFFFFF',
    border: isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0',
    input: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
    sheet: isDark ? '#0F172A' : '#FFFFFF',
    backdrop: 'rgba(0,0,0,0.55)',
  };
}

export function Chip({ label, active, onPress, color = ACCENT, disabled, icon, small }: any) {
  const p = usePalette();
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.8}
      style={[
        ui.chip,
        small && { paddingVertical: 5, paddingHorizontal: 10 },
        {
          backgroundColor: active ? color : p.input,
          borderColor: active ? color : p.border,
          opacity: disabled ? 0.6 : 1,
        },
      ]}
    >
      {icon ? <Ionicons name={icon} size={12} color={active ? '#FFF' : p.subtext} style={{ marginRight: 4 }} /> : null}
      <Text style={[ui.chipText, { color: active ? '#FFF' : p.subtext }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function Field({ label, hint, style, multiline, ...props }: any) {
  const p = usePalette();
  return (
    <View style={[{ marginBottom: 12 }, style]}>
      {label ? <Text style={[ui.label, { color: p.subtext }]}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={p.muted}
        multiline={multiline}
        style={[
          ui.input,
          { backgroundColor: p.input, borderColor: p.border, color: p.text },
          multiline && { minHeight: 80, textAlignVertical: 'top' },
        ]}
        {...props}
      />
      {hint ? <Text style={[ui.hint, { color: p.muted }]}>{hint}</Text> : null}
    </View>
  );
}

export function Btn({ label, onPress, color = ACCENT, outline, disabled, loading, icon, style }: any) {
  const p = usePalette();
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.85}
      style={[
        ui.btn,
        outline
          ? { backgroundColor: 'transparent', borderWidth: 1, borderColor: color }
          : { backgroundColor: color },
        (disabled || loading) && { opacity: 0.55 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={outline ? toneText(color, p.isDark) : '#FFF'} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={15} color={outline ? toneText(color, p.isDark) : '#FFF'} style={{ marginRight: 6 }} /> : null}
          <Text style={[ui.btnText, { color: outline ? toneText(color, p.isDark) : '#FFF' }]}>{label}</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

/**
 * Bottom-sheet style modal with a title bar and scrollable body. Built on the shared
 * AppSheet: backdrop fades, Android back closes, the footer pads the bottom safe area
 * and the last content stays on screen while the sheet slides out.
 */
export function Sheet({ visible, title, subtitle, onClose, children, footer, scroll = true, onClosed }: any) {
  return (
    <AppSheet
      visible={!!visible}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      scrollable={scroll}
      height={scroll ? undefined : '92%'}
      onClosed={onClosed}
      contentContainerStyle={scroll ? { paddingHorizontal: 16, paddingBottom: 32 } : undefined}
      footer={footer ? <View style={ui.sheetFooterRow}>{footer}</View> : undefined}
    >
      {children}
    </AppSheet>
  );
}

export function Banner({ text, kind = 'error', onClose }: any) {
  const { isDark } = usePalette();
  if (!text) return null;
  // Server error strings can be technical; show a friendly sentence instead.
  const shown = kind === 'error' ? friendlyError(text, 'Something went wrong. Please try again.') : text;
  const color = kind === 'success' ? SUCCESS : kind === 'warn' ? WARN : DANGER;
  const fg = toneText(color, isDark);
  return (
    <View style={[ui.banner, { borderColor: color, backgroundColor: color + '1A' }]}>
      <Ionicons
        name={kind === 'success' ? 'checkmark-circle' : 'alert-circle'}
        size={16}
        color={fg}
        style={{ marginRight: 8 }}
      />
      <Text style={{ color: fg, flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 12 }}>{shown}</Text>
      {onClose ? (
        <IconButton icon="close" size={16} color={fg} accessibilityLabel="Dismiss" onPress={onClose} style={{ minWidth: 32, minHeight: 32 }} />
      ) : null}
    </View>
  );
}

export const ui = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    marginRight: 8,
    marginBottom: 8,
  },
  chipText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, marginBottom: 6, textTransform: 'uppercase' },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  btnText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  sheetFooterRow: { flexDirection: 'row', gap: 10 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 10 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 12, letterSpacing: 1, textTransform: 'uppercase' },
});
