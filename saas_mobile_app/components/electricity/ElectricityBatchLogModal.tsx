import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator,
} from 'react-native';
import AppSheet from '@/components/ui/AppSheet';
import { X, CalendarDays, Send } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme } from '@/context';
import {
  electricityService, ElectricityMeter, ElectricityReading, MeterMultiplier, ReadingPayload,
  istToday, computeAlertStatus,
} from '@/services/electricityService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { cleanServerError } from '@/components/water/serverFile';

/**
 * "Submit all meters" — web ElectricityStaffDashboard handleSubmitAll: every meter
 * whose closing is above its opening goes up in ONE batch POST, with the selected
 * (most recent) multiplier and alert_status 'warning' above 1.25x the 30-day average.
 * One reading date for the whole batch (web cards each carry their own; on a phone
 * a single date keeps the list usable).
 */

interface Props {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  meters: ElectricityMeter[];
  readings: ElectricityReading[];
  multipliers: Record<string, MeterMultiplier[]>;
  averages: Record<string, number>;
  meterLocations?: Record<string, string>;
  colors: typeof Colors.light;
  onSubmitted: (count: number) => void | Promise<void>;
}

/** Same opening rule as MobileElectricityLoggerCard: the closing of the latest reading before the date. */
function openingFor(meter: ElectricityMeter, readings: ElectricityReading[], date: string): number {
  const list = readings
    .filter((r) => r.meter_id === meter.id)
    .sort((a, b) => ((a.reading_date || '') === (b.reading_date || '')
      ? ((a.created_at || '') < (b.created_at || '') ? 1 : -1)
      : ((a.reading_date || '') < (b.reading_date || '') ? 1 : -1)));
  const before = list.find((r) => (r.reading_date || '') < date);
  if (before) return Number(before.closing_reading) || 0;
  const current = list.find((r) => (r.reading_date || '') === date);
  if (current && current.opening_reading != null) return Number(current.opening_reading) || 0;
  if (list.length === 0) return Number(meter.last_reading) || 0;
  return 0;
}

