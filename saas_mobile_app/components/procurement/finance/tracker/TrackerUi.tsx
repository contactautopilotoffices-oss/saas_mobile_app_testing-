/**
 * Shared pieces for the Payment Tracker port (web components/accounts/AccountsDashboard.tsx
 * StatusBadge / CriticalBadge / InvoiceAtAlignBadge / PoApprovalLine), plus mobile stand-ins for
 * the web form controls the tracker sheets use: an optional date field (web <input type="date">),
 * a choice field (web <select>), a 1–100 % track (web <input type="range">) and a checkbox row.
 *
 *   const t = useTrackerTheme();
 *   <StatusBadge status="aligned" />
 *   <OptionalDateField label="Payment date" value={date} onChange={setDate} />
 *   <ChoiceField label="Department" value={dept} options={[{ value: '', label: '—' }, ...]} onChange={setDept} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform, TouchableOpacity, PanResponder } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { toast } from '@/lib/toast';
import { usePalette, toneText, Btn } from '@/components/procurement/CatalogUi';
import { payStatusMeta, CRITICAL_META } from '@/services/accounts/roles';

/** Web amber-500/600 and emerald tones used by the tracker warnings. */
export const AMBER = '#D97706';
export const EMERALD = '#10B981';
export const RED = '#DC2626';

export function useTrackerTheme() {
  const { colors, isDark } = useTheme();
  const p = usePalette();
  return {
    ...p,
    isDark,
    primary: colors.primary || '#708F96',
    /** Teal fill that keeps white text readable (Colors.ts PRIMARY_FILL). */
    primaryFill: colors.primaryFill || '#4F6E75',
    surface: colors.surface || p.card,
    elevated: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
  };
}

export const fmtDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

// ---------------------------------------------------------------------------------------------
// Badges (same labels / colours as web)
// ---------------------------------------------------------------------------------------------

