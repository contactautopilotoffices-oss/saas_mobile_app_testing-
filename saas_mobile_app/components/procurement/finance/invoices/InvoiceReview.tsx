// @ts-nocheck
/**
 * One invoice: status, plain-words verdict, the ordered checks against the PO (resolve with a
 * reason), what the invoice says (view / correct values and lines), history, and the review
 * actions (accept, re-check, read again, ask vendor to resubmit, reject).
 * Port of web InvoiceReview.tsx; the web modal becomes a bottom sheet, tables become cards.
 * Caps come from the invoice detail route (d.caps), exactly as web reads them.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { Sheet, Field, Btn, usePalette, toneText } from '@/components/procurement/CatalogUi';
import { FinanceError } from '@/services/financeApi';
import { getInvoice, invoiceAction } from '@/services/invoiceService';
import { inr, shortDate, dateTime, label, matchTone, reviewTone, reasonFor, RULE_LABELS, STAGE_STEPS } from './invoiceLogic';
import {
  Pill, ErrorLine, Note, SmallBtn, LinkText, SectionTitle, DateInput, Loading, errText, ask, s,
  ACCENT, DANGER, SUCCESS, WARN, INFO,
} from './invoiceUi';

/** The order the checks are read in: the PO first, then who, then what, then the money. */
const FLOW: [string, string][] = [
  ['PO_ELIGIBLE', 'PO is approved and open'], ['EXTRACTION_CONFIDENCE', 'Invoice read clearly'], ['VENDOR_MATCH', 'Vendor is the PO vendor'],
  ['INVOICE_IDENTITY', 'Invoice number and date present'], ['DUPLICATE_CHECK', 'Not received before'], ['LINE_ITEM_MAPPING', 'Lines match PO lines'],
  ['QUANTITY_CHECK', 'Quantities within the PO'], ['UNIT_RATE_CHECK', 'Rates as on the PO'], ['TAX_CHECK', 'Tax adds up'],
  ['TOTAL_CHECK', 'Totals add up'], ['PO_BALANCE_CHECK', 'Within what is left on the PO'], ['EXTRA_CHARGES_CHECK', 'No unexpected charges'],
  ['DOCUMENT_TRUNCATED', 'Whole document read'],
];

const HEADER_FIELDS: [string, string, 'text' | 'number' | 'date'][] = [
  ['invoice_number', 'Invoice number', 'text'], ['invoice_date', 'Invoice date', 'date'], ['vendor_gstin_read', 'Vendor GSTIN', 'text'],
  ['taxable_amount', 'Taxable amount', 'number'], ['tax_amount', 'Tax', 'number'], ['other_charges', 'Other charges', 'number'],
  ['discount_amount', 'Discount', 'number'], ['invoice_total', 'Invoice total', 'number'],
];
const LINE_FIELDS: [string, string, 'text' | 'number'][] = [
  ['description', 'Description', 'text'], ['quantity', 'Qty', 'number'], ['unit', 'Unit', 'text'], ['unit_rate', 'Rate', 'number'],
  ['taxable_amount', 'Taxable', 'number'], ['tax_rate', 'Tax %', 'number'], ['tax_amount', 'Tax', 'number'], ['line_total', 'Total', 'number'],
];

