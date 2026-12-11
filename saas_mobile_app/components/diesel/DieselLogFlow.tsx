/**
 * DG daily log — Figma "06 Diesel and DG":
 *   06-02 / 06-03 "Daily log field n of 4" → one field per step with the keypad
 *   06-04 "Daily log over capacity"         → amber warning that does NOT block (owner swap: over capacity warns only)
 *   06-05 "Check and commit"                → summary, used today, run time · L/hr, Commit daily log
 *   (06-06 committed toast is shown by the Today screen after onCommitted)
 *
 * Web rules (saas_one frontend/components/diesel/DieselLoggerCard.tsx + DieselStaffDashboard.tsx), as the old
 * components/diesel/DieselLoggerCard.tsx:
 *   - field order: run hours → energy kWh → closing level → added today, plus a reading date (max today)
 *   - openings carry forward from the previous day's closing, else the generator's initial values
 *   - run hours ≥ opening and kWh ≥ opening are required (web "Must be ≥ Opening"); closing level required, no negatives
 *   - over tank capacity: amber warning only; closing above opening + added: warning only (server rule removed)
 *   - consumed = max(0, opening + added − closing) (computeConsumedLitres)
 *   - "No active tariff found for this DG" when no tariff covers the reading date (pickActiveTariffs)
 *   - the logger commits directly (no approval); a date that already has a log is updated (one per DG per day)
 *   - alert_status 'warning' when consumption > 1.25 × the 30-day average (done by the caller)
 * Swaps: no tank-refill projection, no challan field (Figma "Refill DC-88" is not stored on web).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Modal, ScrollView, Pressable, TextInput, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight } from 'lucide-react-native';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { haptics } from '@/lib/haptics';
import { istToday, computeConsumedLitres, pickActiveTariffs, type Generator, type DieselReading, type DGTariff } from '@/services/dieselService';
import { FlowHead, StepBars, BigEntry, Keypad, FooterBar, NavyBanner, AmberNote, DateSheet, groupTyped, fmtFlex, fmtDay } from '@/components/utilityLog/LogKit';

export interface DieselLogPayload {
  generator_id: string;
  property_id: string;
  reading_date: string;
  opening_hours: number;
  closing_hours: number;
  opening_kwh: number;
  closing_kwh: number;
  opening_diesel_level: number;
  closing_diesel_level: number;
  diesel_added_litres: number;
  notes: string | null;
}

function saveErrorText(err: any): string {
  const raw = typeof err?.message === 'string' ? err.message : typeof err === 'string' ? err : '';
  if (/network|internet|timed? ?out|failed to fetch|aborted/i.test(raw)) return "Couldn't save the log. Check your connection and try again.";
  const reason = raw.replace(/^Server error \d+:\s*/, '').trim();
  const readable = !!reason && reason.length <= 140 && !/[\n{}<>[\]]/.test(reason) && !/(TypeError|SyntaxError|JSON|undefined|\[object)/i.test(reason) && !/^(save failed|failed to save)/i.test(reason);
  return readable ? `Couldn't save the log: ${reason}` : "Couldn't save the log. Please try again.";
}

const FIELDS = [
  { key: 'hours', label: 'Run hours (current)', unit: 'h' },
  { key: 'kwh', label: 'Energy', unit: 'kWh' },
  { key: 'level', label: 'Closing level', unit: 'L' },
  { key: 'added', label: 'Added today', unit: 'L' },
] as const;

