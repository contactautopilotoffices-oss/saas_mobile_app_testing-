import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { Stack, useGlobalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarDays, ChevronLeft, ChevronRight, Save, AlertTriangle, Download } from 'lucide-react-native';
import { shareCsv } from '@/components/procurement/finance/tracker/TrackerUi';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { dieselService } from '@/services/dieselService';
import { istToday, addDaysYmd } from '@/services/electricityService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { LoadingState, EmptyState, ErrorState } from '@/components/ui/StateViews';
import DieselScreenHeader from '@/components/diesel/DieselScreenHeader';
import {
  applyDieselValues, buildDieselMonth, daysOfMonth, derived, dieselMonthCsv, dieselSavePayload, previousWindow,
  type DieselField, type DieselMonthState, type GridDieselReading,
} from '@/components/diesel/spreadsheetGrid';

/**
 * Diesel spreadsheet logger — phone version of web DieselSpreadsheetLogger (DieselStaffDashboard
 * "Spreadsheet" view). Same month state: openings carried from the previous closing (generator
 * initial values when there is no history), day-1 openings editable, derived run hours / kWh /
 * litres consumed / cost (litres × active DG tariff). One Save posts the month as a single batch
 * to the diesel readings route, where the web reading rules and tariff pricing run.
 * A phone shows every generator for one date at a time instead of the 31-row table.
 */

const given = (v: unknown) => v !== '' && v !== null && v !== undefined;
const show = (v: unknown) => (given(v) ? String(v) : '');

