/**
 * Custom date range for the visitor lists (port of the old DateFilterDropdown range modal:
 * day steppers, quick picks, apply). The server takes "YYYY-MM-DD,YYYY-MM-DD" (IST bounds).
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF } from '@/components/ops/theme';
import { PrimaryButton } from './parts';

const DAY = 86400000;
const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

export function DateRangeSheet({
  visible,
  onClose,
  from,
  to,
  onApply,
}: {
  visible: boolean;
  onClose: () => void;
  from: Date;
  to: Date;
  onApply: (from: Date, to: Date) => void;
}) {
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);
  useEffect(() => {
    if (visible) {
      setF(from);
      setT(to);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const quick = (days: number) => {
    const today = new Date();
    if (days === -1) setF(new Date(today.getFullYear(), today.getMonth(), 1));
    else setF(new Date(today.getTime() - days * DAY));
    setT(today);
  };

  return (
    <OpsSheet visible={visible} onClose={onClose} title="Custom dates">
      <Stepper label="From" value={f} onMinus={() => setF(new Date(f.getTime() - DAY))} onPlus={() => setF(new Date(Math.min(f.getTime() + DAY, t.getTime())))} />
      <Stepper label="To" value={t} onMinus={() => setT(new Date(Math.max(t.getTime() - DAY, f.getTime())))} onPlus={() => setT(new Date(t.getTime() + DAY))} />
      <Text style={s.label}>Quick pick</Text>
      <View style={s.wrap}>
        {[
          { label: 'Yesterday', days: 1 },
          { label: 'Last 7 days', days: 7 },
          { label: 'Last 30 days', days: 30 },
          { label: 'This month', days: -1 },
        ].map((q) => (
          <Pressable key={q.label} onPress={() => quick(q.days)} style={s.pill}>
            <Text style={s.pillText}>{q.label}</Text>
          </Pressable>
        ))}
      </View>
      <PrimaryButton
        label="Apply dates"
        onPress={() => {
          onApply(f, t);
          onClose();
        }}
        style={{ marginTop: 18 }}
      />
    </OpsSheet>
  );
}

/** Date preset picker (Today / Yesterday / … / Custom dates). Picking "custom" hands over to DateRangeSheet. */
export function DateOptionsSheet<T extends string>({
  visible,
  onClose,
  options,
  value,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  options: { id: T; label: string }[];
  value: T;
  onPick: (id: T) => void;
}) {
  return (
    <OpsSheet visible={visible} onClose={onClose} title="Dates">
      <View style={s.wrap}>
        {options.map((o) => {
          const on = o.id === value;
          return (
            <Pressable
              key={o.id}
              onPress={() => {
                onPick(o.id);
                onClose();
              }}
              style={[s.pill, { height: 44, paddingHorizontal: 16 }, on && { backgroundColor: OC.navy, borderColor: OC.navy }]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
            >
              <Text style={[s.pillText, on && { color: '#fff' }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </OpsSheet>
  );
}

function Stepper({ label, value, onMinus, onPlus }: { label: string; value: Date; onMinus: () => void; onPlus: () => void }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.label}>{label}</Text>
      <View style={s.row}>
        <Pressable onPress={onMinus} style={s.step} accessibilityLabel={`${label} one day earlier`}>
          <Minus size={18} color={OC.text} />
        </Pressable>
        <View style={s.value}>
          <Text style={s.valueText}>{fmt(value)}</Text>
        </View>
        <Pressable onPress={onPlus} style={s.step} accessibilityLabel={`${label} one day later`}>
          <Plus size={18} color={OC.text} />
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.2, color: OC.textSoft, textTransform: 'uppercase', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  step: { width: 48, height: 48, borderRadius: 16, backgroundColor: '#F1F4F6', alignItems: 'center', justifyContent: 'center' },
  value: { flex: 1, height: 48, borderRadius: 16, borderWidth: 1, borderColor: OC.border, alignItems: 'center', justifyContent: 'center' },
  valueText: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { height: 38, borderRadius: 14, paddingHorizontal: 14, backgroundColor: '#F4F7F8', borderWidth: 1, borderColor: OC.hairline, justifyContent: 'center' },
  pillText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
});