export default function DieselLogFlow({
  visible,
  onClose,
  generator,
  readings,
  tariffs,
  average,
  onSave,
  onCommitted,
}: {
  visible: boolean;
  onClose: () => void;
  generator: Generator | null;
  readings: DieselReading[];
  tariffs: DGTariff[];
  average?: number | null;
  onSave: (payload: DieselLogPayload, consumed: number) => Promise<void>;
  onCommitted: (message: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const today = istToday();
  const [step, setStep] = useState(0); // 0..3 fields, 4 = check and commit
  const [date, setDate] = useState(today);
  const [vals, setVals] = useState({ hours: '', kwh: '', level: '', added: '0' });
  const [notes, setNotes] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const genReadings = useMemo(
    () =>
      readings
        .filter((r) => r.generator_id === generator?.id)
        .sort((a, b) => {
          const da = a.reading_date || '';
          const db = b.reading_date || '';
          if (da !== db) return da < db ? 1 : -1;
          return (a.created_at || '') < (b.created_at || '') ? 1 : -1;
        }),
    [readings, generator?.id],
  );

  const open = useMemo(() => {
    const before = genReadings.find((r) => (r.reading_date || '') < date);
    const current = genReadings.find((r) => (r.reading_date || '') === date);
    if (before) return { hours: Number(before.closing_hours) || 0, kwh: Number(before.closing_kwh) || 0, level: Number(before.closing_diesel_level) || 0 };
    if (current) return { hours: Number(current.opening_hours) || 0, kwh: Number(current.opening_kwh) || 0, level: Number(current.opening_diesel_level) || 0 };
    if (genReadings.length === 0 && generator)
      return { hours: Number(generator.initial_run_hours) || 0, kwh: Number(generator.initial_kwh_reading) || 0, level: Number(generator.initial_diesel_level) || 0 };
    return { hours: 0, kwh: 0, level: 0 };
  }, [genReadings, date, generator]);

  const existing = genReadings.find((r) => (r.reading_date || '') === date) ?? null;

  // Reset on open; pre-fill when the date already has a log (saving again updates it, like the old card).
  useEffect(() => {
    if (!visible) return;
    setStep(0);
    setDate(today);
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, generator?.id]);
  useEffect(() => {
    if (!visible) return;
    setVals(
      existing
        ? {
            hours: String(existing.closing_hours ?? ''),
            kwh: existing.closing_kwh != null ? String(existing.closing_kwh) : '',
            level: String(existing.closing_diesel_level ?? ''),
            added: existing.diesel_added_litres ? String(existing.diesel_added_litres) : '0',
          }
        : { hours: '', kwh: '', level: '', added: '0' },
    );
    setNotes(existing?.notes ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, date, generator?.id]);

  const num = (v: string) => (v === '' || v === '.' ? NaN : parseFloat(v));
  const h = num(vals.hours);
  const k = num(vals.kwh);
  const lvl = num(vals.level);
  const add = vals.added === '' ? 0 : num(vals.added);
  const cap = Number(generator?.tank_capacity_litres) || 0;
  const consumed = !isNaN(lvl) ? computeConsumedLitres(open.level, isNaN(add) ? 0 : add, lvl) : 0;
  const runH = !isNaN(h) ? Math.max(0, h - open.hours) : 0;
  const tariff = generator ? pickActiveTariffs(tariffs, date)[generator.id] ?? null : null;

  const blockFor = (i: number): string | null => {
    if (i === 0) {
      if (isNaN(h)) return null;
      return h < open.hours ? `Run hours must be at least the opening (${fmtFlex(open.hours, 1)} h)` : null;
    }
    if (i === 1) {
      if (isNaN(k)) return null;
      return k < open.kwh ? `Energy must be at least the opening (${fmtFlex(open.kwh, 2)} kWh)` : null;
    }
    if (i === 2) return !isNaN(lvl) && lvl < 0 ? 'Closing level cannot be negative' : null;
    if (i === 3) return isNaN(add) || add < 0 ? 'Added litres cannot be negative' : null;
    return null;
  };
  const filled = (i: number) => (i === 0 ? !isNaN(h) : i === 1 ? !isNaN(k) : i === 2 ? !isNaN(lvl) : !isNaN(add));
  const okFor = (i: number) => filled(i) && !blockFor(i);
  const allOk = [0, 1, 2, 3].every(okFor);

  const overCap = !isNaN(lvl) && cap > 0 && lvl > cap;
  const aboveAvailable = !isNaN(lvl) && !isNaN(add) && lvl > open.level + add + 1e-9;
  const anomaly = !!average && consumed > average * 1.25;

  const setField = (v: string) => {
    setErr(null);
    const key = FIELDS[step].key;
    setVals((p) => ({ ...p, [key]: v }));
  };

  const commit = async () => {
    if (!generator || !allOk || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await onSave(
        {
          generator_id: generator.id,
          property_id: generator.property_id,
          reading_date: date,
          opening_hours: open.hours,
          closing_hours: h,
          opening_kwh: open.kwh,
          closing_kwh: k,
          opening_diesel_level: open.level,
          closing_diesel_level: lvl,
          diesel_added_litres: isNaN(add) ? 0 : add,
          notes: notes.trim() || null,
        },
        consumed,
      );
      haptics.success();
      onCommitted(`Daily log committed for ${generator.name}`);
      onClose();
    } catch (e) {
      haptics.error();
      setErr(saveErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!generator) return null;
  const dateLabel = fmtDay(date).toUpperCase();
  const back = () => (step === 0 ? onClose() : setStep(step - 1));

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={back} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: OC.bg }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 24 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {step < 4 ? (
              <>
                <FlowHead eyebrow={`Field ${step + 1} of 4 · ${dateLabel}`} title={`${generator.name} · Daily log`} onBack={back} onEyebrow={() => setDateOpen(true)} />
                <StepBars total={4} current={step} />
                <BigEntry label={FIELDS[step].label} value={groupTyped(vals[FIELDS[step].key])} unit={FIELDS[step].unit} />
                <Keypad value={vals[FIELDS[step].key]} onChange={setField} />
                <Text style={s.opening}>
                  {step === 0
                    ? `Opening: ${fmtFlex(open.hours, 1)} h`
                    : step === 1
                      ? `Opening: ${fmtFlex(open.kwh, 2)} kWh`
                      : step === 2
                        ? `Opening: ${fmtFlex(open.level, 1)} L${cap ? ` · tank ${fmtFlex(cap)} L` : ''}`
                        : 'Litres put into the tank today, 0 if none'}
                </Text>
                <View style={{ gap: 10, marginTop: 14 }}>
                  {blockFor(step) ? <NavyBanner text={blockFor(step)!} action="Fix" onAction={() => setField('')} /> : null}
                  {step === 2 && overCap ? <AmberNote text={`Exceeds tank capacity (${fmtFlex(cap)} L). You can still continue.`} action="Fix" onAction={() => setField('')} /> : null}
                  {step === 3 && aboveAvailable ? <AmberNote text={`Closing level is above opening + added (${fmtFlex(open.level + (isNaN(add) ? 0 : add), 1)} L). Check the refill.`} /> : null}
                </View>
              </>
            ) : (
              <>
                <FlowHead eyebrow={`${generator.name} · ${dateLabel}`} title="Check and commit" onBack={back} onEyebrow={() => setDateOpen(true)} />
                <View style={s.card}>
                  <CheckRow label="Run hours" sub={`Opening ${fmtFlex(open.hours, 1)}`} value={`${fmtFlex(h, 1)} h`} onPress={() => setStep(0)} />
                  <CheckRow label="Energy" sub={`Opening ${fmtFlex(open.kwh, 2)}`} value={`${fmtFlex(k, 2)} kWh`} onPress={() => setStep(1)} sep />
                  <CheckRow label="Closing level" sub={cap ? `Capacity ${fmtFlex(cap)} L` : 'Tank capacity not set'} value={`${fmtFlex(lvl, 1)} L`} onPress={() => setStep(2)} sep warn={overCap} />
                  <CheckRow label="Added today" sub="Refill" value={`${fmtFlex(isNaN(add) ? 0 : add, 1)} L`} onPress={() => setStep(3)} sep />
                </View>
                <View style={[s.card, { padding: 18, marginTop: 14, gap: 14 }]}>
                  <View style={s.sumRow}>
                    <Text style={s.sumLabel}>Used today</Text>
                    <Text style={s.sumVal}>{fmtFlex(consumed, 1)} L</Text>
                  </View>
                  <View style={s.sumRow}>
                    <Text style={s.sumLabel}>Run time</Text>
                    <Text style={s.sumVal}>
                      {fmtFlex(runH, 1)} h{runH > 0 ? ` · ${fmtFlex(consumed / runH, 1)} L/hr` : ''}
                    </Text>
                  </View>
                  {tariff ? (
                    <View style={s.sumRow}>
                      <Text style={s.sumLabel}>Cost at ₹{fmtFlex(tariff.cost_per_litre, 2)}/L</Text>
                      <Text style={s.sumVal}>₹{fmtFlex(consumed * (Number(tariff.cost_per_litre) || 0), 0)}</Text>
                    </View>
                  ) : null}
                </View>
                <View style={{ gap: 10, marginTop: 14 }}>
                  {!tariff ? <AmberNote text="No active tariff found for this DG. The log saves without a cost." /> : null}
                  {overCap ? <AmberNote text={`Closing level exceeds tank capacity (${fmtFlex(cap)} L).`} /> : null}
                  {aboveAvailable ? <AmberNote text={`Closing level is above opening + added (${fmtFlex(open.level + (isNaN(add) ? 0 : add), 1)} L).`} /> : null}
                  {anomaly ? <AmberNote text={`${fmtFlex(consumed, 1)} L is more than 1.25× this DG's 30-day average (${fmtFlex(average, 1)} L). It will be flagged.`} /> : null}
                  {existing ? <AmberNote text={`A log already exists for ${fmtDay(date)}. Committing updates it.`} /> : null}
                  {err ? <NavyBanner text={err} action="Retry" onAction={commit} /> : null}
                </View>
                <Text style={[s.sumLabel, { marginTop: 16, marginBottom: 6, marginLeft: 4 }]}>Notes (optional)</Text>
                <TextInput value={notes} onChangeText={setNotes} placeholder="Anything to note about today's run" placeholderTextColor="#A9B6C3" style={s.notes} multiline accessibilityLabel="Notes" />
              </>
            )}
          </ScrollView>
          {step < 4 ? (
            <FooterBar ghost="Back" onGhost={back} primary={step === 3 ? 'Check' : 'Next field'} onPrimary={() => setStep(step + 1)} primaryDisabled={!okFor(step)} />
          ) : (
            <FooterBar primary={existing ? 'Update daily log' : 'Commit daily log'} onPrimary={commit} primaryDisabled={!allOk} busy={busy} />
          )}
        </KeyboardAvoidingView>
        <DateSheet
          visible={dateOpen}
          value={date}
          max={today}
          onClose={() => setDateOpen(false)}
          onPick={(d) => {
            setDate(d);
            setDateOpen(false);
            setStep(0);
          }}
        />
      </View>
    </Modal>
  );
}

function CheckRow({ label, sub, value, onPress, sep, warn }: { label: string; sub: string; value: string; onPress: () => void; sep?: boolean; warn?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.checkRow, sep && { borderTopWidth: 1, borderTopColor: OC.hairline }, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`${label} ${value}, change`}>
      <View style={{ flex: 1 }}>
        <Text style={s.checkLabel}>{label}</Text>
        <Text style={s.checkSub}>{sub}</Text>
      </View>
      <Text style={[s.checkVal, warn && { color: '#B45309' }]}>{value}</Text>
      <ChevronRight size={16} color={OC.textSoft} style={{ marginLeft: 6 }} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  opening: { fontFamily: OF.body, fontSize: 14, color: '#8EA2B5', textAlign: 'center', marginTop: 12 },
  card: { backgroundColor: '#fff', borderRadius: 24, ...shadowCard },
  checkRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 15 },
  checkLabel: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  checkSub: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5', marginTop: 2 },
  checkVal: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  sumRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sumLabel: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
  sumVal: { fontFamily: OF.display, fontSize: 20, color: OC.text },
  notes: { minHeight: 64, backgroundColor: '#fff', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, fontFamily: OF.body, fontSize: 14, color: OC.text, textAlignVertical: 'top', ...shadowCard },
});