const fmt = (v: unknown) => (v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export default function InvoiceReview({ orgId, invoiceId, onClose, onChanged }: {
  orgId: string; invoiceId: string | null; onClose: () => void; onChanged: () => void;
}) {
  const p = usePalette();
  // Keep the last invoice on screen while the sheet slides out.
  const lastId = useRef<string | null>(null);
  if (invoiceId) lastId.current = invoiceId;
  const id = invoiceId || lastId.current;

  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [editing, setEditing] = useState(false);
  const [header, setHeader] = useState<Record<string, any>>({});
  const [lines, setLines] = useState<any[]>([]);
  const [reason, setReason] = useState('');
  const [resolving, setResolving] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [decisionReason, setReasonText] = useState('');
  const [decision, setDecision] = useState<null | 'reject' | 'request_resubmission' | 'accept'>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [showValues, setShowValues] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try { const x = await getInvoice(orgId, id); setD(x); setError(null); } catch (e) { setError(errText(e)); }
  }, [id, orgId]);

  // A new invoice: start clean.
  useEffect(() => {
    if (!invoiceId) return;
    setD(null); setError(null); setEditing(false); setResolving(null); setDecision(null); setShowAudit(false); setShowValues(false);
    load();
  }, [invoiceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A fresh upload is read in the background: look again every couple of seconds until the verdict lands.
  const inFlight = !!d && (['pending', 'processing'].includes(d.invoice.extraction_status) || ['received', 'reading', 'checking'].includes(d.summary?.stage ?? ''));
  useEffect(() => {
    if (!inFlight || !invoiceId) return;
    const t = setTimeout(load, 2500);
    return () => clearTimeout(t);
  }, [inFlight, d, load, invoiceId]);

  const run = async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try { await fn(); await load(); onChanged(); } catch (e) { setError(errText(e)); } finally { busyRef.current = false; setBusy(false); }
  };
  const post = (path: 'review' | 'revalidate' | 'process', body: Record<string, unknown> = {}) => invoiceAction(orgId, id, path, body);

  const startEdit = () => {
    if (!d) return;
    setHeader(Object.fromEntries(HEADER_FIELDS.map(([k]) => [k, d.invoice[k] ?? ''])));
    setLines(d.lines.map((l) => ({ ...l })));
    setReason(''); setEditing(true);
  };
  const saveEdit = () => run(async () => {
    await post('review', { action: 'correct', reason, header, lines });
    setEditing(false);
  });

  const poLineName = useMemo(() => new Map((d?.po_lines ?? []).map((x) => [x.id, x.name ?? 'PO line'])), [d]);
  const steps = useMemo(() => FLOW.map(([code, lbl]) => {
    const rows = (d?.rules ?? []).filter((r) => r.rule_code === code);
    const live = rows.filter((r) => r.outcome !== 'pass' && !r.resolved_at);
    const state = !rows.length ? 'none' : live.some((r) => r.outcome === 'fail') ? 'fail' : live.some((r) => r.outcome === 'unknown') ? 'unknown' : 'pass';
    return { code, label: lbl, state, rows: rows.filter((r) => r.outcome !== 'pass'), resolved: rows.filter((r) => r.resolved_at).length };
  }), [d]);

  const inv = d?.invoice;
  const title = d ? `Invoice ${inv.invoice_number ?? '(no number)'} · PO ${d.po?.po_number ?? ''}` : 'Invoice';
  const finished = !!inv && ['accepted', 'rejected', 'resubmission_required'].includes(inv.review_status);
  const reading = !!inv && ['pending', 'processing'].includes(inv.extraction_status);
  const doc = d?.documents?.[0];
  const t = (c: string) => toneText(c, p.isDark);

  const readAgain = () => run(async () => {
    try { await post('process'); } catch (e) {
      if (e instanceof FinanceError && e.body?.needs_confirmation && (await ask('This will overwrite the corrections made by a person. Continue?'))) await post('process', { discard_corrections: true });
      else throw e;
    }
  });

  return (
    <Sheet visible={!!invoiceId} title={title} onClose={onClose}>
      {!d ? (error ? <ErrorLine message={error} /> : <Loading />) : (
        <View>
          {/* status strip */}
          <View style={[s.row, { marginBottom: 6 }]}>
            <Pill tone={matchTone(inv.match_status)}>{reading ? 'Reading…' : label(inv.match_status)}</Pill>
            <Pill tone={reviewTone(inv.review_status)}>{label(inv.review_status)}</Pill>
            {inv.extraction_status === 'failed' && <Pill tone="red">Could not read</Pill>}
            {inv.corrected_at && <Pill tone="blue">Corrected by a person</Pill>}
          </View>
          {!!d.po?.vendor_name && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 8 }}>{d.po.vendor_name}</Text>}
          {doc?.signed_url ? <SmallBtn icon="open-outline" label="Open original" onPress={() => WebBrowser.openBrowserAsync(doc.signed_url).catch(() => {})} style={{ alignSelf: 'flex-start', marginBottom: 10 }} /> : null}

          {inFlight && d.summary && <StepProgress stage={d.summary.stage} />}
          {!inFlight && d.summary && inv.match_status !== 'pending' && (
            d.summary.reasons.length === 0 ? (
              <Note tone="green"><View style={{ flexDirection: 'row', alignItems: 'center' }}><Ionicons name="checkmark-circle" size={16} color={t(SUCCESS)} /><Text style={{ fontFamily: 'Urbanist-Bold', color: t(SUCCESS), marginLeft: 6, flex: 1 }}>{d.summary.headline}</Text></View></Note>
            ) : (
              <Note tone="amber">
                <View style={{ flexDirection: 'row', alignItems: 'center' }}><Ionicons name="warning" size={16} color={t(WARN)} /><Text style={{ fontFamily: 'Urbanist-Bold', color: t(WARN), marginLeft: 6, flex: 1 }}>{d.summary.headline}</Text></View>
                {d.summary.reasons.map((r) => <Text key={r} style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 4 }}>· {r}</Text>)}
                {d.summary.next ? <Text style={{ color: t(WARN), fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 6 }}>{d.summary.next}</Text> : null}
              </Note>
            )
          )}
          {inv.extraction_error ? <Note tone="red">{`Reading failed: ${inv.extraction_error}. Enter the values yourself with Edit, or try Read again.`}</Note> : null}
          {inv.review_note ? <Note tone="grey">{`Note: ${inv.review_note}`}</Note> : null}
          <ErrorLine message={error} />

          {/* checks */}
          <SectionTitle style={{ marginTop: 6 }}>Checks against the PO</SectionTitle>
          {!d.rules.length && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 10 }}>{reading ? 'Waiting for the invoice to be read…' : 'No checks have run yet.'}</Text>}
          {d.rules.length > 0 && (
            <View style={{ marginLeft: 11, borderLeftWidth: 2, borderLeftColor: p.border, marginBottom: 12 }}>
              {steps.map((st, i) => {
                const bg = st.state === 'pass' ? SUCCESS : st.state === 'fail' ? DANGER : st.state === 'unknown' ? WARN : null;
                return (
                  <View key={st.code} style={{ paddingLeft: 18, paddingBottom: 12 }}>
                    <View style={{ position: 'absolute', left: -13, top: 0, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: bg || p.sheet, borderWidth: bg ? 0 : 1, borderColor: p.border }}>
                      <Text style={{ color: bg ? '#FFF' : p.muted, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>{st.state === 'pass' ? '✓' : st.state === 'fail' ? '✗' : st.state === 'unknown' ? '?' : i + 1}</Text>
                    </View>
                    <Text style={{ fontFamily: st.state === 'pass' || st.state === 'none' ? 'Urbanist-Regular' : 'Urbanist-Bold', fontSize: 13, color: st.state === 'pass' || st.state === 'none' ? p.subtext : p.text, marginTop: 3 }}>
                      {st.label}
                      {st.state === 'pass' ? <Text style={{ color: t(SUCCESS), fontFamily: 'Urbanist-Regular', fontSize: 11 }}>  ok</Text> : null}
                      {st.state === 'none' ? <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>  not checked</Text> : null}
                      {st.resolved > 0 ? <Text style={{ color: t(INFO), fontFamily: 'Urbanist-Regular', fontSize: 11 }}>  {st.resolved} resolved by a person</Text> : null}
                    </Text>
                    {st.state !== 'pass' && st.state !== 'none' && st.rows.map((r) => {
                      const canResolve = !finished && !r.resolved_at && (r.severity === 'blocking' || r.rule_code === 'DUPLICATE_CHECK' ? d.caps.can_resolve_blocking : d.caps.can_resolve_soft);
                      return (
                        <View key={r.id} style={{ marginTop: 6 }}>
                          <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>
                            {reasonFor(r)}
                            {r.resolved_at ? <Text style={{ color: t(INFO), fontFamily: 'Urbanist-Regular', fontSize: 12 }}> · resolved: {r.resolution_note}</Text> : null}
                          </Text>
                          {canResolve && (resolving === r.id ? (
                            <View style={{ marginTop: 6 }}>
                              <Field placeholder="Why is this acceptable?" value={note} onChangeText={setNote} style={{ marginBottom: 6 }} />
                              <View style={{ flexDirection: 'row', gap: 8 }}>
                                <Btn label="Resolve" disabled={busy || note.trim().length < 5} loading={busy} onPress={() => run(async () => { await post('review', { action: 'resolve', validation_id: r.id, note }); setResolving(null); setNote(''); })} style={{ flex: 1 }} />
                                <SmallBtn label="Cancel" onPress={() => setResolving(null)} />
                              </View>
                            </View>
                          ) : <LinkText label="Resolve with a reason" onPress={() => { setResolving(r.id); setNote(''); }} style={{ marginTop: 4 }} />)}
                        </View>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          )}

          {/* values */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text onPress={() => setShowValues((v) => !v)} style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>
              <Ionicons name={showValues || editing ? 'chevron-up' : 'chevron-down'} size={14} color={p.text} /> What the invoice says
            </Text>
            {!editing && !finished && d.caps.can_resolve_soft && <SmallBtn icon="pencil" label="Edit values" disabled={reading} onPress={() => { setShowValues(true); startEdit(); }} />}
          </View>
          {(showValues || editing) && (!editing ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {HEADER_FIELDS.map(([k, l, ty]) => (
                <View key={k} style={{ width: '50%', paddingRight: 8, marginBottom: 8 }}>
                  <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>{l}</Text>
                  <Text style={{ color: p.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{ty === 'number' ? inr(inv[k]) : ty === 'date' ? shortDate(inv[k]) : inv[k] ?? '—'}</Text>
                </View>
              ))}
            </View>
          ) : (
            <View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
                {HEADER_FIELDS.map(([k, l, ty]) => (
                  <View key={k} style={{ width: ty === 'text' ? '100%' : '50%', paddingHorizontal: 4 }}>
                    {ty === 'date'
                      ? <DateInput label={l} value={header[k] ? String(header[k]).slice(0, 10) : ''} onChange={(v) => setHeader((h) => ({ ...h, [k]: v }))} optional />
                      : <Field label={l} value={String(header[k] ?? '')} keyboardType={ty === 'number' ? 'decimal-pad' : 'default'} onChangeText={(v) => setHeader((h) => ({ ...h, [k]: v }))} />}
                  </View>
                ))}
              </View>
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 6 }}>Lines</Text>
              {lines.map((l, i) => (
                <View key={i} style={{ borderWidth: 1, borderColor: p.border, borderRadius: 12, padding: 10, marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <Text style={{ color: p.muted, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>Line {i + 1}</Text>
                    <SmallBtn icon="close" color={DANGER} onPress={() => setLines((ls) => ls.filter((_, j) => j !== i))} />
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
                    {LINE_FIELDS.map(([k, lbl, ty]) => (
                      <View key={k} style={{ width: k === 'description' ? '100%' : '50%', paddingHorizontal: 4 }}>
                        <Field label={lbl} value={String(l[k] ?? '')} keyboardType={ty === 'number' ? 'decimal-pad' : 'default'} style={{ marginBottom: 8 }}
                          onChangeText={(v) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, [k]: v } : x)))} />
                      </View>
                    ))}
                  </View>
                </View>
              ))}
              <SmallBtn icon="add" label="Add line" onPress={() => setLines((ls) => [...ls, { description: '' }])} style={{ alignSelf: 'flex-start', marginBottom: 12 }} />
              <Field label="What did you correct, and why?" value={reason} onChangeText={setReason} placeholder="e.g. total misread, checked against the PDF" />
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                <Btn label="Save and re-check" disabled={busy || reason.trim().length < 5} loading={busy} onPress={saveEdit} style={{ flex: 1 }} />
                <SmallBtn label="Cancel" onPress={() => setEditing(false)} />
              </View>
            </View>
          ))}

          {!editing && showValues && d.lines.length > 0 && (
            <View style={{ marginTop: 4, marginBottom: 8 }}>
              {d.lines.map((l) => {
                const po = d.po_lines.find((x) => x.id === l.po_line_item_id);
                return (
                  <View key={l.id} style={{ borderTopWidth: 1, borderTopColor: p.border, paddingVertical: 8 }}>
                    <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>{l.line_no}. {l.description}</Text>
                    <View style={[s.row, { marginTop: 4 }]}>
                      {l.po_line_item_id
                        ? <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, flex: 1 }}>{poLineName.get(l.po_line_item_id)} <Text style={{ color: p.muted }}>({fmt(po?.quantity)} @ {fmt(po?.rate)})</Text></Text>
                        : <Pill tone="amber">Not matched</Pill>}
                    </View>
                    <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 }}>Qty {fmt(l.quantity)} · Rate {fmt(l.unit_rate)} · Total {inr(l.line_total)}</Text>
                  </View>
                );
              })}
            </View>
          )}

          {/* history */}
          {(d.history.length > 0 || d.events.length > 0) && (
            <View style={{ marginTop: 6, marginBottom: 8 }}>
              <Text onPress={() => setShowAudit((v) => !v)} style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>
                <Ionicons name={showAudit ? 'chevron-up' : 'chevron-down'} size={13} color={p.subtext} /> History and audit trail
              </Text>
              {showAudit && (
                <View style={{ marginTop: 8 }}>
                  {d.history.length > 0 && (
                    <View style={{ marginBottom: 8 }}>
                      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Bold', fontSize: 11, marginBottom: 4 }}>Earlier checks that did not pass (kept on record)</Text>
                      {d.history.slice(0, 30).map((r) => <Text key={r.id} style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 2 }}>{shortDate(r.created_at)} · {RULE_LABELS[r.rule_code] ?? r.rule_code}: {r.explanation}</Text>)}
                    </View>
                  )}
                  {d.events.map((e) => (
                    <Text key={e.id} style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 2 }}>
                      {dateTime(e.created_at)} · <Text style={{ fontFamily: 'Urbanist-Bold' }}>{label(e.event_type)}</Text> · {e.actor_name ?? (e.event_type.startsWith('invoice_submitted') ? 'Vendor' : 'System')}{e.actor_role ? ` (${e.actor_role})` : ''}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          )}

          {/* actions */}
          {!finished && !editing && (
            <View style={{ borderTopWidth: 1, borderTopColor: p.border, paddingTop: 14, marginTop: 6 }}>
              {decision && decision !== 'accept' && (
                <View>
                  <Field placeholder="Reason" value={decisionReason} onChangeText={setReasonText} />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Btn color={DANGER} label={decision === 'reject' ? 'Reject invoice' : 'Ask vendor to resubmit'} disabled={busy || decisionReason.trim().length < 5} loading={busy}
                      onPress={() => run(async () => { await post('review', { action: decision, reason: decisionReason }); setDecision(null); setReasonText(''); })} style={{ flex: 1 }} />
                    <SmallBtn label="Cancel" onPress={() => setDecision(null)} />
                  </View>
                </View>
              )}
              {!decision && (
                <View style={{ gap: 8 }}>
                  {d.caps.can_accept && <Btn icon="checkmark" label="Accept invoice" disabled={busy || inv.match_status !== 'matched'} onPress={() => run(() => post('review', { action: 'accept' }))} />}
                  <View style={[s.row, { gap: 8 }]}>
                    {d.caps.can_resolve_soft && <SmallBtn icon="refresh" label="Re-check" disabled={busy || reading} onPress={() => run(() => post('revalidate'))} />}
                    {d.caps.can_resolve_soft && <SmallBtn label="Read again" disabled={busy || reading} onPress={readAgain} />}
                    {d.caps.can_resolve_soft && <SmallBtn label="Ask vendor to resubmit" onPress={() => { setDecision('request_resubmission'); setReasonText(''); }} />}
                    {d.caps.can_resolve_soft && <SmallBtn label="Reject" color={DANGER} onPress={() => { setDecision('reject'); setReasonText(''); }} />}
                  </View>
                  {busy ? <ActivityIndicator color={ACCENT} /> : null}
                </View>
              )}
              {d.caps.can_accept && inv.match_status !== 'matched' && !reading && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 8 }}>Accept unlocks once every open check is resolved or corrected.</Text>}
            </View>
          )}
        </View>
      )}
    </Sheet>
  );
}

/** Where the invoice is right now, in four plain steps. No detail on purpose. */
function StepProgress({ stage }: { stage: string }) {
  const p = usePalette();
  const at = Math.max(0, STAGE_STEPS.findIndex((x) => x.key === stage));
  return (
    <View accessibilityRole="progressbar" style={{ borderWidth: 1, borderColor: p.border, backgroundColor: p.input, borderRadius: 12, padding: 12, marginBottom: 10 }}>
      {STAGE_STEPS.map((step, i) => {
        const done = i < at, current = i === at;
        return (
          <View key={step.key} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: i < STAGE_STEPS.length - 1 ? 8 : 0 }}>
            <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? SUCCESS : current ? ACCENT : 'transparent', borderWidth: done || current ? 0 : 1, borderColor: p.border }}>
              {done ? <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 11 }}>✓</Text> : current ? <ActivityIndicator size="small" color="#FFF" style={{ transform: [{ scale: 0.6 }] }} /> : <Text style={{ color: p.muted, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>{i + 1}</Text>}
            </View>
            <Text style={{ marginLeft: 8, fontFamily: current ? 'Urbanist-Bold' : 'Urbanist-Regular', fontSize: 12, color: current ? p.text : done ? p.subtext : p.muted }}>{step.label}</Text>
          </View>
        );
      })}
    </View>
  );
}
