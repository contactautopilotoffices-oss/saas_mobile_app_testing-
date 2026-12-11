/**
 * Meter multiplier settings (CT / PT ratios and meter constant) as a bottom sheet in the Figma 05 look.
 * Same rules and payload as the flip side of MobileElectricityLoggerCard (web ElectricityLoggerCard):
 * defaults CT 200/5, PT 11000/110, constant 1; total factor = CT1/CT2 × PT1/PT2 × constant;
 * saves through POST /api/electricity/meter-multipliers updating the current version retroactively.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF } from '@/components/ops/theme';
import { haptics } from '@/lib/haptics';
import { istToday, type MeterMultiplier } from '@/services/electricityService';
import { fmtFlex } from '@/components/utilityLog/LogKit';

export default function MultiplierSheet({
  visible,
  onClose,
  meterId,
  meterName,
  current,
  onSave,
}: {
  visible: boolean;
  onClose: () => void;
  meterId: string;
  meterName: string;
  current: MeterMultiplier | null;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const [ctP, setCtP] = useState('200');
  const [ctS, setCtS] = useState('5');
  const [ptP, setPtP] = useState('11000');
  const [ptS, setPtS] = useState('110');
  const [k, setK] = useState('1');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const a = current;
    setCtP(a?.ct_ratio_primary != null ? String(a.ct_ratio_primary) : '200');
    setCtS(a?.ct_ratio_secondary != null ? String(a.ct_ratio_secondary) : '5');
    setPtP(a?.pt_ratio_primary != null ? String(a.pt_ratio_primary) : '11000');
    setPtS(a?.pt_ratio_secondary != null ? String(a.pt_ratio_secondary) : '110');
    setK(a?.meter_constant != null && !isNaN(Number(a.meter_constant)) ? String(a.meter_constant) : '1');
    setErr(null);
  }, [visible, current]);

  const total = ((parseFloat(ctP) || 0) / (parseFloat(ctS) || 1)) * ((parseFloat(ptP) || 0) / (parseFloat(ptS) || 1)) * (parseFloat(k) || 0);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      await onSave({
        meter_id: meterId,
        ct_ratio_primary: parseFloat(ctP) || 200,
        ct_ratio_secondary: parseFloat(ctS) || 5,
        pt_ratio_primary: parseFloat(ptP) || 11000,
        pt_ratio_secondary: parseFloat(ptS) || 110,
        meter_constant: parseFloat(k) || 1,
        effective_from: istToday(),
        updateExistingId: current?.id ?? null,
        retroactivelyUpdate: true,
      });
      haptics.success();
      onClose();
    } catch {
      haptics.error();
      setErr("Couldn't save the meter settings. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const field = (label: string, v: string, set: (x: string) => void) => (
    <View style={{ flex: 1 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput value={v} onChangeText={(t) => set(t.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" style={s.input} accessibilityLabel={label} />
    </View>
  );

  return (
    <OpsSheet visible={visible} onClose={onClose} title={`${meterName} · multiplier`}>
      <View style={{ gap: 12 }}>
        <View style={s.row}>
          {field('CT primary (A)', ctP, setCtP)}
          {field('CT secondary (A)', ctS, setCtS)}
        </View>
        <View style={s.row}>
          {field('PT primary (V)', ptP, setPtP)}
          {field('PT secondary (V)', ptS, setPtS)}
        </View>
        {field('Meter constant', k, setK)}
        <View style={s.total}>
          <Text style={s.label}>Total factor</Text>
          <Text style={s.totalVal}>× {fmtFlex(total, 2)}</Text>
        </View>
        {err ? <Text style={s.err}>{err}</Text> : null}
        <Pressable onPress={save} disabled={busy} style={[s.btn, busy && { opacity: 0.6 }]} accessibilityRole="button">
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Save settings</Text>}
        </Pressable>
      </View>
    </OpsSheet>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  label: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginBottom: 6 },
  input: { height: 48, borderRadius: 14, borderWidth: 1, borderColor: OC.border, paddingHorizontal: 12, fontFamily: OF.display, fontSize: 16, color: OC.text },
  total: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#F3F6F7', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  totalVal: { fontFamily: OF.display, fontSize: 20, color: OC.text },
  err: { fontFamily: OF.body, fontSize: 13, color: OC.errorText },
  btn: { height: 52, borderRadius: 16, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});
