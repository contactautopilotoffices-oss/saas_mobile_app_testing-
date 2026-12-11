// @ts-nocheck
/**
 * Small shared pieces for mobile Invoice Control (port of web invoiceUi.tsx). Built on the
 * procurement CatalogUi kit so it looks like the other procurement tabs, light and dark.
 * Nothing here decides permissions: the server returns caps and re-checks every action.
 */
import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Platform, Alert, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { FinanceError } from '@/services/financeApi';
import { friendlyError, isNetworkError } from '@/lib/errors';
import { pickInvoiceFile } from '@/services/invoiceService';
import { usePalette, toneText, ACCENT, DANGER, WARN, SUCCESS, INFO, ui } from '@/components/procurement/CatalogUi';

export { ACCENT, DANGER, WARN, SUCCESS, INFO };

const GREY = '#64748B';
export const TONE_COLOR = { green: SUCCESS, red: DANGER, amber: WARN, blue: INFO, grey: GREY };

/**
 * The server's own sentence, as web shows it (these routes return plain business messages such
 * as "This amount is above your approval limit"). Connection problems and 5xx get the app's
 * friendly wording instead of a raw message.
 */
export function errText(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (isNetworkError(e)) return friendlyError(e, fallback);
  if (e instanceof FinanceError && e.status && e.status < 500 && e.message) return e.message;
  if (e instanceof Error && !(e instanceof FinanceError) && e.message && e.message.length < 200 && !/TypeError|undefined|null is not/i.test(e.message)) return e.message;
  return friendlyError(e, fallback);
}

export function Pill({ tone = 'grey', children }: { tone?: string; children: React.ReactNode }) {
  const p = usePalette();
  const c = TONE_COLOR[tone] || GREY;
  return (
    <View style={[s.pill, { backgroundColor: c + '1A', borderColor: c + '40' }]}>
      <Text style={[s.pillText, { color: toneText(c, p.isDark) }]} numberOfLines={1}>{children}</Text>
    </View>
  );
}

export function ErrorLine({ message }: { message: string | null | undefined }) {
  const p = usePalette();
  if (!message) return null;
  return (
    <View accessibilityRole="alert" style={[s.box, { borderColor: DANGER + '40', backgroundColor: DANGER + '14' }]}>
      <Text style={{ color: toneText(DANGER, p.isDark), fontFamily: 'Urbanist-Regular', fontSize: 13 }}>{message}</Text>
    </View>
  );
}

/** A tinted note box (amber / green / blue / red / grey). */
export function Note({ tone = 'amber', children, bold, style }: any) {
  const p = usePalette();
  const c = TONE_COLOR[tone] || GREY;
  return (
    <View style={[s.box, { borderColor: c + '4D', backgroundColor: c + '14' }, style]}>
      {typeof children === 'string' ? <Text style={{ color: toneText(c, p.isDark), fontFamily: bold ? 'Urbanist-Bold' : 'Urbanist-Regular', fontSize: 12 }}>{children}</Text> : children}
    </View>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  const p = usePalette();
  return <Text style={{ textAlign: 'center', color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 13, paddingVertical: 40, paddingHorizontal: 16 }}>{children}</Text>;
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  const p = usePalette();
  return <Text style={{ textAlign: 'center', color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 13, paddingVertical: 32 }}>{text}</Text>;
}

export function Pager({ page, totalPages, onPage }: { page: number; totalPages: number; onPage: (p: number) => void }) {
  const p = usePalette();
  if (totalPages <= 1) return null;
  return (
    <View style={s.pager}>
      <SmallBtn label="Previous" disabled={page <= 1} onPress={() => onPage(page - 1)} />
      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, marginHorizontal: 10 }}>Page {page} of {totalPages}</Text>
      <SmallBtn label="Next" disabled={page >= totalPages} onPress={() => onPage(page + 1)} />
    </View>
  );
}

/** Ghost button (web btnGhost). */
export function SmallBtn({ label, onPress, disabled, icon, color, style }: any) {
  const p = usePalette();
  const fg = color ? toneText(color, p.isDark) : p.subtext;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.8}
      style={[s.ghost, { borderColor: color ? color + '66' : p.border, opacity: disabled ? 0.5 : 1 }, style]}
    >
      {icon ? <Ionicons name={icon} size={14} color={fg} style={{ marginRight: label ? 6 : 0 }} /> : null}
      {label ? <Text style={{ color: fg, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{label}</Text> : null}
    </TouchableOpacity>
  );
}

