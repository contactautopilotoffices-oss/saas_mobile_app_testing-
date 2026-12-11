/**
 * Align payment — port of web components/accounts/AlignPaymentModal.tsx.
 *
 * Same rules as web: tranche % and amount kept in lockstep against po.po_amount (paise rounding),
 * the PO's payment plan (/api/po-schedule) offered as milestone terms, the invoice verdict
 * (/api/invoices/verdict) polled while the invoice is still being read (3 s, give up after 45 s),
 * a written reason required when the invoice does not agree, and the 409 duplicate warning with
 * an explicit "Align anyway". Web re-checks the verdict on window focus; here on app foreground.
 *
 *   <AlignPaymentSheet visible={!!po} po={po} orgId={orgId} onClose={...} onDone={...} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ActivityIndicator, AppState } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, Field, Btn, Chip, toneText } from '@/components/procurement/CatalogUi';
import { PAYMENT_TERMS, inr } from '@/services/accounts/roles';
import { TRANCHE_PRESETS } from '@/services/accounts/trackerTypes';
import { FinanceError } from '@/services/financeApi';
import { alignPayment, getInvoiceVerdict, getPoSchedule } from '@/services/accountsService';
import { toast } from '@/lib/toast';
import {
  useTrackerTheme, ChoiceField, PercentTrack, SummaryBox, SummaryRow, WarnBox, useWarnText, FieldLabel, EMERALD,
} from './TrackerUi';

const shortDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

/** Round to paise, not rupees: 16% of POs carry paise, and a whole-rupee tranche leaves ₹0.xx pending forever. */
const paise = (n: number) => Math.round(n * 100) / 100;

export default function AlignPaymentSheet({ visible, po, orgId, onClose, onDone }: {
  visible: boolean;
  po: any | null;
  orgId?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  // Keep the last PO while the sheet animates out; a fresh form (new key) every time it opens.
  const [shown, setShown] = useState<any | null>(null);
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    if (po) { setShown(po); setSeq((n) => n + 1); }
  }, [po]);
  if (!shown) return null;
  return <AlignBody key={`${shown.id}-${seq}`} visible={visible && !!po} po={shown} orgId={orgId} onClose={onClose} onDone={onDone} />;
}

