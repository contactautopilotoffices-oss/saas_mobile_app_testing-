/**
 * Shared form pickers (UX plan / owner 2026-11-21: "check where dropdowns are needed").
 *
 *   <SelectField …/>  input-looking field with ▾ that opens a bottom sheet: search (> 7 options),
 *                     ticks for multi-select, "Use “…”" to add a new value (allowCustom).
 *   <DateField …/>    tap to pick a date with the phone's calendar; stores "YYYY-MM-DD" (or "DD/MM/YYYY")
 *                     exactly like the typed field it replaces, so save code does not change.
 *   UNIT_OPTIONS      common units for material / stock forms.
 */
import React, { useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { Calendar, Check, ChevronDown, Search, X } from 'lucide-react-native';
import { haptics } from '@/lib/haptics';
import Tap from '@/components/ui/Tap';
import { OC, OF, OR } from './theme';

export const UNIT_OPTIONS = ['Nos', 'Pcs', 'Box', 'Pack', 'Set', 'Pair', 'Roll', 'Kg', 'g', 'Litre', 'ml', 'Metre', 'Ft', 'Sq ft', 'Bottle', 'Can', 'Bag', 'Dozen', 'Sheet', 'Ream'];
export const unitOptions = (extra?: string | null) =>
  // Case-insensitive: a saved "pcs" must not show next to "Pcs" (2026-12-01).
  [...(extra && extra.trim() && !UNIT_OPTIONS.some((u) => u.toLowerCase() === extra.trim().toLowerCase()) ? [extra.trim()] : []), ...UNIT_OPTIONS].map((u) => ({ value: u, label: u }));

/* ------------------------------------------------------------------ dropdown (select sheet) */

export type SelectOption = { value: string; label: string; sub?: string };

/**
 * A field that looks like an input with a ▾ and opens a bottom sheet (only as tall as its content):
 * search when there are more than 7 options, ticks for multi-select, and "Use “…”" to add a new
 * value when `allowCustom` (category, area label…). Used wherever a long list replaces chips.
 */
export function SelectField({
  label,
  value,
  values,
  options,
  onChange,
  onChangeMulti,
  placeholder = 'Choose',
  emptyLabel,
  allowCustom,
  searchPlaceholder,
  customSub,
  title,
  style,
}: {
  label?: string;
  value?: string;
  values?: string[];
  options: SelectOption[];
  onChange?: (v: string) => void;
  onChangeMulti?: (v: string[]) => void;
  placeholder?: string;
  /** Multi-select: what an empty selection means, e.g. "Everyone". Shown as the first row. */
  emptyLabel?: string;
  allowCustom?: boolean;
  /** Placeholder of the search box, e.g. "Type any unit…" so people see they can type their own. */
  searchPlaceholder?: string;
  /** Second line of the "Use “…”" row. */
  customSub?: string;
  title?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const multi = !!onChangeMulti;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState<string[]>(values ?? []);
  const insets = useSafeAreaInsets();
  const byVal = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const vals = values ?? [];

  const shown = multi
    ? vals.length === 0
      ? emptyLabel ?? placeholder
      : vals.length <= 2
      ? vals.map(byVal).join(', ')
      : `${byVal(vals[0])}, ${byVal(vals[1])} +${vals.length - 2}`
    : value
    ? byVal(value)
    : placeholder;
  const isPlaceholder = multi ? vals.length === 0 && !emptyLabel : !value;

  const query = q.trim().toLowerCase();
  const list = query ? options.filter((o) => o.label.toLowerCase().includes(query) || (o.sub ?? '').toLowerCase().includes(query)) : options;
  const canAdd = !!allowCustom && !!q.trim() && !options.some((o) => o.label.toLowerCase() === query);

  const openSheet = () => {
    haptics.tap();
    setDraft(vals);
    setQ('');
    setOpen(true);
  };
  const pick = (v: string) => {
    haptics.select();
    if (multi) setDraft((d) => (d.includes(v) ? d.filter((x) => x !== v) : [...d, v]));
    else {
      onChange?.(v);
      setOpen(false);
    }
  };
  const done = () => {
    onChangeMulti?.(draft);
    setOpen(false);
  };
  const close = () => (multi ? done() : setOpen(false));

  return (
    <>
      {label ? <Text style={m.label}>{label}</Text> : null}
      <Tap scaleTo={0.985} onPress={openSheet} style={[m.select, style]} accessibilityRole="button" accessibilityLabel={`${label ?? title ?? 'Choose'}: ${shown}`}>
        <Text style={[m.selectText, isPlaceholder && { color: OC.textSoft }]} numberOfLines={1}>
          {shown}
        </Text>
        {multi && vals.length > 0 ? (
          <View style={m.selectCount}>
            <Text style={m.selectCountText}>{vals.length}</Text>
          </View>
        ) : null}
        <ChevronDown size={18} color={OC.textMuted} />
      </Tap>

      <Modal visible={open} transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
        <Pressable style={m.sheetBackdrop} onPress={close} />
        {/* 'padding' on Android too (2026-12-01): edge-to-edge windows do not resize for the keyboard, so typing a new
            value (e.g. a unit) hid the whole sheet behind it. Same rule as components/ops/Sheets OpsSheet. */}
        <KeyboardAvoidingView behavior="padding" style={m.sheetWrap} pointerEvents="box-none">
          <Animated.View entering={SlideInDown.duration(240)} style={[m.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
            <View style={m.sheetHandle} />
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
              <Text style={[m.sectionTitle, { flex: 1 }]}>{title ?? label ?? 'Choose'}</Text>
              {multi ? (
                <Tap onPress={done} style={m.sheetDone} accessibilityLabel="Done">
                  <Text style={m.sheetDoneText}>Done{draft.length ? ` (${draft.length})` : ''}</Text>
                </Tap>
              ) : null}
            </View>
            {options.length > 7 || allowCustom ? (
              <View style={m.sheetSearch}>
                <Search size={16} color={OC.textSoft} />
                <TextInput
                  value={q}
                  onChangeText={setQ}
                  placeholder={searchPlaceholder || (allowCustom ? 'Search or type a new one' : 'Search')}
                  placeholderTextColor={OC.textSoft}
                  style={{ flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text, paddingVertical: 0 }}
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (canAdd) pick(q.trim());
                  }}
                />
                {q ? (
                  <Pressable onPress={() => setQ('')} hitSlop={10} accessibilityLabel="Clear search">
                    <X size={15} color={OC.textSoft} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            <FlatList
              data={list}
              keyExtractor={(o) => o.value}
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: 420 }}
              ListHeaderComponent={
                <>
                  {multi && emptyLabel && !query ? <SelectRow label={emptyLabel} sub="Nobody picked" on={draft.length === 0} multi onPress={() => setDraft([])} /> : null}
                  {canAdd ? <SelectRow label={`Use “${q.trim()}”`} sub={customSub || 'Add as a new one'} on={false} onPress={() => pick(q.trim())} add /> : null}
                </>
              }
              ListEmptyComponent={!canAdd ? <Text style={[m.cardMeta, { textAlign: 'center', paddingVertical: 18 }]}>Nothing matches “{q.trim()}”</Text> : null}
              renderItem={({ item }) => <SelectRow label={item.label} sub={item.sub} on={multi ? draft.includes(item.value) : item.value === value} multi={multi} onPress={() => pick(item.value)} />}
            />
          </Animated.View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

function SelectRow({ label, sub, on, multi, onPress, add }: { label: string; sub?: string; on: boolean; multi?: boolean; onPress: () => void; add?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [m.selRow, pressed && { backgroundColor: OC.bg }]} accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={{ checked: on }}>
      {multi ? (
        <View style={[m.toggleBox, { width: 22, height: 22, borderRadius: 7 }, on ? { backgroundColor: OC.navy, borderColor: OC.navy } : { borderColor: OC.textSoft }]}>{on ? <Check size={14} color="#fff" strokeWidth={3} /> : null}</View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={[m.selLabel, add && { color: OC.navy }]} numberOfLines={1}>
          {label}
        </Text>
        {sub ? (
          <Text style={m.cardMeta} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {!multi && on ? <Check size={18} color={OC.navy} strokeWidth={2.6} /> : null}
    </Pressable>
  );
}


/* ------------------------------------------------------------------ date field */

const pad2 = (n: number) => String(n).padStart(2, '0');
function parse(v: string | null | undefined, format: 'iso' | 'dmy'): Date | null {
  const t = (v || '').trim();
  const m1 = format === 'dmy' ? /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t) : /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (!m1) return null;
  const [y, mo, d] = format === 'dmy' ? [m1[3], m1[2], m1[1]] : [m1[1], m1[2], m1[3]];
  const dt = new Date(Number(y), Number(mo) - 1, Number(d), 12);
  return isNaN(dt.getTime()) ? null : dt;
}
function out(d: Date, format: 'iso' | 'dmy') {
  return format === 'dmy' ? `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}` : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Pretty label for a stored date ("Sat, 21 Nov 2026"), or '' when the value is not a date. */
export function niceDate(value?: string | null, format: 'iso' | 'dmy' = 'iso') {
  const d = parse(value, format);
  return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

/**
 * Headless date picker for any field look: `const pick = useDatePick({ value, onChange });`
 * then `onPress={pick.show}` on your own row and render `{pick.element}` once.
 */
export function useDatePick({ value, onChange, format = 'iso', minDate, maxDate }: { value?: string | null; onChange: (v: string) => void; format?: 'iso' | 'dmy'; minDate?: string; maxDate?: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Date>(() => parse(value, format) ?? new Date());
  const min = minDate ? parse(minDate, 'iso') ?? undefined : undefined;
  const max = maxDate ? parse(maxDate, 'iso') ?? undefined : undefined;
  const show = () => {
    haptics.tap();
    setDraft(parse(value, format) ?? new Date());
    setOpen(true);
  };
  const element = (
    <>
      {open && Platform.OS === 'android' ? (
        <DateTimePicker
          value={draft}
          mode="date"
          minimumDate={min}
          maximumDate={max}
          onChange={(e, d) => {
            setOpen(false);
            if (e.type === 'set' && d) onChange(out(d, format));
          }}
        />
      ) : null}
      {Platform.OS === 'ios' ? (
        <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
          <Pressable style={m.sheetBackdrop} onPress={() => setOpen(false)} />
          <View style={[m.sheet, { position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: 34 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 }}>
              <Pressable onPress={() => setOpen(false)}>
                <Text style={[m.sheetBtn, { color: OC.textMuted }]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setOpen(false);
                  onChange(out(draft, format));
                }}
              >
                <Text style={[m.sheetBtn, { color: OC.navy }]}>Done</Text>
              </Pressable>
            </View>
            <DateTimePicker value={draft} mode="date" display="inline" minimumDate={min} maximumDate={max} onChange={(_e, d) => d && setDraft(d)} themeVariant="light" />
          </View>
        </Modal>
      ) : null}
    </>
  );
  return { show, element, nice: niceDate(value, format), valid: !!parse(value, format) };
}

export function DateField({
  label,
  value,
  onChange,
  placeholder = 'Pick a date',
  format = 'iso',
  minDate,
  maxDate,
  clearable = true,
  style,
}: {
  label?: string;
  value?: string | null;
  onChange: (v: string) => void;
  placeholder?: string;
  format?: 'iso' | 'dmy';
  minDate?: string;
  maxDate?: string;
  clearable?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const pick = useDatePick({ value, onChange, format, minDate, maxDate });
  const shown = pick.nice || value || placeholder;
  return (
    <>
      {label ? <Text style={m.label}>{label}</Text> : null}
      <Tap scaleTo={0.985} onPress={pick.show} style={[m.select, style]} accessibilityRole="button" accessibilityLabel={`${label ?? 'Date'}: ${pick.nice || 'not set'}`}>
        <Calendar size={16} color={pick.valid ? OC.navy : OC.textSoft} />
        <Text style={[m.selectText, !value && { color: OC.textSoft }]} numberOfLines={1}>
          {shown}
        </Text>
        {clearable && value ? (
          <Pressable onPress={() => onChange('')} hitSlop={10} accessibilityLabel="Clear date">
            <X size={15} color={OC.textSoft} />
          </Pressable>
        ) : (
          <ChevronDown size={18} color={OC.textMuted} />
        )}
      </Tap>
      {pick.element}
    </>
  );
}

const m = StyleSheet.create({
  label: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: OC.textMuted, marginBottom: 7, marginTop: 4 },
  select: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderRadius: OR.md, backgroundColor: '#F7F9FA', borderWidth: 1, borderColor: OC.border, paddingHorizontal: 14, marginBottom: 12 },
  selectText: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text },
  selectCount: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  selectCountText: { fontFamily: OF.display, fontSize: 11, color: '#fff' },
  sheetBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(13,48,54,0.32)' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end' },
  sheet: { backgroundColor: OC.card, borderTopLeftRadius: OR.xl, borderTopRightRadius: OR.xl, paddingHorizontal: 16, paddingTop: 8 },
  sheetHandle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: OC.border, marginBottom: 12 },
  sheetDone: { height: 36, paddingHorizontal: 16, borderRadius: OR.pill, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  sheetDoneText: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  sheetBtn: { fontFamily: OF.display, fontSize: 15 },
  sheetSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 14, borderRadius: OR.md, backgroundColor: '#F7F9FA', borderWidth: 1, borderColor: OC.border, marginBottom: 6 },
  selRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: OC.hairline },
  selLabel: { fontFamily: OF.body, fontSize: 15, color: OC.text },
  sectionTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  cardMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  toggleBox: { width: 17, height: 17, borderRadius: 5, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
