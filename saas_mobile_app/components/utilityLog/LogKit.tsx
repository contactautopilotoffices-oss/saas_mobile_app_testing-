/**
 * Shared pieces of the Figma "05 Electricity" and "06 Diesel and DG" screens (light Ops design):
 * eyebrow + big title header, round icon buttons, navy alert banner (05-01 / 05-04), amber warning
 * (06-04, non-blocking per owner swap), step bars + number keypad (06-02 / 06-03), sticky two-button
 * footer (05-03 / 06-05), navy toast (06-06) and a reading-date sheet that never allows a future date
 * (web: reading date max = today). Built on components/ops/theme tokens; nothing here talks to the server.
 */
import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Calendar } from 'react-native-calendars';
import { ChevronLeft, Check, Delete } from 'lucide-react-native';
import { OC, OF, shadowCard, shadowFloat } from '@/components/ops/theme';
import { OpsSheet } from '@/components/ops/Sheets';
import { haptics } from '@/lib/haptics';

export const LK = {
  eyebrow: '#8B9BB0',
  navy: OC.navy,
  ghost: '#EEF2F5',
  track: '#E6ECEF',
  barIdle: '#CBD8DC',
  amberBg: '#FFF7E6',
  amberBorder: '#FDE3A7',
  amberText: '#92400E',
};