function AlignBody({ visible, po, orgId: orgIdProp, onClose, onDone }: any) {
  const t = useTrackerTheme();
  const w = useWarnText();
  const poOrg = orgIdProp ?? po.organization_id;
  const pending = po.pending_amount ?? po.po_amount;
  const [amount, setAmount] = useState(String(paise(pending)));
  const [percent, setPercent] = useState<number | null>(po.po_amount > 0 ? Math.round((pending / po.po_amount) * 10000) / 100 : null);
  const [term, setTerm] = useState('');
  const [gstHold, setGstHold] = useState('');
  const [tds, setTds] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<any | null>(null);
  const [invoiceWarn, setInvoiceWarn] = useState<any | null>(null);
  const [invoiceReason, setInvoiceReason] = useState('');
  const [invoiceLoading, setInvoiceLoading] = useState(true);
  const [milestones, setMilestones] = useState<{ id: string; label: string; percent: number; amount: number; basis: string; state?: string }[]>([]);
  const [planConfirmed, setPlanConfirmed] = useState(false);
  const [readingTooLong, setReadingTooLong] = useState(false);

  // The PO's own payment plan (confirmed, or the reader's proposal when nothing is confirmed yet).
  useEffect(() => {
    let alive = true;
    getPoSchedule(po.id, poOrg)
      .then((d) => {
        if (!alive || !d) return;
        const rows = ((d.schedule ? d.milestones : d.proposal?.milestones) ?? []) as any[];
        setMilestones(rows.filter((m) => m.basis !== 'gst').map((m, i) => ({ id: m.id ?? `p${i}`, label: m.label, percent: Number(m.percent), amount: Number(m.amount), basis: m.basis, state: m.state })));
        setPlanConfirmed(d.schedule?.status === 'confirmed');
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [po, poOrg]);

  useEffect(() => {
    let alive = true;
    getInvoiceVerdict(po.id, poOrg)
      .then((d) => { if (alive && d) setInvoiceWarn(d); })
      .catch(() => undefined)
      .finally(() => { if (alive) setInvoiceLoading(false); });
    // The invoice may be replaced elsewhere while this is open: look again when the person comes back.
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      getInvoiceVerdict(po.id, poOrg).then((d) => { if (alive && d) { setInvoiceWarn(d); setReadingTooLong(false); } }).catch(() => undefined);
    });
    return () => { alive = false; sub.remove(); };
  }, [po, poOrg]);

  // An invoice that has just been uploaded is still being read: look again every few seconds.
  const stillReading = invoiceWarn?.state === 'reading';
  const waitForRead = stillReading && !readingTooLong;
  useEffect(() => {
    if (!stillReading) return;
    const timer = setInterval(() => {
      getInvoiceVerdict(po.id, poOrg).then((d) => { if (d) setInvoiceWarn(d); }).catch(() => undefined);
    }, 3000);
    // After 45 s, stop waiting: the person can align with a reason, as for any unchecked invoice.
    const give = setTimeout(() => setReadingTooLong(true), 45_000);
    return () => { clearInterval(timer); clearTimeout(give); };
  }, [stillReading, po, poOrg]);

  const setFromAmount = (v: string) => {
    setAmount(v);
    const n = Number(v);
    setPercent(po.po_amount > 0 && n > 0 ? Math.round((n / po.po_amount) * 10000) / 100 : null);
  };
  const setFromPercent = (p: number) => {
    setPercent(p);
    if (po.po_amount > 0) setAmount(String(paise((po.po_amount * p) / 100)));
    const generic = PAYMENT_TERMS.find((x) => x === `${p}% Advance`);
    // No standard term for this share: clear the old one rather than record a wrong term.
    setTerm(generic ?? '');
  };
  const pickMilestone = (id: string) => {
    const m = milestones.find((x) => x.id === id);
    if (!m) return;
    setFromAmount(String(paise(m.amount)));
    setTerm(`${m.percent}% · ${m.label}`.slice(0, 120));
  };

  const submit = async (acknowledgeDuplicate = false) => {
    if (savingRef.current) return;
    if (!amount || Number(amount) <= 0) { setError('Enter an amount to align'); return; }
    savingRef.current = true;
    setSaving(true); setError(null);
    try {
      await alignPayment({
        organization_id: poOrg,
        po_id: po.id,
        requested_amount: Number(amount),
        payment_term: term || null,
        gst_hold: gstHold ? Number(gstHold) : 0,
        tds: tds ? Number(tds) : 0,
        remarks: remarks || null,
        percent_of_po: percent && percent > 0 ? percent : null,
        ...(acknowledgeDuplicate ? { acknowledge_duplicate: true } : {}),
        ...(invoiceReason.trim() ? { invoice_override_reason: invoiceReason.trim() } : {}),
      });
      toast.success('Sent to Accounts', `${po.po_number} · ${inr(Number(amount))}`);
      onDone();
    } catch (e) {
      const body = e instanceof FinanceError ? e.body : null;
      if (e instanceof FinanceError && e.status === 409) {
        if (body?.error === 'duplicate_payment_suspected' && body.duplicate) { setDuplicate(body.duplicate); return; }
        if (body?.error === 'invoice_not_verified' && body.invoice) { setInvoiceWarn(body.invoice); return; }
      }
      setError(e instanceof Error ? e.message : 'Failed to align');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const reasonShort = !!invoiceWarn?.reason_required && invoiceReason.trim().length < (invoiceWarn?.min_reason_length ?? 0);
  const AMBER_BTN = '#D97706';
  const footer = (
    <>
      <Btn label="Cancel" outline color={t.subtext} onPress={onClose} style={{ flex: 1 }} />
      {waitForRead && !duplicate ? (
        <Btn label="Checking invoice…" color={t.primaryFill} disabled loading={false} icon="hourglass-outline" style={{ flex: 2 }} />
      ) : invoiceWarn?.reason_required && !duplicate ? (
        <Btn label="Align with reason" color={AMBER_BTN} onPress={() => submit()} disabled={saving || reasonShort} loading={saving} style={{ flex: 2 }} />
      ) : duplicate ? (
        <Btn label="Align anyway" color={AMBER_BTN} onPress={() => submit(true)} disabled={saving || reasonShort} loading={saving} style={{ flex: 2 }} />
      ) : (
        <Btn label="Send to Accounts" color={t.primaryFill} onPress={() => submit()} disabled={saving} loading={saving} style={{ flex: 2 }} />
      )}
    </>
  );
  const milestoneOptions = milestones.map((m) => ({
    value: `ms:${m.id}`,
    label: `${m.percent}% · ${m.label}${m.state === 'due' ? ' · due' : ''}`,
    group: planConfirmed ? "This PO's payment plan" : "Read from this PO's terms (not confirmed yet)",
  }));
  const termOptions = [
    { value: '', label: '—' },
    ...milestoneOptions,
    ...(term && term.includes(' · ') && !PAYMENT_TERMS.includes(term) ? [{ value: term, label: term }] : []),
    ...PAYMENT_TERMS.map((x) => ({ value: x, label: x, group: 'Generic' })),
  ];

  return (
    <Sheet visible={visible} onClose={onClose} title={`Align payment · ${po.po_number}`} footer={footer}>
    <View style={{ paddingTop: 4 }}>
      {invoiceLoading ? (
        <View style={{ borderWidth: 1, borderColor: t.border, backgroundColor: t.input, borderRadius: 12, padding: 12, marginBottom: 14 }}>
          <Text style={{ color: t.muted, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Checking the invoice for this PO…</Text>
        </View>
      ) : null}

      {invoiceWarn?.state === 'matched' ? (
        <View style={{ borderWidth: 1, borderColor: EMERALD + '66', backgroundColor: EMERALD + '1A', borderRadius: 12, padding: 12, marginBottom: 14 }}>
          <Text style={{ color: toneText(EMERALD, t.isDark), fontFamily: 'Urbanist-Bold', fontSize: 13 }}>Invoice verified against this PO</Text>
          {invoiceWarn.invoice_number ? <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 }}>Invoice {invoiceWarn.invoice_number}</Text> : null}
        </View>
      ) : null}

      {invoiceWarn?.state === 'reading' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: t.border, backgroundColor: t.input, borderRadius: 12, padding: 12, marginBottom: 14 }}>
          <ActivityIndicator size="small" color={t.primary} style={{ marginRight: 10 }} />
          <Text style={{ color: t.text, fontFamily: 'Urbanist-Regular', fontSize: 13, flex: 1 }}>
            {readingTooLong ? 'The invoice is still being read. You can wait, or align now with a reason below.' : 'The invoice is being read and checked. The result will appear here in a few seconds.'}
          </Text>
        </View>
      ) : null}

      {invoiceWarn && invoiceWarn.reason_required && !waitForRead ? (
        <WarnBox>
          <View style={{ flexDirection: 'row' }}>
            <Ionicons name="warning" size={18} color="#D97706" style={{ marginRight: 8, marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: w.strong, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{invoiceWarn.headline || invoiceWarn.message}</Text>
              {invoiceWarn.invoice_number ? <Text style={{ color: w.soft, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 }}>Invoice {invoiceWarn.invoice_number}</Text> : null}
              {(invoiceWarn.reasons?.length ?? 0) > 0 ? (
                <View style={{ marginTop: 8 }}>
                  {invoiceWarn.reasons.map((r) => <Text key={r} style={{ color: w.strong, fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17, marginBottom: 4 }}>· {r}</Text>)}
                </View>
              ) : (invoiceWarn.failed_rules?.length ?? 0) > 0 ? (
                <View style={{ marginTop: 8 }}>
                  {invoiceWarn.failed_rules.map((r) => <Text key={r} style={{ color: w.soft, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 2 }}>· {r.replace(/_/g, ' ').toLowerCase()}</Text>)}
                </View>
              ) : null}
              {invoiceWarn.next ? <Text style={{ color: w.strong, fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 8 }}>{invoiceWarn.next}</Text> : null}
              <Text style={{ color: w.soft, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 8 }}>
                You can still align this payment. Say why, and the reason is kept on the tranche for whoever pays it.
              </Text>
              <Field
                value={invoiceReason}
                onChangeText={setInvoiceReason}
                multiline
                autoCorrect={false}
                spellCheck={false}
                placeholder="e.g. advance against PO, invoice to follow from the vendor"
                style={{ marginTop: 8, marginBottom: 0 }}
              />
              {invoiceReason.trim().length > 0 && invoiceReason.trim().length < invoiceWarn.min_reason_length ? (
                <Text style={{ color: w.soft, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 }}>
                  A little more detail, please — at least {invoiceWarn.min_reason_length} characters.
                </Text>
              ) : null}
            </View>
          </View>
        </WarnBox>
      ) : null}

      {duplicate ? (
        <WarnBox>
          <View style={{ flexDirection: 'row' }}>
            <Ionicons name="warning" size={18} color="#D97706" style={{ marginRight: 8, marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: w.strong, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>
                {duplicate.fully_covered ? 'This PO already appears fully paid.' : 'This PO already has a payment on record.'}
              </Text>
              <Text style={{ color: w.soft, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 }}>
                {duplicate.settled_count > 0
                  ? `${duplicate.settled_count} payment${duplicate.settled_count > 1 ? 's have' : ' has'} already been aligned or completed against ${duplicate.po_number}.`
                  : `A payment is already registered against ${duplicate.po_number}.`}
                {duplicate.other_po_rows ? ' Some of it sits on a different PO record carrying the same number.' : ''}
              </Text>
            </View>
          </View>
          <View style={{ marginTop: 10, borderRadius: 8, backgroundColor: t.isDark ? 'rgba(0,0,0,0.2)' : 'rgba(255,255,255,0.7)' }}>
            {(duplicate.payments || []).map((p, i) => (
              <View key={`${p.tranche_no}-${p.on}-${i}`} style={{ paddingHorizontal: 10, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: '#FDE68A99' }}>
                <Text style={{ color: t.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>#{p.tranche_no} · {p.status}</Text>
                <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>
                  {inr(p.paid_amount ?? p.requested_amount)} · {shortDate(p.on)}{p.utr_no ? ` · UTR ${p.utr_no}` : ''}
                </Text>
              </View>
            ))}
          </View>
          <Text style={{ color: w.strong, fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 10 }}>
            Already committed {inr(duplicate.already_committed)} of {inr(duplicate.po_amount)}. Do you still want to raise this payment?
          </Text>
        </WarnBox>
      ) : null}

      <SummaryBox>
        <SummaryRow label="Vendor" value={po.vendor_name || '—'} />
        <SummaryRow label="PO amount" value={inr(po.po_amount)} />
        <SummaryRow label="Already aligned/paid" value={inr((po.aligned_total || 0) + (po.completed_total || 0))} />
        <SummaryRow label="Pending" value={inr(pending)} valueColor={toneText('#F59E0B', t.isDark)} bold />
      </SummaryBox>

      {/* Tranche % — presets + the track drive the amount from po.po_amount; typing the amount recomputes the %. */}
      <View style={{ marginBottom: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <FieldLabel style={{ marginBottom: 0 }}>Tranche of PO value</FieldLabel>
          <Text style={{ color: t.primary, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{percent != null ? `${percent}%` : '—'}</Text>
        </View>
        <PercentTrack value={percent} onChange={setFromPercent} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
          {TRANCHE_PRESETS.map((p) => (
            <Chip key={p} label={`${p}%`} active={percent === p} color={t.primaryFill} onPress={() => setFromPercent(p)} small />
          ))}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Field label="Request amount (₹)" value={amount} onChangeText={setFromAmount} keyboardType="decimal-pad" style={{ flex: 1 }} />
        <ChoiceField
          label="Payment term"
          value={term}
          options={termOptions}
          onChange={(v) => { if (v.startsWith('ms:')) pickMilestone(v.slice(3)); else setTerm(v); }}
          style={{ flex: 1 }}
        />
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Field label="GST hold (₹)" value={gstHold} onChangeText={setGstHold} placeholder="0" keyboardType="decimal-pad" style={{ flex: 1 }} />
        <Field label="TDS (₹)" value={tds} onChangeText={setTds} placeholder="0" keyboardType="decimal-pad" style={{ flex: 1 }} />
      </View>
      <Field label="Remarks" value={remarks} onChangeText={setRemarks} placeholder="e.g. balance against tax invoice" />
      {Number(amount) > pending + 0.5 ? (
        <Text style={{ color: toneText('#F59E0B', t.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 8 }}>
          This is {inr(Number(amount) - pending)} more than is left to align on this PO ({inr(pending)}).
        </Text>
      ) : null}
      <Text style={{ color: t.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>Aligning less than the pending amount creates a split tranche; the rest stays in “To Align”.</Text>
      {error ? <Text style={{ color: toneText('#EF4444', t.isDark), fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 10 }}>{error}</Text> : null}
    </View>
    </Sheet>
  );
}