export default function DieselSpreadsheetScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const fetchAll = useCallback(async () => {
    const res = await dieselService.fetchAll(propertyId as string);
    if (!res.success) throw new Error(String(res.error || 'Failed to load diesel data'));
    return res.data;
  }, [propertyId]);
  const { data, error: baseError, refetch } = useServerQuery(queryKeys.property.diesel(propertyId as string), fetchAll, { staleTime: 1000 * 60 * 5 });
  const generators = useMemo(() => data?.generators ?? [], [data]);
  const activeTariffs = data?.activeTariffs ?? {};
  const generatorsKey = generators.map((g) => `${g.id}:${g.initial_run_hours}:${g.initial_kwh_reading}:${g.initial_diesel_level}`).join('|');

  const [date, setDate] = useState(istToday());
  const month = date.slice(0, 7);
  const [state, setState] = useState<DieselMonthState>({});
  const [edited, setEdited] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [showPicker, setShowPicker] = useState(false);

  const loadMonth = useCallback(async () => {
    if (generators.length === 0) return;
    setLoading(true);
    setLoadError(null);
    const days = daysOfMonth(month);
    const prev = previousWindow(month);
    const [cur, before] = await Promise.all([
      dieselService.fetchReadings(propertyId as string, { fromDate: days[0], toDate: days[days.length - 1] }),
      dieselService.fetchReadings(propertyId as string, { fromDate: prev.from, toDate: prev.to }),
    ]);
    if (!cur.success) {
      setLoadError(String(cur.error || 'Failed to load monthly readings'));
    } else {
      setState(buildDieselMonth(month, generators, cur.data as GridDieselReading[], (before.success ? before.data : []) as GridDieselReading[]));
      setEdited(new Set());
    }
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId, month, generatorsKey]);

  useEffect(() => { void loadMonth(); }, [loadMonth]);

  const changeDate = (next: string) => {
    if (next.slice(0, 7) === month || edited.size === 0) { setDate(next); return; }
    Alert.alert('Discard unsaved entries?', 'You have entries for this month that are not saved yet.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => setDate(next) },
    ]);
  };

  const onChange = (genId: string, field: DieselField, text: string) => {
    let value = text;
    if (field !== 'notes') {
      value = text.replace(/,/g, '');
      if (value !== '' && !/^\d*\.?\d*$/.test(value)) return;
    }
    setState((prev) => applyDieselValues(prev, month, generators, [{ dateStr: date, genId, field, value }]));
    setEdited((prev) => new Set(prev).add(`${date}::${genId}`));
  };

  const payload = useMemo(() => dieselSavePayload(state, edited), [state, edited]);

  const onSave = async () => {
    if (savingRef.current) return;
    if (payload.length === 0) { toast.error('No entries to save'); return; }
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await dieselService.submitBatch(propertyId as string, payload as any);
      if (!res.success) throw new Error(String(res.error || 'Failed to save spreadsheet data'));
      const skipped = res.data.errors || [];
      if (skipped.length > 0) {
        toast.warning(`Saved ${res.data.saved} daily logs, ${skipped.length} skipped`, skipped[0]?.reading_date ? `${skipped[0].reading_date}: ${skipped[0].error}` : skipped[0]?.error);
      } else {
        toast.success(`Successfully saved ${res.data.saved} daily logs!`);
      }
      refetch();
      await loadMonth();
    } catch (e: any) {
      toast.error(e?.message || 'Failed to save spreadsheet data');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Web "Export CSV": the month as shown (Diesel_Log_<month>.csv), shared from the phone.
  const onExport = async () => {
    try {
      const rates: Record<string, number> = {};
      generators.forEach((g) => { rates[g.id] = Number((activeTariffs as any)[g.id]?.cost_per_litre) || 0; });
      await shareCsv(dieselMonthCsv(month, generators, state, rates), `Diesel_Log_${month}.csv`);
    } catch (e: any) {
      toast.error(e?.message || 'Could not export the CSV');
    }
  };

  const isDayOne = date.endsWith('-01');
  const dayRows = state[date] || {};
  const totals = generators.reduce((acc, g) => {
    const d = derived(dayRows[g.id]);
    if (d.consD !== null) acc.litres += d.consD;
    if (d.runK !== null) acc.kwh += d.runK;
    if (d.runH !== null) acc.hours += d.runH;
    return acc;
  }, { litres: 0, kwh: 0, hours: 0 });

  const dateLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

  const numberInput = (genId: string, field: DieselField, label: string, value: unknown, highlight?: boolean) => (
    <View style={{ flex: 1, minWidth: '45%' }}>
      <Text style={s.inputLabel}>{label}</Text>
      <TextInput
        style={[s.input, highlight && { borderColor: colors.primary }]}
        keyboardType="decimal-pad"
        placeholder="—"
        placeholderTextColor={colors.textTertiary}
        value={show(value)}
        onChangeText={(t) => onChange(genId, field, t)}
      />
    </View>
  );

  let body: React.ReactNode;
  if (baseError && !data) body = <ErrorState error={baseError} onRetry={refetch} />;
  else if (!data) body = <LoadingState />;
  else if (generators.length === 0) body = <EmptyState title="No generators" message="Add a generator on the diesel screen first." />;
  else {
    body = (
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
        <View style={s.dateRow}>
          <TouchableOpacity accessibilityLabel="Previous day" style={s.dayBtn} onPress={() => changeDate(addDaysYmd(date, -1))}>
            <ChevronLeft size={18} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity style={s.dateCenter} onPress={() => setShowPicker(true)}>
            <CalendarDays size={16} color={colors.primary} />
            <Text style={s.dateValue}>{dateLabel}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityLabel="Next day" style={s.dayBtn} onPress={() => changeDate(addDaysYmd(date, 1))}>
            <ChevronRight size={18} color={colors.text} />
          </TouchableOpacity>
        </View>
        <View style={s.totals}>
          <Total label="Diesel cons." value={totals.litres ? `${Math.round(totals.litres * 100) / 100} L` : '-'} s={s} />
          <Total label="kWh cons." value={totals.kwh ? String(Math.round(totals.kwh * 100) / 100) : '-'} s={s} />
          <Total label="Run hrs" value={totals.hours ? String(Math.round(totals.hours * 100) / 100) : '-'} s={s} />
        </View>

        {loadError ? (
          <ErrorState message={loadError} onRetry={loadMonth} />
        ) : loading ? (
          <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
        ) : generators.map((g) => {
          const r = dayRows[g.id];
          if (!r) return null;
          const d = derived(r);
          const rate = Number((activeTariffs as any)[g.id]?.cost_per_litre) || 0;
          const openH = Number(r.opening_hours) || 0;
          const openK = Number(r.opening_kwh) || 0;
          const openD = Number(r.opening_diesel_level) || 0;
          const added = Number(r.diesel_added_litres) || 0;
          // Hints only — the server's reading rules decide; web shows these as plain numbers.
          const hoursBelow = given(r.closing_hours) && Number(r.closing_hours) > 0 && Number(r.closing_hours) < openH;
          const kwhBelow = given(r.closing_kwh) && Number(r.closing_kwh) > 0 && Number(r.closing_kwh) < openK;
          const levelAbove = given(r.closing_diesel_level) && Number(r.closing_diesel_level) > openD + added;
          return (
            <View key={g.id} style={s.card}>
              <Text style={s.genName} numberOfLines={1}>{g.name}</Text>
              {isDayOne ? (
                <View style={[s.grid, { marginTop: 8 }]}>
                  {numberInput(g.id, 'opening_hours', 'Opening hrs', r.opening_hours)}
                  {numberInput(g.id, 'opening_kwh', 'Opening kWh', r.opening_kwh)}
                  {numberInput(g.id, 'opening_diesel_level', 'Opening level (L)', r.opening_diesel_level)}
                </View>
              ) : (
                <Text style={s.meta}>Opening {openH} h · {openK} kWh · {openD} L</Text>
              )}
              <View style={[s.grid, { marginTop: 8 }]}>
                {numberInput(g.id, 'closing_hours', 'Closing hrs', r.closing_hours, true)}
                {numberInput(g.id, 'closing_kwh', 'Closing kWh', r.closing_kwh, true)}
                {numberInput(g.id, 'diesel_added_litres', 'Added (L)', Number(r.diesel_added_litres) ? r.diesel_added_litres : '')}
                {numberInput(g.id, 'closing_diesel_level', 'Closing level (L)', r.closing_diesel_level, true)}
              </View>
              <Text style={[s.inputLabel, { marginTop: 8 }]}>Notes</Text>
              <TextInput
                style={[s.input, { textAlign: 'left', fontFamily: 'Urbanist-SemiBold' }]}
                placeholder="Optional"
                placeholderTextColor={colors.textTertiary}
                value={r.notes || ''}
                onChangeText={(t) => onChange(g.id, 'notes', t)}
              />
              <View style={s.derivedRow}>
                <Derived label="Run hrs" value={d.runH !== null ? d.runH.toFixed(1) : '-'} s={s} />
                <Derived label="kWh" value={d.runK !== null ? String(d.runK) : '-'} s={s} />
                <Derived label="Cons. (L)" value={d.consD !== null ? String(d.consD) : '-'} s={s} />
                <Derived label="Cost" value={d.consD !== null && rate ? `₹${(d.consD * rate).toFixed(2)}` : '-'} s={s} />
              </View>
              {(hoursBelow || kwhBelow || levelAbove) ? (
                <View style={s.warnRow}>
                  <AlertTriangle size={13} color={isDark ? '#FBBF24' : '#B45309'} />
                  <Text style={s.warnText}>
                    {[
                      hoursBelow && `closing hours below opening (${openH})`,
                      kwhBelow && `closing kWh below opening (${openK})`,
                      levelAbove && `closing level above opening + added (${openD + added} L)`,
                    ].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView style={s.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Stack.Screen options={{ headerShown: false }} />
      <DieselScreenHeader
        title="Spreadsheet Logger"
        subtitle="Diesel · all generators for one date"
        colors={colors}
        right={data && generators.length > 0 ? (
          <TouchableOpacity accessibilityLabel="Export CSV" onPress={onExport} style={s.headerBtn}>
            <Download size={18} color={colors.text} />
          </TouchableOpacity>
        ) : undefined}
      />
      {body}
      {data && generators.length > 0 ? (
        <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <TouchableOpacity style={[s.saveBtn, (saving || payload.length === 0) && { opacity: 0.5 }]} onPress={onSave} disabled={saving || payload.length === 0}>
            {saving ? <ActivityIndicator color="#fff" /> : (
              <>
                <Save size={16} color="#fff" />
                <Text style={s.saveText}>Save month ({payload.length} log{payload.length === 1 ? '' : 's'})</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : null}
      <CustomDatePicker
        visible={showPicker}
        selectedDate={date}
        onSelect={(d) => { setShowPicker(false); changeDate(d); }}
        onClose={() => setShowPicker(false)}
        colors={colors}
      />
    </KeyboardAvoidingView>
  );
}

function Total({ label, value, s }: { label: string; value: string; s: any }) {
  return (
    <View style={s.totalBox}>
      <Text style={s.totalLabel}>{label}</Text>
      <Text style={s.totalValue}>{value}</Text>
    </View>
  );
}

function Derived({ label, value, s }: { label: string; value: string; s: any }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={s.derivedLabel}>{label}</Text>
      <Text style={s.derivedValue}>{value}</Text>
    </View>
  );
}

function makeStyles(colors: typeof Colors.light, isDark: boolean) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    headerBtn: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
    dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    dayBtn: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    dateCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    dateValue: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    totals: { flexDirection: 'row', gap: 8, marginTop: 10, marginBottom: 6 },
    totalBox: { flex: 1, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    totalLabel: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.textSecondary },
    totalValue: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: colors.text, marginTop: 2 },
    card: { padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginTop: 10 },
    genName: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: colors.text },
    meta: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary, marginTop: 4 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    inputLabel: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, marginBottom: 4 },
    input: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, color: colors.text, fontFamily: 'Poppins-SemiBold', textAlign: 'right' },
    derivedRow: { flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
    derivedLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary },
    derivedValue: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: colors.text, marginTop: 2 },
    warnRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
    warnText: { flex: 1, fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#FBBF24' : '#B45309' },
    footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10, backgroundColor: colors.background, borderTopWidth: 1, borderTopColor: colors.border },
    saveBtn: { flexDirection: 'row', gap: 8, backgroundColor: colors.primaryFill, borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    saveText: { color: '#fff', fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  });
}
