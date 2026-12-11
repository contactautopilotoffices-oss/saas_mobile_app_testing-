// @ts-nocheck
/**
 * Electricity payment queue (Accounts side, Phase 6) — mobile port of web saas_one
 * frontend/components/accounts/ElectricityPaymentQueue.tsx, including its mark-paid modal.
 *
 *   <ElectricityPaymentQueue orgId={orgId} canMarkPaid={caps.canComplete} />
 *
 * Same behaviour as web:
 *  - GET /api/electricity/payment-runs; `provisioned: false` → setup card; drafts are dropped
 *    (still with the org super admin); each remaining run's bills come from ?run_id=.
 *  - Open runs first, then completed; per run: month, total of scenario amounts, bill count,
 *    "Awaiting payment" / "Completed".
 *  - Per bill: account (site, provider #consumer ref), month, scenario (Early / On due / Late),
 *    amount, pay-by date, Paid <date> / Unpaid, and "Mark paid ▸" only when canMarkPaid, the bill
 *    is unpaid and the run is not completed.
 *  - Mark paid: paid amount (prefilled with the rounded scenario amount) + payment date (today);
 *    both required (> 0); PATCH /api/electricity/payment-runs/:id { action: 'mark_paid', bill_id,
 *    payment_date, paid_amount } (+ organization_id, which the route reads for the org scope).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import IconButton from '@/components/ui/IconButton';
import { DateField } from '@/components/tasks/pickers';
import { Sheet, Btn, Field, Banner, usePalette, toneText, WARN, SUCCESS } from '@/components/procurement/CatalogUi';
import { inr } from '@/services/accounts/roles';
import {
  fetchElectricityQueue,
  markElectricityBillPaid,
  monthLabel,
  type PaymentQueueBill,
  type PaymentRun,
  type RunWithBills,
} from '@/services/financeSheetsService';

interface Props {
  orgId: string;
  /** Mirrors caps.canComplete — only disbursers mark bills paid. */
  canMarkPaid: boolean;
}

const SCENARIO_LABEL = { early: 'Early', due: 'On due', late: 'Late' } as const;

const dfmt = (d: string | null | undefined) =>
  d
    ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