export default function ElectricityBatchLogModal({
  visible, onClose, propertyId, meters, readings, multipliers, averages, meterLocations = {}, colors, onSubmitted,
}: Props) {
  const [date, setDate] = useState(istToday());
  const [values, setValues] = useState<Record<string, string>>({});
  const [showPicker, setShowPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) { setValues({}); setError(''); setDate(istToday()); }
  }, [visible]);

  const rows = useMemo(() => meters.map((m) => {
    const opening = openingFor(m, readings, date);
    const raw = values[m.id] ?? '';
    const closing = raw === '' ? NaN : parseFloat(raw);
    const mult = multipliers[m.id]?.[0];
    const multVal = Number(mult?.multiplier_value) || 1;
    const valid = !isNaN(closing) && closing > opening;
    return { meter: m, opening, raw, closing, valid, mult, multVal, units: valid ? (closing - opening) * multVal : 0 };
  }), [meters, readings, date, values, multipliers]);

  const validRows = rows.filter((r) => r.valid);
  const invalidEntered = rows.filter((r) => r.raw !== '' && !r.valid);

  const submittingRef = useRef(false);
  const submit = async () => {
    if (validRows.length === 0) { setError('Please enter at least one valid reading'); return; }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const payload: ReadingPayload[] = validRows.map((r) => ({
        meter_id: r.meter.id,
        reading_date: date,
        opening_reading: r.opening,
        closing_reading: r.closing,
        multiplier_id: r.mult?.id ?? null,
        alert_status: computeAlertStatus(r.units, averages[r.meter.id]),
      }));
      const res = await electricityService.submitReadingsBatch(propertyId, payload);
      if (!res.success) throw new Error(cleanServerError(res.error?.message) || 'Failed to submit readings');
      // Close first so the parent's success toast lands on the screen, not the closing sheet.
      onClose();
      await onSubmitted(validRows.length);
    } catch (e: any) {
      setError(e?.message || 'Failed to submit readings');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const { isDark } = useTheme();
  const s = makeStyles(colors, isDark);

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title="Log All Meters"
      subtitle={`${validRows.length} of ${meters.length} ready to submit`}
      contentContainerStyle={{ paddingHorizontal: 0, paddingBottom: 16 }}
      footer={
        <View style={{ paddingTop: 8 }}>
          {error ? <Text style={[s.error, { marginHorizontal: 0 }]}>{error}</Text> : null}
          {invalidEntered.length > 0 && !error ? (
            <Text style={[s.warn, { marginHorizontal: 0 }]}>{invalidEntered.length} entr{invalidEntered.length === 1 ? 'y is' : 'ies are'} not above the opening and will be skipped.</Text>
          ) : null}
          <TouchableOpacity
            style={[s.submitBtn, { marginHorizontal: 0 }, (validRows.length === 0 || submitting) && { opacity: 0.5 }]}
            disabled={validRows.length === 0 || submitting}
            onPress={submit}
          >
            {submitting ? <ActivityIndicator color="#fff" /> : (
              <>
                <Send size={16} color="#fff" />
                <Text style={s.submitText}>Submit {validRows.length} Reading{validRows.length === 1 ? '' : 's'}</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      }
    >

            <TouchableOpacity style={s.dateRow} onPress={() => setShowPicker(true)}>
              <CalendarDays size={16} color={colors.primary} />
              <Text style={s.dateLabel}>Reading Date</Text>
              <Text style={s.dateValue}>
                {new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              </Text>
            </TouchableOpacity>
            <CustomDatePicker
              visible={showPicker}
              selectedDate={date}
              onSelect={(d) => { setDate(d > istToday() ? istToday() : d); setShowPicker(false); }}
              onClose={() => setShowPicker(false)}
              colors={colors}
            />

            <View style={{ padding: 16, paddingBottom: 8 }}>
              {rows.map((r) => (
                <View key={r.meter.id} style={[s.meterRow, r.valid && { borderColor: colors.primary }, r.raw !== '' && !r.valid && { borderColor: '#ef4444' }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.meterName} numberOfLines={1}>
                      {meterLocations[r.meter.id] ? `${meterLocations[r.meter.id]} · ` : ''}{r.meter.name}
                    </Text>
                    <Text style={s.meta}>Opening {r.opening.toFixed(2)} · ×{r.multVal.toFixed(2)}</Text>
                    {r.valid && <Text style={[s.meta, { color: colors.primary }]}>{r.units.toFixed(1)} kWh</Text>}
                    {r.raw !== '' && !r.valid && <Text style={[s.meta, { color: isDark ? '#ef4444' : '#DC2626' }]}>Must be above opening</Text>}
                  </View>
                  <TextInput
                    style={s.input}
                    keyboardType="decimal-pad"
                    placeholder="Closing"
                    placeholderTextColor={colors.textTertiary}
                    value={r.raw}
                    onChangeText={(t) => setValues((p) => ({ ...p, [r.meter.id]: t }))}
                  />
                </View>
              ))}
              {meters.length === 0 && <Text style={s.meta}>No meters configured.</Text>}
            </View>
    </AppSheet>
  );
}

function makeStyles(colors: typeof Colors.light, isDark: boolean) {
  return StyleSheet.create({
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
    sheet: { backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', paddingBottom: 20 },
    header: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
    title: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: colors.text },
    subtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 2 },
    closeBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
    dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    dateLabel: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.textSecondary },
    dateValue: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    meterRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginBottom: 8 },
    meterName: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    meta: { fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary, marginTop: 2 },
    input: { width: 110, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, color: colors.text, fontFamily: 'Poppins-SemiBold', textAlign: 'right' },
    error: { color: isDark ? '#ef4444' : '#DC2626', fontSize: 12, fontFamily: 'Urbanist-SemiBold', marginHorizontal: 16, marginBottom: 6 },
    warn: { color: isDark ? '#f59e0b' : '#B45309', fontSize: 12, fontFamily: 'Urbanist-SemiBold', marginHorizontal: 16, marginBottom: 6 },
    submitBtn: { flexDirection: 'row', gap: 8, marginHorizontal: 16, backgroundColor: colors.primaryFill, borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    submitText: { color: '#fff', fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  });
}
