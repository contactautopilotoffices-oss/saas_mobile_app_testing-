// @ts-nocheck
/**
 * A PO's payment plan: its payment terms as milestones. Port of web PoPaymentPlan.tsx.
 *
 *   draft      the reader's proposal (or a saved draft). Purchase checks it and confirms.
 *   confirmed  Purchase has vouched for it. A milestone can now be tapped when it falls due.
 *
 * Tapping a milestone marks it DUE and tells Accounts. It creates no payment. When the PO's terms
 * say nothing, Purchase picks a preset or builds the plan here. Same validation, presets, GST row,
 * 100% rule, early-mark reason, undo "due" and work-on-site log as web. The web "Mark this payment
 * due" dialog is shown as a panel at the top of this sheet (no sheet on top of a sheet).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, Field, Btn, Chip, usePalette, toneText } from '@/components/procurement/CatalogUi';
import { FinanceError } from '@/services/financeApi';
import { getSchedule, saveSchedule, milestoneAction, recordProgress } from '@/services/invoiceService';
import { inr, shortDate, TRIGGER_LABEL, istDate } from './invoiceLogic';
import { Pill, ErrorLine, Empty, Note, SmallBtn, LinkText, Loading, SectionTitle, DateInput, errText, s, ACCENT, SUCCESS, WARN, DANGER } from './invoiceUi';

const TRIGGERS = Object.keys(TRIGGER_LABEL);
const today = () => istDate();
const BASES: [string, string][] = [['basic', 'Basic'], ['gst', 'GST'], ['total', 'Whole PO']];

export default function PoPaymentPlan({ orgId, poId, poNumber, onClose, onChanged }: {
  orgId: string; poId: string | null; poNumber: string; onClose: () => void; onChanged?: () => void;
}) {
  const p = usePalette();
  const last = useRef<{ id: string; num: string } | null>(null);
  if (poId) last.current = { id: poId, num: poNumber };
  const pid = poId || last.current?.id;
  const pnum = poId ? poNumber : last.current?.num ?? '';

  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [editing, setEditing] = useState<any[] | null>(null);
  const [picked, setPicked] = useState<any>(null);
  const [note, setNote] = useState('');
  const [log, setLog] = useState({ kind: 'progress', pct: '', on: today(), note: '' });
  const [showTerms, setShowTerms] = useState(false);

  const load = useCallback(async () => {
    if (!pid) return;
    try { setD(await getSchedule(orgId, pid)); setError(null); } catch (e) { setError(errText(e)); }
  }, [orgId, pid]);
  useEffect(() => {
    if (!poId) return;
    setD(null); setError(null); setEditing(null); setPicked(null); setNote(''); setShowTerms(false);
    setLog({ kind: 'progress', pct: '', on: today(), note: '' });
    load();
  }, [poId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (d ? (d.schedule ? d.milestones : d.proposal?.milestones ?? []) : []), [d]);
  const confirmed = d?.schedule?.status === 'confirmed';
  const warnings = d?.schedule ? d.schedule.warnings : d?.proposal?.warnings ?? [];
  const notes = d?.schedule ? d.schedule.notes : d?.proposal?.notes ?? [];
  const noTerms = !!d && !d.schedule && (d.proposal?.status === 'none' || !d.proposal?.milestones.length);

  const run = async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try { await fn(); await load(); onChanged?.(); } catch (e) { setError(errText(e)); } finally { busyRef.current = false; setBusy(false); }
  };

  // Inputs keep what was typed (so "12." can become "12.5"); the numbers go out as numbers, as on web.
  const save = (rows: any[], confirm: boolean, source: 'parsed' | 'manual') => run(async () => {
    const milestones = rows.map((m) => ({ ...m, ...(typeof m.percent === 'string' ? { percent: Number(m.percent || 0) } : {}), ...(typeof m.amount === 'string' ? { amount: Number(m.amount || 0) } : {}) }));
    await saveSchedule(orgId, pid, { confirm, source, milestones });
    setEditing(null);
  });

  const markDue = (m: any, override = false) => run(async () => {
    try {
      await milestoneAction(orgId, m.id, { action: 'mark_due', note, override });
      setPicked(null); setNote('');
    } catch (e) {
      if (e instanceof FinanceError && e.body?.error === 'not_reached') { setPicked({ ...m, due_early: true }); throw new Error(e.message); }
      throw e;
    }
  });

  const recordLog = () => run(async () => {
    await recordProgress(orgId, { po_id: pid, kind: log.kind, progress_pct: log.kind === 'progress' ? Number(log.pct) : undefined, recorded_on: log.on, note: log.note });
    setLog({ ...log, pct: '', note: '' });
  });

  const t = (c: string) => toneText(c, p.isDark);
  let body = null;

  if (!d) body = error ? <ErrorLine message={error} /> : <Loading />;
  else {
    const basicTotal = d.basic_value;
    const startEdit = (rows) => setEditing(rows.map((m) => ({ label: m.label, basis: m.basis, percent: m.percent, amount: m.amount, trigger: m.trigger, progress_pct: m.progress_pct, due_within_days: m.due_within_days })));
    const fromPreset = (key: string) => {
      const pr = d.presets.find((x) => x.key === key);
      if (!pr) return;
      const base = d.basic_value ?? d.po.po_amount ?? 0;
      const rows = pr.milestones.map((m) => ({ label: m.label, basis: d.basic_value ? 'basic' : 'total', percent: m.percent, amount: Math.round(base * m.percent) / 100, trigger: m.trigger, progress_pct: m.progress_pct ?? null, due_within_days: null }));
      if (d.basic_value && d.po.po_amount && d.po.po_amount - d.basic_value > 1) rows.push({ label: 'GST against invoice', basis: 'gst', percent: 100, amount: Math.round((d.po.po_amount - d.basic_value) * 100) / 100, trigger: 'on_invoice', progress_pct: null, due_within_days: null });
      setEditing(rows);
    };
    const pctSum = editing ? editing.filter((m) => m.basis !== 'gst').reduce((a, m) => a + Number(m.percent || 0), 0) : 0;

    body = (
      <View>
        <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 6 }}>{d.po.vendor_name} · {d.po.project_name ?? '—'} · PO {inr(d.po.po_amount)}{basicTotal ? ` (basic ${inr(basicTotal)})` : ''}</Text>
        <View style={[s.row, { marginBottom: 8 }]}>
          {d.schedule ? <Pill tone={confirmed ? 'green' : 'amber'}>{confirmed ? 'Confirmed' : 'Draft, not confirmed'}</Pill> : <Pill tone={noTerms ? 'grey' : 'amber'}>{noTerms ? 'No terms found' : 'Proposed from the PO terms'}</Pill>}
          {d.schedule?.source === 'manual' && <Pill tone="blue">Set by Purchase</Pill>}
        </View>

        {/* mark due (web: a dialog over the plan) */}
        {picked && (
          <View style={{ borderWidth: 1, borderColor: ACCENT, borderRadius: 14, padding: 12, marginBottom: 12 }}>
            <SectionTitle>Mark this payment due</SectionTitle>
            <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 6 }}><Text style={{ fontFamily: 'Urbanist-Bold' }}>{picked.percent}% · {inr(picked.amount)}</Text> — {picked.label}</Text>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 8 }}>This tells Accounts the payment is due. It does not create or approve a payment; Accounts raises and aligns it in the Payment Tracker.</Text>
            {picked.due_early && <Note tone="amber">This stage is not recorded as reached yet, so it will be flagged as marked early. A reason is required.</Note>}
            <Field label={picked.due_early ? 'Reason (required)' : 'Note for Accounts (optional)'} value={note} onChangeText={setNote} />
            <ErrorLine message={error} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn label="Mark due and tell Accounts" disabled={busy || (!!picked.due_early && note.trim().length < 5)} loading={busy} onPress={() => markDue(picked, !!picked.due_early)} style={{ flex: 1 }} />
              <SmallBtn label="Cancel" onPress={() => setPicked(null)} />
            </View>
          </View>
        )}
        {!picked && <ErrorLine message={error} />}

        {!!warnings.length && (
          <Note tone="amber">
            <Text style={{ color: t(WARN), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>⚠ Check before confirming</Text>
            {warnings.map((w, i) => <Text key={i} style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 }}>• {w}</Text>)}
          </Note>
        )}
        {!!notes.length && <View style={{ marginBottom: 10 }}>{notes.map((w, i) => <Text key={i} style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>{w}</Text>)}</View>}

        {/* the timeline */}
        {!editing && !noTerms && (
          <View style={{ marginBottom: 14 }}>
            <SectionTitle>Milestones</SectionTitle>
            {shown.map((m, i) => {
              const reached = !!m.reached?.date;
              const isDue = m.state === 'due';
              const clickable = confirmed && !isDue && d.can_edit && !!m.id;
              const bc = isDue ? SUCCESS : reached ? ACCENT : null;
              return (
                <View key={m.id ?? i} style={{ marginBottom: 8 }}>
                  <TouchableOpacity disabled={!clickable} activeOpacity={0.8} onPress={() => { setPicked(m); setNote(''); }}
                    style={{ flexDirection: 'row', borderWidth: 1, borderRadius: 12, padding: 10, borderColor: bc ? bc + '66' : p.border, backgroundColor: bc ? bc + '0D' : 'transparent' }}>
                    <Ionicons name={isDue ? 'checkmark-circle' : reached ? 'time-outline' : 'ellipse-outline'} size={20} color={isDue ? t(SUCCESS) : reached ? t(ACCENT) : p.muted} style={{ marginTop: 1 }} />
                    <View style={{ flex: 1, marginLeft: 10 }}>
                      <View style={s.row}>
                        <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 13, marginRight: 6, marginBottom: 4 }}>{m.percent}% · {inr(m.amount)}</Text>
                        <Pill>{TRIGGER_LABEL[m.trigger]}{m.trigger === 'on_progress' ? ` ${m.progress_pct}%` : ''}</Pill>
                        {m.basis === 'gst' && <Pill tone="blue">GST</Pill>}
                        {m.due_within_days != null && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 4 }}>within {m.due_within_days} days</Text>}
                      </View>
                      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>{m.label}</Text>
                      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 }}>
                        {isDue ? <Text style={{ fontFamily: 'Urbanist-Bold', color: t(SUCCESS) }}>Marked due{m.due_early ? ' early' : ''}. Accounts has been told.</Text>
                          : reached ? `Reached ${shortDate(m.reached.date)}${clickable ? ' · tap to mark it due' : ''}`
                            : m.reached?.auto === false ? 'Not tracked automatically' : 'Waiting for this to be recorded'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                  {isDue && m.id && d.can_edit && (
                    <LinkText label="Undo “due” (lets you change the schedule)" disabled={busy} style={{ marginLeft: 40, marginTop: 4, fontFamily: 'Urbanist-Regular', fontSize: 11 }}
                      onPress={() => run(async () => { await milestoneAction(orgId, m.id, { action: 'reopen' }); })} />
                  )}
                </View>
              );
            })}
            {!confirmed && d.can_edit && (
              <View style={{ gap: 8, marginTop: 4 }}>
                <Btn label={warnings.length ? 'Confirm anyway' : 'Confirm schedule'} disabled={busy} loading={busy} onPress={() => save(shown, true, d.schedule?.source ?? 'parsed')} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <SmallBtn icon="pencil" label="Edit" onPress={() => startEdit(shown)} />
                  {!d.schedule && <SmallBtn label="Save as draft" disabled={busy} onPress={() => save(shown, false, 'parsed')} />}
                </View>
              </View>
            )}
            {confirmed && d.can_edit && <LinkText label="Change the schedule" onPress={() => startEdit(shown)} style={{ marginTop: 4 }} />}
            {!d.can_edit && !confirmed && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 }}>Only Purchase can confirm or change this.</Text>}
          </View>
        )}

        {noTerms && !editing && (
          <View style={{ marginBottom: 14 }}>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 8 }}>The PO text has no payment percentages. {d.can_edit ? 'Pick a standard plan to start from, then adjust it.' : 'Purchase needs to set one.'}</Text>
            {d.can_edit && (
              <View style={[s.row, { gap: 8 }]}>
                {d.presets.map((pr) => <SmallBtn key={pr.key} label={pr.label} onPress={() => fromPreset(pr.key)} />)}
                <SmallBtn icon="add" label="Build my own" onPress={() => setEditing([{ label: '', basis: 'basic', percent: 100, amount: basicTotal ?? d.po.po_amount ?? 0, trigger: 'on_po', progress_pct: null, due_within_days: null }])} />
              </View>
            )}
          </View>
        )}

        {/* editor */}
        {editing && (
          <View style={{ marginBottom: 14 }}>
            <SectionTitle>Edit the schedule</SectionTitle>
            <View style={[s.row, { marginBottom: 8 }]}>
              <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, marginRight: 8 }}>Start from:</Text>
              {d.presets.map((pr) => <LinkText key={pr.key} label={pr.label} onPress={() => fromPreset(pr.key)} style={{ marginRight: 10 }} />)}
            </View>
            {editing.map((m, i) => {
              const set = (patch) => setEditing((rows) => rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              const ref = m.basis === 'gst' ? (basicTotal && d.po.po_amount ? d.po.po_amount - basicTotal : null) : m.basis === 'basic' ? basicTotal : d.po.po_amount;
              return (
                <View key={i} style={{ borderWidth: 1, borderColor: p.border, borderRadius: 12, padding: 10, marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <Text style={{ color: p.muted, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>Milestone {i + 1}</Text>
                    <SmallBtn icon="trash-outline" color={DANGER} onPress={() => setEditing((rows) => rows.filter((_, j) => j !== i))} />
                  </View>
                  <Field label="What it pays for" value={m.label} onChangeText={(v) => set({ label: v })} style={{ marginBottom: 8 }} />
                  <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase', marginBottom: 6 }}>Of</Text>
                  <View style={s.row}>{BASES.map(([k, l]) => <Chip key={k} small label={l} active={m.basis === k} onPress={() => set({ basis: k })} />)}</View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Field label="%" keyboardType="decimal-pad" value={String(m.percent ?? '')} style={{ flex: 1, marginBottom: 8 }}
                      onChangeText={(v) => { const pc = Number(v); set({ percent: v, ...(ref != null ? { amount: Math.round(ref * pc) / 100 } : {}) }); }} />
                    <Field label="Amount" keyboardType="decimal-pad" value={String(m.amount ?? '')} style={{ flex: 1.4, marginBottom: 8 }} onChangeText={(v) => set({ amount: v })} />
                  </View>
                  <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase', marginBottom: 6 }}>Payable when</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {TRIGGERS.map((tr) => <Chip key={tr} small label={TRIGGER_LABEL[tr]} active={m.trigger === tr} onPress={() => set({ trigger: tr })} />)}
                  </ScrollView>
                  {m.trigger === 'on_progress' && (
                    <Field label="At % done" keyboardType="number-pad" value={m.progress_pct == null ? '' : String(m.progress_pct)} style={{ marginBottom: 0 }}
                      onChangeText={(v) => set({ progress_pct: v ? Number(v) : null })} />
                  )}
                </View>
              );
            })}
            <Text style={{ fontFamily: Math.abs(pctSum - 100) < 0.01 ? 'Urbanist-Regular' : 'Urbanist-Bold', fontSize: 12, marginBottom: 10, color: Math.abs(pctSum - 100) < 0.01 ? p.muted : t(DANGER) }}>
              Payment percentages add to {Math.round(pctSum * 100) / 100}% (GST rows are not counted). They must add to 100%.
            </Text>
            <View style={{ gap: 8 }}>
              <SmallBtn icon="add" label="Add milestone" style={{ alignSelf: 'flex-start' }} onPress={() => setEditing((rows) => [...rows, { label: '', basis: 'basic', percent: 0, amount: 0, trigger: 'other', progress_pct: null, due_within_days: null }])} />
              <Btn label="Save and confirm" disabled={busy} loading={busy} onPress={() => save(editing, true, 'manual')} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <SmallBtn label="Save as draft" disabled={busy} onPress={() => save(editing, false, 'manual')} style={{ flex: 1 }} />
                <SmallBtn label="Cancel" onPress={() => setEditing(null)} style={{ flex: 1 }} />
              </View>
            </View>
          </View>
        )}

        {/* progress timeline */}
        {(confirmed || !!d.schedule || !noTerms) && (
          <View style={{ marginBottom: 14 }}>
            <SectionTitle>Work on site</SectionTitle>
            {d.progress.length === 0 ? <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 8 }}>Nothing recorded yet. Record each stage as it is reached: that date is what each milestone above waits for.</Text> : (
              <View style={{ borderLeftWidth: 2, borderLeftColor: p.border, marginLeft: 4, marginBottom: 10 }}>
                {d.progress.map((x) => (
                  <View key={x.id} style={{ paddingLeft: 12, marginBottom: 8 }}>
                    <View style={{ position: 'absolute', left: -5, top: 6, width: 8, height: 8, borderRadius: 4, backgroundColor: ACCENT }} />
                    <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{x.kind === 'delivery' ? 'Material delivered' : `${x.progress_pct}% complete`}<Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12 }}> · {shortDate(x.recorded_on)}</Text></Text>
                    {x.note ? <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>{x.note}</Text> : null}
                  </View>
                ))}
              </View>
            )}
            {d.can_edit && (
              <View>
                <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase', marginBottom: 6 }}>What happened</Text>
                <View style={s.row}>
                  <Chip small label="Work % complete" active={log.kind === 'progress'} onPress={() => setLog({ ...log, kind: 'progress' })} />
                  <Chip small label="Material delivered" active={log.kind === 'delivery'} onPress={() => setLog({ ...log, kind: 'delivery' })} />
                </View>
                {log.kind === 'progress' && <Field label="% complete" keyboardType="number-pad" placeholder="25" value={log.pct} onChangeText={(v) => setLog({ ...log, pct: v })} />}
                <DateInput label="On" value={log.on} maxDate={today()} onChange={(v) => setLog({ ...log, on: v })} />
                <Field label="Note (optional)" value={log.note} onChangeText={(v) => setLog({ ...log, note: v })} />
                <Btn label="Record" disabled={busy || !log.on || (log.kind === 'progress' && log.pct === '')} loading={busy} onPress={recordLog} />
              </View>
            )}
          </View>
        )}

        {!!d.terms_text && (
          <View style={{ marginBottom: 10 }}>
            <LinkText label={`${showTerms ? 'Hide' : 'Show'} the terms text on the PO`} color={p.subtext} onPress={() => setShowTerms((v) => !v)} />
            {showTerms && <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, backgroundColor: p.input, borderRadius: 12, padding: 12, marginTop: 8 }}>{d.terms_text}</Text>}
          </View>
        )}
        {!shown.length && !editing && !noTerms && <Empty>No milestones.</Empty>}
      </View>
    );
  }

  return <Sheet visible={!!poId} title={d ? `Payment plan · ${d.po.po_number}` : `Payment plan · ${pnum}`} onClose={onClose}>{body}</Sheet>;
}
