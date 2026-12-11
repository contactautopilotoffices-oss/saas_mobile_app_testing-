/**
 * Small shared controls for the Reports screens: filter chips, action buttons and a
 * date field that opens the native picker (dialog on Android, sheet on iOS).
 */
import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Modal, Platform, StyleSheet, ActivityIndicator, ScrollView } from 'react-native';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Calendar } from 'lucide-react-native';

export const R = {
  brand: '#708F96',
  /** Teal for fills under white text (chips, solid buttons): ~5.5:1 vs ~3.5:1 for brand. */
  brandFill: '#4F6E75',
  gold: '#AA895F',
  green: '#22C55E',
  orange: '#F97316',
  purple: '#A855F7',
  blue: '#3B82F6',
  red: '#EF4444',
};

export function useReportColors(isDark: boolean) {
  return {
    bg: isDark ? '#151B2B' : '#F8FAFC',
    card: isDark ? '#1E2535' : '#FFFFFF',
    border: isDark ? '#2D3748' : '#E2E8F0',
    text: isDark ? '#F8FAFC' : '#1A2332',
    // Light: darker brand teal / slate so small text stays >= 4.5:1 on white and chips
    sub: isDark ? '#708F96' : '#56707A',
    muted: isDark ? '#94A3B8' : '#475569',
    chipBg: isDark ? '#273042' : '#EEF2F5',
  };
}

export function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
      {children}
    </ScrollView>
  );
}

export function Chip({ label, active, onPress, color = R.brandFill, isDark, disabled }: {
  label: string; active: boolean; onPress: () => void; color?: string; isDark: boolean; disabled?: boolean;
}) {
  const c = useReportColors(isDark);
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.7}
      style={[styles.chip, { backgroundColor: active ? color : c.chipBg, opacity: disabled ? 0.5 : 1 }]}
    >
      <Text style={[styles.chipText, { color: active ? '#FFFFFF' : c.muted }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function ActionButton({ label, icon, onPress, busy, disabled, color = R.brandFill, variant = 'solid' }: {
  label: string; icon?: React.ReactNode; onPress: () => void; busy?: boolean; disabled?: boolean;
  color?: string; variant?: 'solid' | 'outline';
}) {
  const solid = variant === 'solid';
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || busy}
      activeOpacity={0.75}
      style={[
        styles.action,
        solid ? { backgroundColor: color } : { borderColor: color, borderWidth: 1 },
        (disabled || busy) && { opacity: 0.5 },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={solid ? '#FFFFFF' : color} /> : icon}
      <Text style={[styles.actionText, { color: solid ? '#FFFFFF' : color }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

function isoToDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}
function dateToIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function ReportDateField({ value, onChange, minDate, maxDate, isDark, placeholder = 'Pick a date' }: {
  value: string; onChange: (iso: string) => void; minDate?: string; maxDate?: string; isDark: boolean; placeholder?: string;
}) {
  const c = useReportColors(isDark);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Date>(() => (value ? isoToDate(value) : new Date()));

  const onAndroid = (event: DateTimePickerEvent, date?: Date) => {
    setOpen(false);
    if (event.type === 'set' && date) onChange(dateToIso(date));
  };

  return (
    <>
      <TouchableOpacity
        onPress={() => { setDraft(value ? isoToDate(value) : new Date()); setOpen(true); }}
        style={[styles.dateChip, { backgroundColor: c.card, borderColor: c.border }]}
        activeOpacity={0.8}
      >
        <Calendar size={14} color={c.sub} />
        <Text style={[styles.dateText, { color: value ? c.text : c.muted }]} numberOfLines={1}>
          {value ? isoToDate(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : placeholder}
        </Text>
      </TouchableOpacity>
      {open && Platform.OS === 'android' && (
        <DateTimePicker
          value={value ? isoToDate(value) : new Date()}
          mode="date"
          minimumDate={minDate ? isoToDate(minDate) : undefined}
          maximumDate={maxDate ? isoToDate(maxDate) : undefined}
          onChange={onAndroid}
        />
      )}
      {Platform.OS === 'ios' && (
        <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
          <View style={styles.overlay}>
            <View style={[styles.sheet, { backgroundColor: c.card }]}>
              <View style={styles.sheetHeader}>
                <TouchableOpacity onPress={() => setOpen(false)}>
                  <Text style={[styles.sheetBtn, { color: c.muted }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => { setOpen(false); onChange(dateToIso(draft)); }}>
                  <Text style={[styles.sheetBtn, { color: R.brand }]}>Done</Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                value={draft}
                mode="date"
                display="inline"
                minimumDate={minDate ? isoToDate(minDate) : undefined}
                maximumDate={maxDate ? isoToDate(maxDate) : undefined}
                onChange={(_, d) => d && setDraft(d)}
              />
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  chipRow: { gap: 8, paddingVertical: 2, paddingRight: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontFamily: 'Poppins-Medium', fontSize: 12 },
  action: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, flexGrow: 1 },
  actionText: { fontFamily: 'Poppins-Medium', fontSize: 12 },
  dateChip: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  dateText: { fontFamily: 'Urbanist-Medium', fontSize: 13, flex: 1 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingBottom: 28 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', padding: 16 },
  sheetBtn: { fontFamily: 'Poppins-Medium', fontSize: 15 },
});