type Icon = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export function RoundBtn({ icon: I, onPress, label, disabled }: { icon: Icon; onPress?: () => void; label: string; disabled?: boolean }) {
  return (
    <Pressable
      onPress={() => {
        haptics.tap();
        onPress?.();
      }}
      disabled={disabled}
      style={({ pressed }) => [s.round, pressed && { opacity: 0.75 }, disabled && { opacity: 0.4 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
    >
      <I size={21} color={OC.text} strokeWidth={2} />
    </Pressable>
  );
}

/** "TOWER A · TODAY" eyebrow, big title and round buttons on the right (05-01, 05-05, 06-01). */
export function PageHead({ eyebrow, title, right }: { eyebrow: string; title: string; right?: React.ReactNode }) {
  return (
    <View style={s.headRow}>
      <View style={{ flex: 1, paddingRight: 8 }}>
        <Text style={s.eyebrow} numberOfLines={1}>
          {eyebrow}
        </Text>
        <Text style={s.title} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
          {title}
        </Text>
      </View>
      {right ? <View style={{ flexDirection: 'row', gap: 10, paddingTop: 10 }}>{right}</View> : null}
    </View>
  );
}

/** Back button, eyebrow ("ELECTRICITY · STEP 2 OF 2") and title of a flow step (05-03, 06-02, 06-05). */
export function FlowHead({ eyebrow, title, onBack, onEyebrow }: { eyebrow: string; title: string; onBack: () => void; onEyebrow?: () => void }) {
  return (
    <View style={{ marginBottom: 18 }}>
      <RoundBtn icon={ChevronLeft} onPress={onBack} label="Back" />
      <Pressable onPress={onEyebrow} disabled={!onEyebrow} hitSlop={8} accessibilityRole={onEyebrow ? 'button' : undefined}>
        <Text style={[s.eyebrow, { marginTop: 16 }, onEyebrow && { textDecorationLine: 'underline' }]}>{eyebrow}</Text>
      </Pressable>
      <Text style={s.title} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
        {title}
      </Text>
    </View>
  );
}

export function Eyebrow({ children, right, onRight }: { children: React.ReactNode; right?: string; onRight?: () => void }) {
  return (
    <View style={s.secRow}>
      <Text style={s.eyebrow}>{children}</Text>
      {right ? (
        <Pressable onPress={onRight} hitSlop={8} accessibilityRole="button">
          <Text style={s.secRight}>{right}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Navy single-line alert with "!" and a text action (05-01 "not logged today", 05-04 "Fix ›"). */
export function NavyBanner({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return (
    <Pressable onPress={onAction} disabled={!onAction} style={({ pressed }) => [s.banner, pressed && { opacity: 0.9 }]} accessibilityRole={onAction ? 'button' : 'alert'}>
      <View style={s.bang}>
        <Text style={s.bangText}>!</Text>
      </View>
      <Text style={s.bannerText} numberOfLines={3}>
        {text}
      </Text>
      {action ? <Text style={s.bannerAction}>{action} ›</Text> : null}
    </Pressable>
  );
}

/** Amber, non-blocking warning (owner swap: over capacity warns, never blocks). */
export function AmberNote({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return (
    <View style={s.amber} accessibilityRole="alert">
      <View style={[s.bang, { backgroundColor: '#F59E0B' }]}>
        <Text style={[s.bangText, { color: '#fff' }]}>!</Text>
      </View>
      <Text style={s.amberText}>{text}</Text>
      {action ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <Text style={[s.bannerAction, { color: LK.amberText }]}>{action} ›</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Four (n) progress bars: done = navy, current = brand, rest = grey (06-02 / 06-03). */
export function StepBars({ total, current }: { total: number; current: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginBottom: 26 }}>
      {Array.from({ length: total }).map((_, i) => (
        <View key={i} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: i < current ? LK.navy : i === current ? OC.primary : LK.track }} />
      ))}
    </View>
  );
}

/** Big centred value with a small unit (06-02 "2,106.5 h"). */
export function BigEntry({ label, value, unit, placeholder }: { label: string; value: string; unit: string; placeholder?: string }) {
  const shown = value === '' ? placeholder ?? '0' : value;
  return (
    <View style={{ alignItems: 'center', marginBottom: 22 }}>
      <Text style={s.entryLabel}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 6 }}>
        <Text style={[s.entryValue, value === '' && { color: '#C5CED8' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
          {shown}
        </Text>
        <Text style={s.entryUnit}>{unit}</Text>
      </View>
    </View>
  );
}

/** Adds thousands separators to a typed number while keeping the decimals the user typed. */
export function groupTyped(raw: string): string {
  if (raw === '') return '';
  const [int, dec] = raw.split('.');
  const grouped = (int || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dec !== undefined ? `${grouped}.${dec}` : grouped;
}

/** 3x4 keypad (06-02): digits, decimal point, backspace. Keeps at most one '.' and 3 decimals. */
export function Keypad({ value, onChange, allowDecimal = true }: { value: string; onChange: (v: string) => void; allowDecimal?: boolean }) {
  const press = (k: string) => {
    haptics.select();
    if (k === 'del') return onChange(value.slice(0, -1));
    if (k === '.') {
      if (!allowDecimal || value.includes('.')) return;
      return onChange(value === '' ? '0.' : `${value}.`);
    }
    const dec = value.split('.')[1];
    if (dec !== undefined && dec.length >= 3) return;
    if (value === '0') return onChange(k);
    if (value.replace('.', '').length >= 12) return;
    onChange(value + k);
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
  return (
    <View style={s.pad}>
      {keys.map((k) => (
        <Pressable
          key={k}
          onPress={() => press(k)}
          onLongPress={k === 'del' ? () => onChange('') : undefined}
          style={({ pressed }) => [s.key, pressed && { backgroundColor: '#E9EEF1' }, k === '.' && !allowDecimal && { opacity: 0.3 }]}
          accessibilityRole="button"
          accessibilityLabel={k === 'del' ? 'Delete digit' : k === '.' ? 'Decimal point' : k}
        >
          {k === 'del' ? <Delete size={26} color={OC.text} strokeWidth={2.2} /> : <Text style={s.keyText}>{k}</Text>}
        </Pressable>
      ))}
    </View>
  );
}

/** Sticky footer with a ghost and a navy button (05-03 Retake / Save entry, 06-02 Back / Next field). */
export function FooterBar({
  ghost,
  onGhost,
  primary,
  onPrimary,
  primaryDisabled,
  busy,
  primaryIcon: PI,
}: {
  ghost?: string;
  onGhost?: () => void;
  primary: string;
  onPrimary: () => void;
  primaryDisabled?: boolean;
  busy?: boolean;
  primaryIcon?: Icon;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 14) + 4 }]}>
      {ghost ? (
        <Pressable onPress={onGhost} disabled={busy} style={({ pressed }) => [s.btn, s.btnGhost, pressed && { opacity: 0.8 }]} accessibilityRole="button">
          <Text style={[s.btnText, { color: OC.text }]}>{ghost}</Text>
        </Pressable>
      ) : null}
      <Pressable
        onPress={onPrimary}
        disabled={primaryDisabled || busy}
        style={({ pressed }) => [s.btn, s.btnDark, ghost ? { flex: 1.4 } : null, (primaryDisabled || busy) && { opacity: 0.38 }, pressed && { opacity: 0.85 }]}
        accessibilityRole="button"
        accessibilityState={{ disabled: !!(primaryDisabled || busy) }}
      >
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {PI ? <PI size={20} color="#fff" /> : null}
            <Text style={[s.btnText, { color: '#fff' }]}>{primary}</Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

/** Navy toast with a tick that slides in at the top and hides itself (06-06). */
export function NavyToast({ message, onDone }: { message: string | null; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => done.current(), 3200);
    return () => clearTimeout(t);
  }, [message]);
  if (!message) return null;
  return (
    <Animated.View entering={FadeInUp.springify().damping(18)} exiting={FadeOutUp.duration(180)} style={[s.toast, { top: insets.top + 8 }]} pointerEvents="none">
      <Check size={20} color="#fff" strokeWidth={2.4} />
      <Text style={s.toastText} numberOfLines={2}>
        {message}
      </Text>
    </Animated.View>
  );
}

/** Reading date picker: no future dates (web input max = today). */
export function DateSheet({ visible, value, max, onPick, onClose, title = 'Reading date' }: { visible: boolean; value: string; max: string; onPick: (ymd: string) => void; onClose: () => void; title?: string }) {
  return (
    <OpsSheet visible={visible} onClose={onClose} title={title}>
      <Calendar
        current={value}
        maxDate={max}
        onDayPress={(d: { dateString: string }) => {
          if (d.dateString > max) return;
          haptics.select();
          onPick(d.dateString);
        }}
        markedDates={{ [value]: { selected: true, selectedColor: LK.navy } }}
        theme={{
          todayTextColor: OC.primaryDark,
          arrowColor: OC.text,
          textDayFontFamily: OF.body,
          textMonthFontFamily: OF.display,
          textDayHeaderFontFamily: OF.body,
          textDisabledColor: '#CBD5E1',
          dayTextColor: OC.text,
          monthTextColor: OC.text,
        }}
        enableSwipeMonths
      />
    </OpsSheet>
  );
}

/** White card with rows split by hairlines (05-03 review card, 06-05 check list). */
export function WhiteCard({ children, style }: { children: React.ReactNode; style?: any }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Hair() {
  return <View style={{ height: 1, backgroundColor: OC.hairline }} />;
}

/** "Opening reading (Auto) …… 48,210 kWh" row (05-03). */
export function ValueRow({ label, sub, value, muted, strong, onPress, underline }: { label: string; sub?: string; value: string; muted?: boolean; strong?: boolean; onPress?: () => void; underline?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={s.valueRow} accessibilityRole={onPress ? 'button' : undefined}>
      <View style={{ flex: 1, paddingRight: 10 }}>
        <Text style={[s.valueLabel, muted && { color: OC.textMuted }]}>{label}</Text>
        {sub ? <Text style={s.valueSub}>{sub}</Text> : null}
      </View>
      <Text
        style={[s.valueText, muted && { color: '#8EA2B5' }, strong && { fontSize: 24 }, underline && { textDecorationLine: 'underline' }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
      >
        {value}
      </Text>
    </Pressable>
  );
}

/** One tappable row of an action sheet. */
export function SheetAction({ icon: I, label, sub, onPress, danger }: { icon: Icon; label: string; sub?: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.sheetRow, pressed && { backgroundColor: '#F4F7F8' }]} accessibilityRole="button">
      <View style={[s.sheetIcon, danger && { backgroundColor: '#FDECEC' }]}>
        <I size={18} color={danger ? OC.error : OC.primaryDark} />
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={[s.sheetLabel, danger && { color: OC.errorText }]}>{label}</Text>
        {sub ? <Text style={s.sheetSub}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

export const fmtNum = (n: number | null | undefined, dp = 0) =>
  n == null || isNaN(Number(n)) ? '—' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp });

/** Up to `max` decimals, no trailing zeros: 2104 → "2,104", 2104.5 → "2,104.5". */
export const fmtFlex = (n: number | null | undefined, max = 2) =>
  n == null || isNaN(Number(n)) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: max });

export const fmtDay = (ymd: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  ymd ? new Date(`${ymd.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', opts) : '—';

export const fmtTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }) : '';

/** "Amit Sharma" → "Amit S." (05-01 "Logged 8:30 AM by Amit S."). */
export const shortName = (full?: string | null) => {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
};

const s = StyleSheet.create({
  round: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 20 },
  eyebrow: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: LK.eyebrow, textTransform: 'uppercase' },
  title: { fontFamily: OF.display, fontSize: 30, lineHeight: 38, color: OC.text, marginTop: 4, letterSpacing: -0.4 },
  secRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6, marginBottom: -2, paddingHorizontal: 4 },
  secRight: { fontFamily: OF.display, fontSize: 15, color: OC.primaryDark },
  banner: { flexDirection: 'row', alignItems: 'center', backgroundColor: LK.navy, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 15 },
  bang: { width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  bangText: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  bannerText: { flex: 1, fontFamily: OF.body, fontSize: 15, lineHeight: 19, color: '#fff', marginLeft: 12 },
  bannerAction: { fontFamily: OF.display, fontSize: 14, color: 'rgba(255,255,255,0.78)', marginLeft: 10 },
  amber: { flexDirection: 'row', alignItems: 'center', backgroundColor: LK.amberBg, borderWidth: 1, borderColor: LK.amberBorder, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12 },
  amberText: { flex: 1, fontFamily: OF.body, fontSize: 14, lineHeight: 18, color: LK.amberText, marginLeft: 10 },
  entryLabel: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
  entryValue: { fontFamily: OF.display, fontSize: 50, lineHeight: 60, color: OC.text, letterSpacing: -1, maxWidth: '86%' },
  entryUnit: { fontFamily: OF.display, fontSize: 18, color: '#9AAABB', marginLeft: 6, marginBottom: 10 },
  pad: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  key: { width: '31.8%', height: 58, borderRadius: 18, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  keyText: { fontFamily: OF.displayMedium, fontSize: 24, color: OC.text },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: OC.hairline },
  btn: { flex: 1, height: 54, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: LK.ghost },
  btnDark: { backgroundColor: LK.navy },
  btnText: { fontFamily: OF.display, fontSize: 16 },
  toast: { position: 'absolute', left: 16, right: 16, zIndex: 50, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: LK.navy, borderRadius: 22, paddingHorizontal: 18, paddingVertical: 15, ...shadowFloat },
  toastText: { flex: 1, fontFamily: OF.body, fontSize: 15, color: '#fff' },
  card: { backgroundColor: '#fff', borderRadius: 24, ...shadowCard },
  valueRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16 },
  valueLabel: { fontFamily: OF.body, fontSize: 15, color: OC.text },
  valueSub: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5', marginTop: 2 },
  valueText: { fontFamily: OF.display, fontSize: 20, color: OC.text, maxWidth: '62%', textAlign: 'right' },
  sheetRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 6, borderRadius: 14 },
  sheetIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#EEF2F4', alignItems: 'center', justifyContent: 'center' },
  sheetLabel: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  sheetSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
});

export const ios = Platform.OS === 'ios';