/** Text link (web "text-primary hover:underline"). */
export function LinkText({ label, onPress, color = ACCENT, disabled, style }: any) {
  const p = usePalette();
  return (
    <Text onPress={disabled ? undefined : onPress} style={[{ fontFamily: 'Urbanist-Bold', color: toneText(color, p.isDark), fontSize: 12, opacity: disabled ? 0.5 : 1 }, style]}>
      {label}
    </Text>
  );
}

export function Info({ l, v }: { l: string; v: React.ReactNode }) {
  const p = usePalette();
  return (
    <View style={{ width: '50%', paddingRight: 8, marginBottom: 10 }}>
      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>{l}</Text>
      <Text style={{ color: p.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{v ?? '—'}</Text>
    </View>
  );
}

export function SectionTitle({ children, style }: any) {
  const p = usePalette();
  return <Text style={[{ fontFamily: 'Urbanist-Bold', color: p.text, fontSize: 14, marginBottom: 8 }, style]}>{children}</Text>;
}

export function Card({ children, style, onPress }: any) {
  const p = usePalette();
  const Comp = onPress ? TouchableOpacity : View;
  return (
    <Comp onPress={onPress} activeOpacity={0.85} style={[ui.card, { backgroundColor: p.card, borderColor: p.border }, style]}>
      {children}
    </Comp>
  );
}

export function SearchBox({ value, onChangeText, placeholder, onRefresh, loading }: any) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
      <View style={[s.search, { backgroundColor: p.input, borderColor: p.border }]}>
        <Ionicons name="search" size={16} color={p.subtext} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={p.muted}
          style={{ flex: 1, color: p.text, marginLeft: 8, paddingVertical: 0, fontFamily: 'Urbanist-Regular', fontSize: 14 }}
          autoCorrect={false}
          autoCapitalize="none"
        />
      </View>
      {onRefresh ? <SmallBtn icon={loading ? 'hourglass-outline' : 'refresh'} onPress={onRefresh} style={{ marginLeft: 8 }} /> : null}
    </View>
  );
}

/** Optional YYYY-MM-DD date (web <input type="date">). Empty means not set. */
export function DateInput({ label: l, value, onChange, maxDate, optional }: any) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  const toDate = (iso: string) => {
    const [y, m, d] = (iso || '').split('-').map(Number);
    return y ? new Date(y, (m || 1) - 1, d || 1, 12) : new Date();
  };
  const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const shown = value ? toDate(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Choose a date';
  return (
    <View style={{ marginBottom: 12 }}>
      {l ? <Text style={[ui.label, { color: p.subtext }]}>{l}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <TouchableOpacity onPress={() => setOpen((o) => !o)} activeOpacity={0.8} style={[ui.input, { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: p.input, borderColor: p.border }]}>
          <Ionicons name="calendar-outline" size={15} color={p.subtext} />
          <Text style={{ color: value ? p.text : p.muted, marginLeft: 8, fontFamily: 'Urbanist-Regular', fontSize: 14 }}>{shown}</Text>
        </TouchableOpacity>
        {optional && value ? <SmallBtn icon="close" onPress={() => onChange('')} style={{ marginLeft: 8 }} /> : null}
      </View>
      {open && (
        <DateTimePicker
          value={toDate(value)}
          mode="date"
          display={Platform.OS === 'ios' ? 'inline' : 'default'}
          maximumDate={maxDate ? toDate(maxDate) : undefined}
          onChange={(e, d) => {
            if (Platform.OS === 'android') setOpen(false);
            if (e?.type === 'dismissed') return;
            if (d) onChange(toIso(d));
          }}
        />
      )}
      {open && Platform.OS === 'ios' ? <SmallBtn label="Done" onPress={() => setOpen(false)} style={{ alignSelf: 'flex-end', marginTop: 6 }} /> : null}
    </View>
  );
}

/** Ask where the file comes from (web <input type="file" accept="application/pdf,image/jpeg,image/png">). */
export function chooseInvoiceFile(title = 'Attach a file'): Promise<any | null> {
  return new Promise((resolve, reject) => {
    const go = (src) => pickInvoiceFile(src).then(resolve, reject);
    Alert.alert(title, 'PDF, JPEG or PNG.', [
      { text: 'Take a photo', onPress: () => go('camera') },
      { text: 'Choose a photo', onPress: () => go('gallery') },
      { text: 'Choose a PDF or file', onPress: () => go('document') },
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}

/** Yes / no question (web confirm()). */
export function ask(message: string, okText = 'Continue', title = 'Please confirm'): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: okText, onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

export const s = StyleSheet.create({
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start', marginRight: 6, marginBottom: 4 },
  pillText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  box: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 10 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', paddingVertical: 12 },
  ghost: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
