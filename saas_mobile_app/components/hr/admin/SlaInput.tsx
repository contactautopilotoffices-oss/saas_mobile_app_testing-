/**
 * TAT input in days with a minutes / hours / days unit (web SlaInputCell). Stores fractional days.
 *
 *   <SlaInput label="L1 TAT" days={form.l1_sla_days} onChange={(d) => set({ l1_sla_days: d })} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import { daysToValUnit, valUnitToDays, type TatUnit } from '@/services/hrAdminService';
import { adminStyles } from './adminUi';

const UNITS: { key: TatUnit; label: string }[] = [
  { key: 'mins', label: 'min' },
  { key: 'hours', label: 'hrs' },
  { key: 'days', label: 'days' },
];

/** Typed text → number (decimals allowed in every unit, like web's step="any"; "," accepted as the separator). */
function parseTat(t: string): number {
  const clean = t.trim().replace(',', '.');
  if (!/^\d*\.?\d*$/.test(clean) || clean === '' || clean === '.') return NaN;
  return parseFloat(clean);
}

function textFor(days: number | null | undefined): { text: string; unit: TatUnit } {
  if (days === null || days === undefined || Number.isNaN(Number(days))) return { text: '', unit: 'days' };
  const v = daysToValUnit(days);
  return { text: String(v.val), unit: v.unit };
}

export default function SlaInput({
  label,
  days,
  onChange,
  disabled,
}: {
  label: string;
  days: number | null | undefined;
  onChange: (days: number | null) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  // The raw text is kept while editing (empty, "0", "0." are fine mid-typing); it is only normalised on blur.
  const [text, setText] = useState(() => textFor(days).text);
  const [unit, setUnit] = useState<TatUnit>(() => textFor(days).unit);
  const focusedRef = useRef(false);
  /** Last value this input reported, so the parent echoing it back never rewrites what the user typed. */
  const emittedRef = useRef<number | null | undefined>(days);

  const emit = (t: string, u: TatUnit) => {
    const n = parseTat(t);
    const next = !Number.isNaN(n) && n > 0 ? valUnitToDays(n, u) : null;
    emittedRef.current = next;
    onChange(next);
  };

  // Follow outside changes only (e.g. ticket type switched, form reset) — never while the field is focused,
  // and not for the value we just reported ourselves.
  useEffect(() => {
    if (focusedRef.current) return;
    const own = emittedRef.current;
    if (own === days || (own != null && days != null && Math.abs(Number(own) - Number(days)) < 0.0001)) return;
    const typed = parseTat(text);
    if (!Number.isNaN(typed) && days !== null && days !== undefined && Math.abs(valUnitToDays(typed, unit) - Number(days)) < 0.0001) return;
    const next = textFor(days);
    emittedRef.current = days;
    setText(next.text);
    setUnit(next.unit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const invalid = !(parseTat(text) > 0);

  /** Blur: tidy a valid number ("05" → "5", "0.50" → "0.5"); an empty / zero value stays as typed and shows red. */
  const normalise = () => {
    focusedRef.current = false;
    const n = parseTat(text);
    if (!Number.isNaN(n) && n > 0 && String(n) !== text) setText(String(n));
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      <View style={adminStyles.row}>
        <TextInput
          value={text}
          editable={!disabled}
          onFocus={() => {
            focusedRef.current = true;
          }}
          onBlur={normalise}
          onChangeText={(t) => {
            setText(t);
            emit(t, unit);
          }}
          keyboardType="decimal-pad"
          accessibilityLabel={`${label} value`}
          style={[
            adminStyles.input,
            styles.num,
            { color: colors.textPrimary, borderColor: invalid ? colors.error : colors.border, backgroundColor: colors.background },
          ]}
        />
        <View style={[styles.units, { borderColor: colors.border }]}>
          {UNITS.map((u) => {
            const on = unit === u.key;
            return (
              <PressableScale
                key={u.key}
                haptic="select"
                disabled={disabled}
                onPress={() => {
                  setUnit(u.key);
                  const n = parseTat(text);
                  if (!Number.isNaN(n) && n > 0) emit(text, u.key);
                }}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${label} in ${u.key}`}
                style={[styles.unit, { backgroundColor: on ? colors.primaryFill : 'transparent' }]}
              >
                <Text style={[styles.unitText, { color: on ? '#FFFFFF' : colors.textSecondary }]}>{u.label}</Text>
              </PressableScale>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4, width: '100%' },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  num: { width: 64, textAlign: 'center', paddingHorizontal: 6 },
  units: { flex: 1, flexDirection: 'row', borderWidth: 1, borderRadius: 10, padding: 2, gap: 2 },
  unit: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 36, borderRadius: 8 },
  unitText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
});