export default function ElectricityPaymentQueue({ orgId, canMarkPaid }: Props) {
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const [runs, setRuns] = useState<RunWithBills[] | null>(null);
  const [unprovisioned, setUnprovisioned] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ run: PaymentRun; bill: PaymentQueueBill } | null>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (quiet) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchElectricityQueue(orgId);
        if (!res.provisioned) {
          setUnprovisioned(true);
          setRuns([]);
          return;
        }
        setUnprovisioned(false);
        setRuns(res.runs);
      } catch (e) {
        setError(friendlyError(e, 'Could not load electricity payment runs'));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [orgId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={p.muted} />
      </View>
    );
  }

  if (error) {
    return (
      <View style={[s.card, s.centerCard, { backgroundColor: p.card, borderColor: p.border }]}>
        <Ionicons name="warning-outline" size={24} color={toneText(WARN, p.isDark)} />
        <Text style={[s.bold, { color: p.text, marginTop: 8, textAlign: 'center' }]}>{error}</Text>
        <Btn label="Try again" outline color={primary} onPress={() => void load()} style={{ marginTop: 10 }} />
      </View>
    );
  }

  if (unprovisioned) {
    return (
      <View style={[s.card, s.centerCard, { backgroundColor: p.card, borderColor: p.border }]}>
        <Ionicons name="warning-outline" size={24} color={toneText(WARN, p.isDark)} />
        <Text style={[s.bold, { color: p.text, marginTop: 8, textAlign: 'center' }]}>
          Electricity payment runs are not set up yet
        </Text>
        <Text style={[s.tiny, { color: p.muted, marginTop: 6, textAlign: 'center' }]}>
          Apply supabase/migrations/20260804000005_electricity_payment_runs.sql to enable the electricity payment workflow.
        </Text>
      </View>
    );
  }

  const open = (runs || []).filter((r) => r.run.status !== 'completed');
  const done = (runs || []).filter((r) => r.run.status === 'completed');

  return (
    <View>
      <View style={s.headRow}>
        <Text style={[s.tiny, { fontFamily: 'Urbanist-SemiBold', color: p.muted, flex: 1 }]}>
          {open.length > 0
            ? `${open.length} run${open.length === 1 ? '' : 's'} awaiting payment${done.length > 0 ? ` · ${done.length} completed` : ''}.`
            : 'No electricity runs awaiting payment.'}
        </Text>
        {refreshing ? (
          <ActivityIndicator size="small" color={p.subtext} style={{ width: 44 }} />
        ) : (
          <IconButton icon="refresh" size={18} color={p.subtext} accessibilityLabel="Refresh" onPress={() => void load(true)} />
        )}
      </View>

      {(runs || []).length === 0 ? (
        <View style={[s.card, s.centerCard, { backgroundColor: p.card, borderColor: p.border }]}>
          <Ionicons name="cash-outline" size={30} color={p.muted} />
          <Text style={[s.bold, { color: p.text, marginTop: 8 }]}>Nothing submitted yet</Text>
          <Text style={[s.tiny, { color: p.muted, marginTop: 4, textAlign: 'center' }]}>
            Runs land here when the org super admin submits the month’s scenario form.
          </Text>
        </View>
      ) : (
        [...open, ...done].map(({ run, bills }) => {
          const completed = run.status === 'completed';
          const stColor = completed ? SUCCESS : WARN;
          const stFg = toneText(stColor, p.isDark);
          return (
            <View key={run.id} style={[s.card, { backgroundColor: p.card, borderColor: p.border, padding: 0, overflow: 'hidden' }]}>
              <View style={[s.runHead, { backgroundColor: p.input, borderColor: p.border }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[s.bold, { color: p.text }]}>{monthLabel(run.period_month)} run</Text>
                  <Text style={[s.tiny, { fontFamily: 'Urbanist-SemiBold', color: p.muted }]}>
                    {inr(bills.reduce((sum, b) => sum + (Number(b.scenario_amount) || 0), 0))} · {bills.length} bill
                    {bills.length === 1 ? '' : 's'}
                  </Text>
                </View>
                <View style={[s.statusPill, { backgroundColor: stColor + '1A' }]}>
                  <View style={[s.dot, { backgroundColor: stFg }]} />
                  <Text style={[s.statusText, { color: stFg }]}>{completed ? 'Completed' : 'Awaiting payment'}</Text>
                </View>
              </View>

              {bills.length === 0 ? (
                <Text style={[s.tiny, { fontFamily: 'Urbanist-SemiBold', color: p.muted, textAlign: 'center', paddingVertical: 24 }]}>
                  No bills in this run.
                </Text>
              ) : (
                bills.map((b, i) => {
                  const paid = b.bill?.payment_status === 'paid';
                  return (
                    <View key={b.id} style={[s.billRow, { borderTopColor: p.border, borderTopWidth: i === 0 ? 0 : 1 }]}>
                      <View style={s.rowBetween}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[s.bold, { color: p.text }]} numberOfLines={1}>
                            {b.bill?.account?.site_label || '—'}
                          </Text>
                          <Text style={[s.tiny, { fontFamily: 'Urbanist-SemiBold', color: p.muted }]} numberOfLines={1}>
                            {b.bill?.account?.provider}
                            {b.bill?.account?.consumer_ref ? ` #${b.bill.account.consumer_ref}` : ''}
                          </Text>
                        </View>
                        <Text style={[s.amount, { color: p.text }]}>{inr(b.scenario_amount)}</Text>
                      </View>
                      <View style={s.metaRow}>
                        <Meta label="Month" value={monthLabel(b.bill?.billing_month)} />
                        <Meta label="Scenario" value={SCENARIO_LABEL[b.scenario] || b.scenario} />
                        <Meta label="Pay by" value={dfmt(b.pay_by_date)} />
                      </View>
                      <View style={[s.rowBetween, { marginTop: 8 }]}>
                        {paid ? (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Ionicons name="checkmark-circle" size={14} color={toneText(SUCCESS, p.isDark)} />
                            <Text style={[s.statusText, { color: toneText(SUCCESS, p.isDark) }]}>Paid {dfmt(b.bill?.payment_date)}</Text>
                          </View>
                        ) : (
                          <Text style={[s.statusText, { color: toneText(WARN, p.isDark) }]}>Unpaid</Text>
                        )}
                        {canMarkPaid && !paid && !completed ? (
                          <Btn label="Mark paid ▸" color={primary} onPress={() => setPaying({ run, bill: b })} style={{ paddingVertical: 7, paddingHorizontal: 12 }} />
                        ) : null}
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          );
        })
      )}

      <ElectricityMarkPaidSheet
        target={paying}
        orgId={orgId}
        onClose={() => setPaying(null)}
        onDone={() => {
          setPaying(null);
          void load(true);
        }}
      />
    </View>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  const p = usePalette();
  return (
    <View style={{ flex: 1 }}>
      <Text style={[s.metaLabel, { color: p.muted }]}>{label}</Text>
      <Text style={[s.tiny, { fontFamily: 'Urbanist-SemiBold', color: p.subtext }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/** Same shape as accounts/MarkPaidModal: summary strip, amount + date, confirm → PATCH. */
function ElectricityMarkPaidSheet({
  target,
  orgId,
  onClose,
  onDone,
}: {
  target: { run: PaymentRun; bill: PaymentQueueBill } | null;
  orgId?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const [paidAmount, setPaidAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // Keep the last target on screen while the sheet slides out.
  const [shown, setShown] = useState(target);

  useEffect(() => {
    if (!target) return;
    setShown(target);
    setPaidAmount(String(Math.round(Number(target.bill.scenario_amount) || 0)));
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setError(null);
  }, [target]);

  const submit = async () => {
    if (!target || savingRef.current) return;
    if (!paymentDate) {
      setError('Payment date is required');
      return;
    }
    if (!paidAmount || Number(paidAmount) <= 0) {
      setError('Paid amount is required');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await markElectricityBillPaid(target.run.id, {
        bill_id: target.bill.bill_id,
        payment_date: paymentDate,
        paid_amount: Number(paidAmount),
        ...(orgId ? { organization_id: orgId } : {}),
      });
      toast.success('Bill marked paid');
      onDone();
    } catch (e) {
      setError(friendlyError(e, 'Could not mark the bill paid'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const bill = shown?.bill;
  return (
    <Sheet
      visible={!!target}
      onClose={saving ? () => {} : onClose}
      title={`Mark paid · ${bill?.bill?.account?.site_label || 'Electricity bill'}`}
      footer={
        <>
          <Btn label="Cancel" outline color={p.subtext} onPress={onClose} disabled={saving} style={{ flex: 1 }} />
          <Btn label="Confirm payment" color={primary} onPress={submit} loading={saving} style={{ flex: 1 }} />
        </>
      }
    >
      {bill ? (
        <View style={[s.summary, { backgroundColor: p.input }]}>
          <SumRow label="Scenario" value={SCENARIO_LABEL[bill.scenario] || bill.scenario} />
          <SumRow label="Expected" value={inr(bill.scenario_amount)} />
          <SumRow label="Pay by" value={dfmt(bill.pay_by_date)} />
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
        <Field
          label="Paid amount (₹) *"
          value={paidAmount}
          onChangeText={setPaidAmount}
          keyboardType="decimal-pad"
          style={{ flex: 1 }}
        />
        <View style={{ flex: 1 }}>
          <Text style={[s.fieldLabel, { color: p.subtext }]}>PAYMENT DATE *</Text>
          <DateField value={paymentDate} onChange={setPaymentDate} />
        </View>
      </View>

      <Text style={[s.tiny, { color: p.muted, marginTop: 4 }]}>
        On confirm the bill is marked paid and the amount folds into the AOP Electricity actuals for{' '}
        {monthLabel(bill?.bill?.billing_month)}.
      </Text>
      {error ? <View style={{ marginTop: 12 }}><Banner text={error} /></View> : null}
    </Sheet>
  );
}

function SumRow({ label, value }: { label: string; value: string }) {
  const p = usePalette();
  return (
    <View style={[s.rowBetween, { paddingVertical: 2 }]}>
      <Text style={[s.small, { color: p.muted }]}>{label}</Text>
      <Text style={[s.small, { fontFamily: 'Urbanist-SemiBold', color: p.text }]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 12 },
  centerCard: { alignItems: 'center', paddingVertical: 30 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  runHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  billRow: { paddingHorizontal: 14, paddingVertical: 11 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  metaRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  metaLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.8 },
  amount: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  summary: { borderRadius: 12, padding: 12, marginBottom: 14 },
  fieldLabel: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, marginBottom: 6 },
  bold: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
});
