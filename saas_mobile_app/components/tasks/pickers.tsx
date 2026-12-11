/**
 * Task Manager pickers: date / time fields (native pickers), the "Due by" picker and the date-range chip + sheet.
 *
 *   <DateField label="Start date" value={date} onChange={setDate} min={today} />
 *   <TimeField label="Time" value={time} onChange={setTime} allowClear />
 *   <DuePicker start={date} value={due} onChange={setDue} />
 *   <RangeChip value={range} onChange={setRange} />
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import AppSheet from '@/components/ui/AppSheet';
import { useTaskTheme } from './theme';
import { Pill, TButton } from './ui';
import {
  ALL_TIME_FROM,
  MAX_RANGE_DAYS,
  addDueDays,
  clampRange,
  dateToIso,
  dayLabel,
  daysBetween,
  dueLabel,
  isoToDate,
  localDay,
  rangeForMode,
  rangeLabel,
  rangeMode,
  shiftDay,
  shortDate,
  timeLabel,
  type DateRange,
  type DueValue,
  type RangeMode,
} from './format';

// ---------------------------------------------------------------------------------------------------------------
// Native picker wrapper: dialog on Android, spinner in a sheet on iOS
// ---------------------------------------------------------------------------------------------------------------

function NativePicker({ open, mode, value, onPick, onClose, min, max, title }: {
  open: boolean;
  mode: 'date' | 'time';
  value: Date;
  onPick: (d: Date) => void;
  onClose: () => void;
  min?: Date;
  max?: Date;
  title: string;
}) {
  const [draft, setDraft] = useState<Date>(value);
  const t = useTaskTheme();
  // Start from the current value every time the iOS sheet opens.
  useEffect(() => {
    if (open) setDraft(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (Platform.OS === 'android') {
    if (!open) return null;
    return (
      <DateTimePicker
        value={value}
        mode={mode}
        is24Hour={false}
        minimumDate={min}
        maximumDate={max}
        minuteInterval={mode === 'time' ? 5 : undefined}
        onChange={(e: DateTimePickerEvent, d?: Date) => {
          onClose();
          if (e.type === 'set' && d) onPick(d);
        }}
      />
    );
  }

  return (
    <AppSheet
      visible={open}
      onClose={onClose}
      title={title}
      footer={<TButton label="Done" onPress={() => { onPick(draft); onClose(); }} />}
    >
      <View style={{ alignItems: 'center' }}>
        <DateTimePicker
          value={draft}
          mode={mode}
          display="spinner"
          themeVariant={t.isDark ? 'dark' : 'light'}
          minimumDate={min}
          maximumDate={max}
          minuteInterval={mode === 'time' ? 5 : undefined}
          onChange={(_e: DateTimePickerEvent, d?: Date) => { if (d) setDraft(d); }}
        />
      </View>
    </AppSheet>
  );
}

function FieldButton({ icon, text, onPress, disabled, placeholder }: { icon: keyof typeof Ionicons.glyphMap; text: string; onPress: () => void; disabled?: boolean; placeholder?: boolean }) {
  const t = useTaskTheme();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={[styles.fieldBtn, { backgroundColor: t.inputBg, borderColor: t.colors.border }]}
    >
      <Ionicons name={icon} size={16} color={t.colors.textSecondary} />
      <Text style={[styles.fieldBtnText, { color: placeholder ? t.colors.textTertiary : t.colors.textPrimary }]} numberOfLines={1}>{text}</Text>
    </PressableScale>
  );
}

export function DateField({ label, value, onChange, min, max, disabled, style }: {
  label?: string;
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  style?: object;
}) {
  const t = useTaskTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={[{ flex: 1 }, style]}>
      {label ? <Text style={[styles.label, { color: t.colors.textSecondary }]}>{label}</Text> : null}
      <FieldButton icon="calendar-outline" text={dayLabel(value)} onPress={() => setOpen(true)} disabled={disabled} />
      <NativePicker
        open={open}
        mode="date"
        title={label || 'Pick a date'}
        value={isoToDate(value)}
        min={min ? isoToDate(min) : undefined}
        max={max ? isoToDate(max) : undefined}
        onClose={() => setOpen(false)}
        onPick={(d) => {
          let iso = dateToIso(d);
          if (min && iso < min) iso = min;
          if (max && iso > max) iso = max;
          onChange(iso);
        }}
      />
    </View>
  );
}

/** `value` is 'HH:MM' or '' (none). */
export function TimeField({ label, value, onChange, allowClear, placeholder = 'End of day', style }: {
  label?: string;
  value: string;
  onChange: (hhmm: string) => void;
  allowClear?: boolean;
  placeholder?: string;
  style?: object;
}) {
  const t = useTaskTheme();
  const [open, setOpen] = useState(false);
  const base = new Date();
  if (value) {
    const [h, m] = value.split(':').map(Number);
    base.setHours(h || 0, m || 0, 0, 0);
  } else {
    base.setHours(17, 0, 0, 0);
  }
  return (
    <View style={[{ flex: 1 }, style]}>
      {label ? <Text style={[styles.label, { color: t.colors.textSecondary }]}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ flex: 1 }}>
          <FieldButton icon="time-outline" text={value ? timeLabel(value) : placeholder} placeholder={!value} onPress={() => setOpen(true)} />
        </View>
        {allowClear && value ? (
          <PressableScale onPress={() => onChange('')} accessibilityLabel="Clear the time" style={styles.clearBtn}>
            <Ionicons name="close-circle" size={20} color={t.colors.textTertiary} />
          </PressableScale>
        ) : null}
      </View>
      <NativePicker
        open={open}
        mode="time"
        title={label || 'Pick a time'}
        value={base}
        onClose={() => setOpen(false)}
        onPick={(d) => onChange(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Due picker (web due.tsx DuePicker)
// ---------------------------------------------------------------------------------------------------------------

const QUICK: Array<{ label: string; days: number }> = [
  { label: 'Today', days: 0 },
  { label: 'Tomorrow', days: 1 },
  { label: 'In 2 days', days: 2 },
  { label: 'In a week', days: 7 },
];

export function DuePicker({ start, value, onChange, title = 'Due by' }: { start: string; value: DueValue | null; onChange: (v: DueValue | null) => void; title?: string }) {
  const t = useTaskTheme();
  const [picking, setPicking] = useState(false);
  const quickHit = value ? QUICK.find((q) => addDueDays(start, q.days) === value.date) : undefined;
  const custom = !!value && (picking || !quickHit);
  const span = value ? daysBetween(start, value.date) + 1 : 0;
  return (
    <View style={{ gap: 8 }}>
      <Text style={[styles.label, { color: t.colors.textSecondary, marginBottom: 0 }]}>
        {title} <Text style={{ fontFamily: 'Urbanist-SemiBold', textTransform: 'none', letterSpacing: 0, color: t.colors.textTertiary }}>(optional)</Text>
      </Text>
      <View style={styles.wrap}>
        <Pill label="No deadline" on={!value} onPress={() => { setPicking(false); onChange(null); }} />
        {QUICK.map((q) => (
          <Pill
            key={q.label}
            label={q.label}
            on={!!value && !custom && quickHit === q}
            onPress={() => { setPicking(false); onChange({ date: addDueDays(start, q.days), time: value?.time ?? '' }); }}
          />
        ))}
        <Pill
          label="Pick a date"
          on={custom}
          onPress={() => { setPicking(true); onChange({ date: value?.date ?? addDueDays(start, 1), time: value?.time ?? '' }); }}
        />
      </View>
      {value ? (
        <>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <DateField value={value.date} min={start} max={addDueDays(start, 366)} disabled={!custom} onChange={(d) => onChange({ ...value, date: d })} />
            <TimeField value={value.time} allowClear onChange={(time) => onChange({ ...value, time })} />
          </View>
          <Text style={[styles.hint, { color: value.date < start ? t.danger : t.colors.textTertiary }]}>
            {value.date < start
              ? 'The due date is before the start date.'
              : `${dueLabel({ date: value.date, time: value.time || null })} · ${span === 1 ? 'same day' : `takes ${span} days`}. Leave the time empty for end of day.`}
          </Text>
        </>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Range chip + sheet (web TaskRangeFilter): Today / Yesterday / Last 7 / All time / Custom day / Custom range ≤ 31
// ---------------------------------------------------------------------------------------------------------------

export function RangeChip({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  const t = useTaskTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <PressableScale
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Dates: ${rangeLabel(value)}. Change`}
        style={[styles.rangeChip, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}
      >
        <Ionicons name="calendar-outline" size={15} color={t.colors.textSecondary} />
        <Text style={[styles.rangeChipText, { color: t.colors.textPrimary }]} numberOfLines={1}>{rangeLabel(value)}</Text>
        <Ionicons name="chevron-down" size={14} color={t.colors.textTertiary} />
      </PressableScale>
      <RangeSheet visible={open} value={value} onClose={() => setOpen(false)} onApply={(r) => { onChange(r); setOpen(false); }} />
    </>
  );
}

function RangeSheet({ visible, value, onClose, onApply }: { visible: boolean; value: DateRange; onClose: () => void; onApply: (r: DateRange) => void }) {
  const t = useTaskTheme();
  const today = localDay();
  const [mode, setMode] = useState<RangeMode>(rangeMode(value));
  const [draft, setDraft] = useState<DateRange>(value.from === ALL_TIME_FROM ? { from: today, to: today } : value);

  // Re-seed each time it opens
  const [seenVisible, setSeenVisible] = useState(false);
  if (visible !== seenVisible) {
    setSeenVisible(visible);
    if (visible) {
      setMode(rangeMode(value));
      setDraft(value.from === ALL_TIME_FROM ? { from: today, to: today } : value);
    }
  }

  const options: Array<{ id: RangeMode; label: string; hint: string }> = [
    { id: 'today', label: 'Today', hint: shortDate(today) },
    { id: 'yesterday', label: 'Yesterday', hint: shortDate(shiftDay(today, -1)) },
    { id: 'last7', label: 'Last 7 days', hint: `${shortDate(shiftDay(today, -6))} – ${shortDate(today)}` },
    { id: 'all', label: 'All time', hint: 'Every task' },
    { id: 'day', label: 'Custom day', hint: 'Pick one date' },
    { id: 'range', label: 'Custom range', hint: `Up to ${MAX_RANGE_DAYS} days` },
  ];

  const pick = (id: RangeMode) => {
    if (id === 'day' || id === 'range') {
      setMode(id);
      if (id === 'day') setDraft((d) => ({ from: d.to, to: d.to }));
      return;
    }
    onApply(rangeForMode(id));
  };

  const span = daysBetween(draft.from, draft.to) + 1;
  const tooLong = span > MAX_RANGE_DAYS;

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title="Which days"
      footer={mode === 'day' || mode === 'range' ? (
        <TButton
          label={tooLong ? `At most ${MAX_RANGE_DAYS} days` : 'Show these days'}
          disabled={tooLong || draft.from > draft.to}
          onPress={() => onApply(clampRange(draft))}
        />
      ) : undefined}
    >
      <View style={{ gap: 6 }}>
        {options.map((o) => {
          const on = mode === o.id;
          return (
            <PressableScale
              key={o.id}
              haptic="select"
              onPress={() => pick(o.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.option, { borderColor: on ? t.hue('indigo').border : t.colors.border, backgroundColor: on ? t.hue('indigo').bg : 'transparent' }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionText, { color: t.colors.textPrimary }]}>{o.label}</Text>
                <Text style={[styles.optionHint, { color: t.colors.textTertiary }]}>{o.hint}</Text>
              </View>
              {on ? <Ionicons name="checkmark-circle" size={20} color={t.accent} /> : null}
            </PressableScale>
          );
        })}
        {mode === 'day' ? (
          <DateField label="Day" value={draft.from} max={today} onChange={(d) => setDraft({ from: d, to: d })} style={{ marginTop: 8 }} />
        ) : null}
        {mode === 'range' ? (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <DateField label="From" value={draft.from} max={draft.to} onChange={(d) => setDraft((r) => ({ ...r, from: d }))} />
            <DateField label="To" value={draft.to} min={draft.from} max={today} onChange={(d) => setDraft((r) => ({ ...r, to: d }))} />
          </View>
        ) : null}
        {mode === 'range' ? (
          <Text style={[styles.hint, { color: tooLong ? t.danger : t.colors.textTertiary }]}>
            {span} day{span === 1 ? '' : 's'} chosen{tooLong ? ` · at most ${MAX_RANGE_DAYS}` : ''}
          </Text>
        ) : null}
      </View>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 6 },
  fieldBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 46 },
  fieldBtnText: { fontFamily: 'Urbanist-SemiBold', fontSize: 15, flexShrink: 1 },
  clearBtn: { padding: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  hint: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  rangeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 40, alignSelf: 'flex-start' },
  rangeChipText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  option: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11 },
  optionText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  optionHint: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
});
