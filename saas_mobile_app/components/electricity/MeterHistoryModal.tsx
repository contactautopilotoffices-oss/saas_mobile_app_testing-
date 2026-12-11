/**
 * Figma 05-05 "Meter history": eyebrow "METER HISTORY · × 1", meter name, export button, 7 days / 30 days /
 * This month (+ Custom range, kept from the old history), AVG PER DAY card with sparkline + highest / lowest,
 * READINGS list (date, closing kWh, who · AI read y% / typed, +units).
 * Web sources: saas_one ElectricityReadingHistory.tsx (filters, ocr_status 'retake' badge "RETAKE REQ.",
 * single + bulk delete, CSV export via /api/electricity/export) and ElectricityLoggerCard (OCR labels).
 * Edit = PATCH /api/electricity/readings (closing / notes; server re-derives units and cost; closing must stay
 * above opening). Edit and delete are for the manage roles (same gate as the old screen's delete).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Modal, ScrollView, Pressable, ActivityIndicator, Alert, TextInput, LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Circle } from 'react-native-svg';
import { ChevronLeft, Upload, Pencil, Trash2, CheckSquare, X, Zap } from 'lucide-react-native';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { Segmented, FilterChip, EmptyState } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import { Appear } from '@/components/ops/Filters';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { AppToast } from '@/components/ui/AppToast';
import { downloadServerFile } from '@/components/water/serverFile';
import {
  electricityService,
  istToday,
  addDaysYmd,
  monthStartYmd,
  type ElectricityMeter,
  type ElectricityReading,
  type MeterMultiplier,
} from '@/services/electricityService';
import { RoundBtn, Eyebrow, DateSheet, fmtNum, fmtFlex, fmtDay, fmtTime, shortName, LK } from '@/components/utilityLog/LogKit';

type Range = '7' | '30' | 'month' | 'custom';
const unitsOf = (r: ElectricityReading) => Number(r.final_units ?? r.computed_units ?? 0) || 0;

const OCR_BADGE: Record<string, { label: string; bg: string; fg: string }> = {
  verified: { label: 'Verified', bg: '#D1FAE5', fg: '#047857' },
  review: { label: 'Review', bg: '#FEF3C7', fg: '#B45309' },
  mismatch: { label: 'Mismatch', bg: '#FEF3C7', fg: '#B45309' },
  retake: { label: 'Retake req.', bg: '#F43F5E', fg: '#fff' },
};

export default function MeterHistoryModal({
  visible,
  onClose,
  propertyId,
  meters,
  multipliers,
  initialMeterId,
  canManage,
  onChanged,
}: {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  meters: ElectricityMeter[];
  multipliers: Record<string, MeterMultiplier[]>;
  initialMeterId: string | null;
  canManage: boolean;
  onChanged: () => void;
}) {
  const insets = useSafeAreaInsets();
  const today = istToday();
  const [meterId, setMeterId] = useState<string | null>(initialMeterId);
  const [range, setRange] = useState<Range>('30');
  const [from, setFrom] = useState(addDaysYmd(today, -29));
  const [to, setTo] = useState(today);
  const [pick, setPick] = useState<null | 'from' | 'to'>(null);
  const [rows, setRows] = useState<ElectricityReading[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyDelete, setBusyDelete] = useState(false);
  const [open, setOpen] = useState<ElectricityReading | null>(null);
  const [editing, setEditing] = useState<ElectricityReading | null>(null);

  useEffect(() => {
    if (visible) {
      setMeterId(initialMeterId);
      setSelectMode(false);
      setSelected(new Set());
    }
  }, [visible, initialMeterId]);

  const span = useMemo(() => {
    if (range === '7') return { start: addDaysYmd(today, -6), end: today };
    if (range === '30') return { start: addDaysYmd(today, -29), end: today };
    if (range === 'month') return { start: monthStartYmd(today), end: today };
    return { start: from <= to ? from : to, end: from <= to ? to : from };
  }, [range, from, to, today]);

  const load = useCallback(async () => {
    if (!propertyId) return;
    setLoading(true);
    const res = await electricityService.fetchReadings(propertyId, { meterId: meterId ?? undefined, fromDate: span.start, toDate: span.end });
    setRows(
      (res.data || []).slice().sort((a, b) => {
        const da = a.reading_date || '';
        const db = b.reading_date || '';
        if (da !== db) return da < db ? 1 : -1;
        return (a.created_at || '') < (b.created_at || '') ? 1 : -1;
      }),
    );
    if (!res.success) toast.error("Couldn't load the readings", 'Pull down or change the range to try again.');
    setLoading(false);
  }, [propertyId, meterId, span.start, span.end]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  // Daily totals (all shown meters) for the AVG PER DAY card.
  const days = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r) => {
      const d = (r.reading_date || '').slice(0, 10);
      m.set(d, (m.get(d) || 0) + unitsOf(r));
    });
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }, [rows]);
  const avg = days.length ? days.reduce((s, [, v]) => s + v, 0) / days.length : 0;
  const hi = days.reduce<[string, number] | null>((b, d) => (!b || d[1] > b[1] ? d : b), null);
  const lo = days.reduce<[string, number] | null>((b, d) => (!b || d[1] < b[1] ? d : b), null);

  const meter = meters.find((m) => m.id === meterId) ?? null;
  const mult = meter ? Number(multipliers[meter.id]?.[0]?.multiplier_value) || 1 : null;

  const doExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const p = new URLSearchParams({ propertyId, startDate: span.start, endDate: span.end });
      if (meterId) p.set('meterId', meterId);
      await downloadServerFile(`/api/electricity/export?${p.toString()}`, `electricity_${span.start}_to_${span.end}.csv`, 'text/csv');
    } catch (e) {
      toast.fromError(e, "Couldn't export the data.");
    } finally {
      setExporting(false);
    }
  };

  const remove = (ids: string[]) => {
    if (!ids.length) return;
    Alert.alert(ids.length === 1 ? 'Delete reading' : 'Delete readings', `Delete ${ids.length === 1 ? 'this reading' : `${ids.length} readings`}? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusyDelete(true);
          let failed = 0;
          for (const id of ids) {
            const res = await electricityService.deleteReading(id, '', propertyId);
            if (!res.success) failed++;
          }
          setBusyDelete(false);
          setSelected(new Set());
          setSelectMode(false);
          setOpen(null);
          await load();
          onChanged();
          if (failed) toast.warning(`${ids.length - failed} deleted, ${failed} failed`);
          else toast.success(ids.length === 1 ? 'Reading deleted' : `${ids.length} readings deleted`);
        },
      },
    ]);
  };

  const meterName = (id: string) => meters.find((m) => m.id === id)?.name ?? 'Meter';

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: OC.bg }}>
        <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 40, gap: 16 }} showsVerticalScrollIndicator={false}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <RoundBtn icon={ChevronLeft} onPress={onClose} label="Back" />
            <RoundBtn icon={Upload} onPress={doExport} label="Export CSV" disabled={exporting} />
          </View>
          <View>
            <Text style={s.eyebrow}>{meter ? `Meter history · × ${fmtFlex(mult, 2)}` : 'Meter history · all meters'}</Text>
            <Text style={s.title} numberOfLines={2}>
              {meter ? meter.name : 'All meters'}
            </Text>
          </View>

          {meters.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
              <FilterChip label="All meters" active={!meterId} onPress={() => setMeterId(null)} />
              {meters.map((m) => (
                <FilterChip key={m.id} label={m.name} active={meterId === m.id} onPress={() => setMeterId(m.id)} />
              ))}
            </ScrollView>
          ) : null}

          <Segmented<Range>
            options={[
              { key: '7', label: '7 days' },
              { key: '30', label: '30 days' },
              { key: 'month', label: 'This month' },
              { key: 'custom', label: 'Custom' },
            ]}
            value={range}
            onChange={(v) => {
              setRange(v);
              if (v === 'custom') setPick('from');
            }}
          />
          {range === 'custom' ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable style={s.dateBox} onPress={() => setPick('from')}>
                <Text style={s.dateLabel}>From</Text>
                <Text style={s.dateVal}>{fmtDay(span.start)}</Text>
              </Pressable>
              <Pressable style={s.dateBox} onPress={() => setPick('to')}>
                <Text style={s.dateLabel}>To</Text>
                <Text style={s.dateVal}>{fmtDay(span.end)}</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={s.card}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Text style={s.eyebrow}>Avg per day</Text>
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 4 }}>
                  <Text style={s.big}>{days.length ? fmtNum(Math.round(avg)) : '—'}</Text>
                  <Text style={s.bigUnit}>kWh</Text>
                </View>
              </View>
              <Spark values={days.map(([, v]) => v)} />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 12 }}>
              <Legend color={LK.navy} text={hi ? `Highest ${fmtNum(Math.round(hi[1]))} · ${hi[0] === today ? 'today' : fmtDay(hi[0], { day: 'numeric', month: 'short' })}` : 'Highest —'} />
              <Legend color="#C9D6DA" text={lo ? `Lowest ${fmtNum(Math.round(lo[1]))} · ${lo[0] === today ? 'today' : fmtDay(lo[0], { day: 'numeric', month: 'short' })}` : 'Lowest —'} />
            </View>
          </View>

          <Eyebrow right={exporting ? 'Exporting…' : 'Export'} onRight={doExport}>
            Readings · {rows.length}
          </Eyebrow>
          {canManage && rows.length > 0 ? (
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Pressable
                style={[s.tool, selectMode && { borderColor: OC.error, backgroundColor: '#FDECEC' }]}
                onPress={() => {
                  setSelectMode((v) => !v);
                  setSelected(new Set());
                }}
              >
                {selectMode ? <X size={15} color={OC.errorText} /> : <CheckSquare size={15} color={OC.text} />}
                <Text style={[s.toolText, selectMode && { color: OC.errorText }]}>{selectMode ? 'Cancel' : 'Select'}</Text>
              </Pressable>
              {selectMode ? (
                <Pressable style={s.tool} onPress={() => setSelected(selected.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}>
                  <Text style={s.toolText}>{selected.size === rows.length ? 'Deselect all' : 'Select all'}</Text>
                </Pressable>
              ) : null}
              {selectMode && selected.size > 0 ? (
                <Pressable style={[s.tool, { backgroundColor: OC.error, borderColor: OC.error }]} onPress={() => remove([...selected])} disabled={busyDelete}>
                  {busyDelete ? <ActivityIndicator size="small" color="#fff" /> : <Trash2 size={14} color="#fff" />}
                  <Text style={[s.toolText, { color: '#fff' }]}>Delete {selected.size}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {loading ? (
            <ActivityIndicator color={OC.primary} style={{ marginTop: 30 }} />
          ) : rows.length === 0 ? (
            <EmptyState icon={Zap} title="No readings in this range" sub="Pick another range or log a reading." />
          ) : (
            <View style={s.list}>
              {rows.map((r, i) => {
                const badge = r.ocr_status ? OCR_BADGE[r.ocr_status] : undefined;
                const who = shortName((r as any).user?.full_name);
                const how = r.ocr_confidence != null ? `AI read ${Math.round(Number(r.ocr_confidence))}%` : 'typed';
                const sel = selected.has(r.id);
                return (
                  <Appear key={r.id} index={i}>
                    <Pressable
                      onPress={() => {
                        if (selectMode) {
                          haptics.select();
                          setSelected((prev) => {
                            const n = new Set(prev);
                            if (n.has(r.id)) n.delete(r.id);
                            else n.add(r.id);
                            return n;
                          });
                        } else setOpen(r);
                      }}
                      style={({ pressed }) => [s.row, i > 0 && s.sep, r.ocr_status === 'retake' && { backgroundColor: '#FFF1F2' }, sel && { backgroundColor: '#FDECEC' }, pressed && { opacity: 0.75 }]}
                      accessibilityRole="button"
                    >
                      <View style={s.dateCol}>
                        <Text style={s.day}>{fmtDay(r.reading_date, { day: 'numeric' })}</Text>
                        <Text style={s.mon}>{fmtDay(r.reading_date, { month: 'short' })}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.rowTitle} numberOfLines={1}>
                          {fmtFlex(r.closing_reading, 2)} kWh
                        </Text>
                        <Text style={s.rowSub} numberOfLines={1}>
                          {[meterId ? null : meterName(r.meter_id), who || null, how].filter(Boolean).join(' · ')}
                        </Text>
                        {badge || r.alert_status === 'warning' ? (
                          <View style={{ flexDirection: 'row', gap: 6, marginTop: 5 }}>
                            {badge ? <Badge {...badge} /> : null}
                            {r.alert_status === 'warning' ? <Badge label="Above avg" bg="#FEF3C7" fg="#B45309" /> : null}
                          </View>
                        ) : null}
                      </View>
                      <Text style={s.plus}>+{fmtNum(Math.round(unitsOf(r)))}</Text>
                    </Pressable>
                  </Appear>
                );
              })}
            </View>
          )}
        </ScrollView>

        <DateSheet
          visible={!!pick}
          title={pick === 'from' ? 'From date' : 'To date'}
          value={pick === 'from' ? from : to}
          max={today}
          onClose={() => setPick(null)}
          onPick={(d) => {
            if (pick === 'from') {
              setFrom(d);
              setPick('to');
            } else {
              setTo(d);
              setPick(null);
            }
          }}
        />

        <OpsSheet visible={!!open} onClose={() => setOpen(null)} title={open ? `${meterName(open.meter_id)} · ${fmtDay(open.reading_date)}` : ''}>
          {open ? (
            <View>
              <Detail label="Opening" value={`${fmtFlex(open.opening_reading, 2)} kWh`} />
              <Detail label="Closing" value={`${fmtFlex(open.closing_reading, 2)} kWh`} />
              <Detail label="Raw units" value={`${fmtFlex(open.computed_units, 2)} kWh`} />
              <Detail label="Factor" value={`× ${fmtFlex(open.multiplier_value_used ?? (open.computed_units ? Number(open.final_units) / Number(open.computed_units) : 1), 2)}`} />
              <Detail label="Total (multiplied)" value={`${fmtFlex(unitsOf(open), 2)} kWh`} />
              <Detail label="Cost" value={open.computed_cost ? `₹${fmtNum(open.computed_cost)}` : '—'} />
              {open.ocr_confidence != null ? <Detail label="AI read" value={`${fmtFlex(open.ocr_reading, 3)} (${Math.round(Number(open.ocr_confidence))}%)`} /> : null}
              {open.ocr_status ? <Detail label="Photo check" value={OCR_BADGE[open.ocr_status]?.label ?? open.ocr_status} /> : null}
              <Detail label="Logged" value={[fmtTime(open.created_at), (open as any).user?.full_name].filter(Boolean).join(' · ') || '—'} />
              {open.notes ? <Detail label="Notes" value={open.notes} /> : null}
              {canManage ? (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                  <Pressable style={[s.sheetBtn, { backgroundColor: '#FDECEC' }]} onPress={() => remove([open.id])}>
                    <Trash2 size={17} color={OC.errorText} />
                    <Text style={[s.sheetBtnText, { color: OC.errorText }]}>Delete</Text>
                  </Pressable>
                  <Pressable
                    style={[s.sheetBtn, { backgroundColor: LK.navy }]}
                    onPress={() => {
                      const r = open;
                      setOpen(null);
                      setTimeout(() => setEditing(r), 250);
                    }}
                  >
                    <Pencil size={17} color="#fff" />
                    <Text style={[s.sheetBtnText, { color: '#fff' }]}>Edit</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
        </OpsSheet>

        <EditReadingSheet
          reading={editing}
          propertyId={propertyId}
          onClose={() => setEditing(null)}
          onDone={async () => {
            setEditing(null);
            await load();
            onChanged();
            toast.success('Reading updated');
          }}
        />
        <AppToast />
      </View>
    </Modal>
  );
}

function EditReadingSheet({ reading, propertyId, onClose, onDone }: { reading: ElectricityReading | null; propertyId: string; onClose: () => void; onDone: () => void }) {
  const [closing, setClosing] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (reading) {
      setClosing(String(reading.closing_reading ?? ''));
      setNotes(reading.notes ?? '');
      setErr(null);
    }
  }, [reading]);
  if (!reading) return null;
  const n = closing === '' ? NaN : parseFloat(closing);
  const valid = !isNaN(n) && n > Number(reading.opening_reading);
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setErr(null);
    const res = await electricityService.updateReading(propertyId, reading.id, { closing_reading: n, notes: notes.trim() || null });
    setBusy(false);
    if (!res.success) {
      haptics.error();
      setErr("Couldn't save the change. Please try again.");
      return;
    }
    haptics.success();
    onDone();
  };
  return (
    <OpsSheet visible={!!reading} onClose={onClose} title={`Edit · ${fmtDay(reading.reading_date)}`}>
      <Text style={s.dateLabel}>Opening (auto)</Text>
      <Text style={[s.dateVal, { marginBottom: 12 }]}>{fmtFlex(reading.opening_reading, 2)} kWh</Text>
      <Text style={s.dateLabel}>Closing reading (kWh)</Text>
      <TextInput value={closing} onChangeText={(t) => setClosing(t.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" style={s.input} accessibilityLabel="Closing reading" />
      {!isNaN(n) && !valid ? <Text style={s.err}>Closing reading must be greater than opening ({fmtFlex(reading.opening_reading, 2)}).</Text> : null}
      <Text style={[s.dateLabel, { marginTop: 12 }]}>Notes</Text>
      <TextInput value={notes} onChangeText={setNotes} style={[s.input, { height: 70, textAlignVertical: 'top', paddingTop: 10 }]} multiline accessibilityLabel="Notes" />
      {err ? <Text style={s.err}>{err}</Text> : null}
      <Pressable onPress={save} disabled={!valid || busy} style={[s.saveBtn, (!valid || busy) && { opacity: 0.4 }]} accessibilityRole="button">
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={[s.sheetBtnText, { color: '#fff' }]}>Save change</Text>}
      </Pressable>
    </OpsSheet>
  );
}

function Spark({ values }: { values: number[] }) {
  const [w, setW] = useState(0);
  const h = 54;
  const onLayout = (e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width);
  let d = '';
  let last: { x: number; y: number } | null = null;
  if (w && values.length > 1) {
    const max = Math.max(...values);
    const min = Math.min(...values);
    const spanV = Math.max(max - min, 1);
    const step = (w - 8) / (values.length - 1);
    values.forEach((v, i) => {
      const x = 4 + i * step;
      const y = 6 + (1 - (v - min) / spanV) * (h - 12);
      d += `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `;
      last = { x, y };
    });
  }
  const end = last as { x: number; y: number } | null;
  return (
    <View onLayout={onLayout} style={{ width: 150, height: h }}>
      {w > 0 && d ? (
        <Svg width={w} height={h}>
          <Path d={d} stroke={OC.primary} strokeWidth={2.4} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          {end ? <Circle cx={end.x} cy={end.y} r={4.5} fill={LK.navy} /> : null}
        </Svg>
      ) : null}
    </View>
  );
}

function Legend({ color, text }: { color: string; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text style={s.legend}>{text}</Text>
    </View>
  );
}

function Badge({ label, bg, fg }: { label: string; bg: string; fg: string }) {
  return (
    <View style={{ backgroundColor: bg, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 }}>
      <Text style={{ fontFamily: OF.display, fontSize: 11, color: fg, letterSpacing: 0.3 }}>{label}</Text>
    </View>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: OC.hairline }}>
      <Text style={s.dateLabel}>{label}</Text>
      <Text style={[s.dateVal, { flexShrink: 1, textAlign: 'right', marginLeft: 12 }]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  eyebrow: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: LK.eyebrow, textTransform: 'uppercase' },
  title: { fontFamily: OF.display, fontSize: 30, lineHeight: 38, color: OC.text, marginTop: 4, letterSpacing: -0.4 },
  card: { backgroundColor: '#fff', borderRadius: 24, padding: 18, ...shadowCard },
  big: { fontFamily: OF.display, fontSize: 34, lineHeight: 40, color: OC.text },
  bigUnit: { fontFamily: OF.display, fontSize: 17, color: '#9AAABB', marginLeft: 6, marginBottom: 6 },
  legend: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5' },
  list: { backgroundColor: '#fff', borderRadius: 24, overflow: 'hidden', ...shadowCard },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16 },
  sep: { borderTopWidth: 1, borderTopColor: OC.hairline },
  dateCol: { width: 44, alignItems: 'center', marginRight: 14 },
  day: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  mon: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  rowTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  rowSub: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5', marginTop: 2 },
  plus: { fontFamily: OF.display, fontSize: 15, color: OC.text, marginLeft: 8 },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  toolText: { fontFamily: OF.body, fontSize: 13, color: OC.text },
  dateBox: { flex: 1, backgroundColor: '#fff', borderRadius: 16, padding: 12, ...shadowCard },
  dateLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  dateVal: { fontFamily: OF.display, fontSize: 15, color: OC.text, marginTop: 2 },
  sheetBtn: { flex: 1, height: 50, borderRadius: 16, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  sheetBtnText: { fontFamily: OF.display, fontSize: 15 },
  input: { height: 48, borderRadius: 14, borderWidth: 1, borderColor: OC.border, paddingHorizontal: 12, fontFamily: OF.display, fontSize: 16, color: OC.text, marginTop: 6 },
  err: { fontFamily: OF.body, fontSize: 13, color: OC.errorText, marginTop: 6 },
  saveBtn: { height: 52, borderRadius: 16, backgroundColor: LK.navy, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
});