export function Pill({ label, color, icon, dot }: { label: string; color: string; icon?: string; dot?: boolean }) {
  const { isDark } = useTrackerTheme();
  const fg = toneText(color, isDark);
  return (
    <View style={[s.pill, { backgroundColor: color + '1A', borderColor: color + '40' }]}>
      {dot ? <View style={[s.dot, { backgroundColor: color }]} /> : null}
      {icon ? <Ionicons name={icon as any} size={11} color={fg} style={{ marginRight: 3 }} /> : null}
      <Text style={[s.pillText, { color: fg }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

/** To Align orange, Aligned yellow, Completed green — tinted pill with a solid dot. */
export function StatusBadge({ status }: { status?: string | null }) {
  const meta = payStatusMeta(status);
  return <Pill label={meta.label} color={meta.color} dot />;
}

/** Criticality is a separate axis from status: red, triangle icon, never a dot. */
export function CriticalBadge() {
  return <Pill label={CRITICAL_META.label} color={CRITICAL_META.color} icon="warning" />;
}

/** Whether the invoice agreed with the PO when this tranche was aligned. */
export function InvoiceAtAlignBadge({ p }: { p: any }) {
  if (p?.invoice_override_reason) {
    const what = (p.invoice_match_at_align ?? 'none').replace(/_/g, ' ');
    return <Pill label={`Invoice ${what === 'none' ? 'missing' : what}`} color="#F59E0B" />;
  }
  if (p?.invoice_match_at_align === 'matched') return <Pill label="Invoice matched" color={EMERALD} />;
  return null;
}

/** The PO's own approval state from Zoho, one short line under the PO number. */
const PO_APPROVAL: Record<string, { label: string; color: string | null }> = {
  pending_approval: { label: 'Awaiting approval', color: '#F59E0B' },
  submitted: { label: 'Awaiting approval', color: '#F59E0B' },
  approved: { label: 'PO approved', color: EMERALD },
  open: { label: 'PO approved', color: EMERALD },
  partially_billed: { label: 'Partly billed', color: null },
  billed: { label: 'Billed', color: null },
  closed: { label: 'Closed', color: null },
  cancelled: { label: 'PO cancelled', color: RED },
  rejected: { label: 'PO rejected', color: RED },
};

export function PoApprovalLine({ status }: { status?: string | null }) {
  const t = useTrackerTheme();
  if (!status) return null;
  const m = PO_APPROVAL[status] ?? { label: status.replace(/_/g, ' '), color: null };
  return (
    <Text style={{ fontFamily: 'Urbanist-SemiBold', fontSize: 11, color: m.color ? toneText(m.color, t.isDark) : t.muted }} numberOfLines={1}>
      {m.label}
    </Text>
  );
}

// ---------------------------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------------------------

export function FieldLabel({ children, style }: any) {
  const t = useTrackerTheme();
  return <Text style={[s.label, { color: t.subtext }, style]}>{children}</Text>;
}

function isoToDate(iso: string): Date {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}
function dateToIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Optional YYYY-MM-DD field (web <input type="date">): empty until picked, clearable. */
export function OptionalDateField({ label, value, onChange, placeholder = 'Pick a date', style }: any) {
  const t = useTrackerTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Date>(() => (value ? isoToDate(value) : new Date()));
  useEffect(() => {
    if (open) setDraft(value ? isoToDate(value) : new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <View style={[{ marginBottom: 12 }, style]}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      <View style={[s.input, s.row, { backgroundColor: t.input, borderColor: t.border }]}>
        <TouchableOpacity style={[s.row, { flex: 1 }]} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={label || placeholder}>
          <Ionicons name="calendar-outline" size={15} color={t.subtext} />
          <Text style={{ marginLeft: 8, fontFamily: 'Urbanist-Regular', fontSize: 14, color: value ? t.text : t.muted }} numberOfLines={1}>
            {value ? fmtDate(value) : placeholder}
          </Text>
        </TouchableOpacity>
        {value ? (
          <TouchableOpacity onPress={() => onChange('')} hitSlop={10} accessibilityLabel="Clear date">
            <Ionicons name="close-circle" size={16} color={t.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {open && Platform.OS === 'android' ? (
        <DateTimePicker
          value={value ? isoToDate(value) : new Date()}
          mode="date"
          onChange={(e, d) => {
            setOpen(false);
            if (e.type === 'set' && d) onChange(dateToIso(d));
          }}
        />
      ) : null}
      {Platform.OS === 'ios' ? (
        <AppSheet
          visible={open}
          onClose={() => setOpen(false)}
          title={label || 'Pick a date'}
          footer={<Btn label="Done" color={t.primaryFill} onPress={() => { onChange(dateToIso(draft)); setOpen(false); }} style={{ flex: 1 }} />}
        >
          <View style={{ alignItems: 'center' }}>
            <DateTimePicker
              value={draft}
              mode="date"
              display="spinner"
              themeVariant={t.isDark ? 'dark' : 'light'}
              onChange={(_e, d) => { if (d) setDraft(d); }}
            />
          </View>
        </AppSheet>
      ) : null}
    </View>
  );
}

export interface ChoiceOption {
  value: string;
  label: string;
  /** Rendered as a section heading above this option (web <optgroup>). */
  group?: string;
}

/** A web <select>: shows the chosen label, opens a sheet of options (with optional groups). */
export function ChoiceField({ label, value, options, onChange, placeholder = '—', title, style }: {
  label?: string;
  value: string;
  options: ChoiceOption[];
  onChange: (v: string) => void;
  placeholder?: string;
  title?: string;
  style?: any;
}) {
  const t = useTrackerTheme();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  let lastGroup: string | undefined;
  return (
    <View style={[{ marginBottom: 12 }, style]}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      <TouchableOpacity
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[s.input, s.row, { backgroundColor: t.input, borderColor: t.border }]}
      >
        <Text style={{ flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14, color: current && current.value !== '' ? t.text : t.muted }} numberOfLines={1}>
          {current ? current.label : value || placeholder}
        </Text>
        <Ionicons name="chevron-down" size={16} color={t.subtext} />
      </TouchableOpacity>
      <AppSheet visible={open} onClose={() => setOpen(false)} title={title || label || 'Choose'} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
        {options.map((o, i) => {
          const heading = o.group && o.group !== lastGroup ? o.group : null;
          lastGroup = o.group;
          const active = o.value === value;
          return (
            <View key={`${o.value}-${i}`}>
              {heading ? <Text style={[s.label, { color: t.subtext, marginTop: 12 }]}>{heading}</Text> : null}
              <PressableScale
                haptic="select"
                onPress={() => { onChange(o.value); setOpen(false); }}
                style={[s.option, { borderColor: active ? t.primary : t.border, backgroundColor: active ? t.primary + '14' : 'transparent' }]}
              >
                <Text style={{ flex: 1, color: t.text, fontFamily: active ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 14 }}>{o.label}</Text>
                {active ? <Ionicons name="checkmark" size={16} color={t.primary} /> : null}
              </PressableScale>
            </View>
          );
        })}
      </AppSheet>
    </View>
  );
}

/** A 1–100 step-1 track (web <input type="range" min=1 max=100>). Tap or drag to set. */
export function PercentTrack({ value, onChange }: { value: number | null; onChange: (p: number) => void }) {
  const t = useTrackerTheme();
  const width = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const last = useRef<number | null>(null);
  const pick = (x: number) => {
    if (!width.current) return;
    const p = Math.min(100, Math.max(1, Math.round((x / width.current) * 100)));
    if (p !== last.current) {
      last.current = p;
      onChangeRef.current(p);
    }
  };
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => { last.current = null; pick(e.nativeEvent.locationX); },
      onPanResponderMove: (e) => pick(e.nativeEvent.locationX),
    }),
  ).current;
  const pct = Math.min(100, Math.max(0, value ?? 0));
  return (
    <View
      {...responder.panHandlers}
      onLayout={(e) => { width.current = e.nativeEvent.layout.width; }}
      style={{ height: 32, justifyContent: 'center' }}
      accessibilityRole="adjustable"
      accessibilityLabel="Tranche of PO value"
      accessibilityValue={{ min: 1, max: 100, now: Math.round(pct) }}
    >
      <View pointerEvents="none" style={[s.track, { backgroundColor: t.border }]}>
        <View style={[s.trackFill, { width: `${pct}%`, backgroundColor: t.primary }]} />
      </View>
      <View pointerEvents="none" style={[s.thumb, { left: `${pct}%`, borderColor: t.primary, backgroundColor: t.sheet }]} />
    </View>
  );
}

export function CheckRow({ checked, onToggle, title, subtitle, style }: any) {
  const t = useTrackerTheme();
  return (
    <PressableScale haptic="select" onPress={onToggle} style={[s.checkRow, { borderColor: t.border }, style]} accessibilityRole="checkbox" accessibilityState={{ checked }}>
      <View style={[s.box, { borderColor: checked ? t.primaryFill : t.border, backgroundColor: checked ? t.primaryFill : 'transparent' }]}>
        {checked ? <Ionicons name="checkmark" size={12} color="#FFF" /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{title}</Text>
        {subtitle ? <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 1 }}>{subtitle}</Text> : null}
      </View>
    </PressableScale>
  );
}

/** Label / value line of the grey summary box at the top of the web modals. */
export function SummaryRow({ label, value, valueColor, bold }: any) {
  const t = useTrackerTheme();
  return (
    <View style={[s.row, { justifyContent: 'space-between', marginTop: 4 }]}>
      <Text style={{ color: t.muted, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>{label}</Text>
      <Text style={{ color: valueColor || t.text, fontFamily: bold ? 'Urbanist-Bold' : 'Urbanist-SemiBold', fontSize: 13, flexShrink: 1, textAlign: 'right', marginLeft: 12 }} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

export function SummaryBox({ children, style }: any) {
  const t = useTrackerTheme();
  return <View style={[{ backgroundColor: t.input, borderRadius: 12, padding: 12, marginBottom: 14 }, style]}>{children}</View>;
}

/** Amber warning box used by the Align / Mark-paid sheets. */
export function WarnBox({ children, style }: any) {
  const t = useTrackerTheme();
  return (
    <View style={[{ borderWidth: 2, borderColor: '#FBBF2499', backgroundColor: t.isDark ? 'rgba(245,158,11,0.10)' : '#FFFBEB', borderRadius: 12, padding: 12, marginBottom: 14 }, style]}>
      {children}
    </View>
  );
}

export function useWarnText() {
  const t = useTrackerTheme();
  return { strong: t.isDark ? '#FDE68A' : '#78350F', soft: t.isDark ? '#FCD34D' : '#92400E' };
}

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

/** Write a CSV to the cache and open the share sheet (web: a Blob download). */
export async function shareCsv(content: string, fileName: string) {
  const uri = `${FileSystem.cacheDirectory}${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.UTF8 });
  await shareLocalFile(uri, 'text/csv', fileName);
}

export async function shareLocalFile(uri: string, mimeType: string, title: string) {
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType, dialogTitle: title, UTI: mimeType === 'application/pdf' ? 'com.adobe.pdf' : mimeType === 'text/csv' ? 'public.comma-separated-values-text' : undefined });
  } else {
    toast.success('Saved', `Saved as ${title}`);
  }
}

/**
 * Minimal RFC 4180 CSV → objects keyed by the header row (web Papa.parse with
 * header: true, skipEmptyLines: true). Quoted fields, escaped quotes and CRLF are handled.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const src = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => !(r.length === 1 && r[0] === ''));
  if (!nonEmpty.length) return [];
  const header = nonEmpty[0];
  return nonEmpty.slice(1).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, idx) => { if (idx < r.length) o[h] = r[idx]; });
    return o;
  });
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  pillText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 5 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, marginBottom: 6, textTransform: 'uppercase' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, minHeight: 44 },
  option: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, marginTop: 8 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  trackFill: { height: 6 },
  thumb: { position: 'absolute', width: 20, height: 20, borderRadius: 10, borderWidth: 3, marginLeft: -10, top: 6 },
  checkRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12, gap: 10 },
  box: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
