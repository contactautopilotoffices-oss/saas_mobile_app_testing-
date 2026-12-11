// @ts-nocheck
/**
 * Port of web components/invoices/InvoiceLiveStatus.tsx.
 *
 * A live, plain-English line for the invoice on a PO: "Reading the invoice…", then either "Matches
 * the PO" or what is wrong and what to do. Shown under the Tax invoice row on the PO's Documents
 * tab. Polls GET /api/invoices/verdict every 2.5 s while the check is still working; "Show what was
 * read" loads GET /api/invoices/[id].
 *
 *   <InvoiceLiveStatus key={doc.id} orgId={orgId} poId={poId} uploadedAt={doc.uploaded_at} />
 */
import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { friendlyError } from '@/lib/errors';
import { getInvoiceVerdict, getInvoiceRead } from '@/services/poService';

const inr = (n: unknown) => (n == null || n === '' ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

/** A document uploaded this recently is still on its way into Invoice Control, so "no invoice yet" means "starting". */
const STARTING_WINDOW_MS = 90_000;

function useTones() {
  const { isDark } = useTheme();
  return {
    green: isDark ? '#34D399' : '#047857',
    amber: isDark ? '#FCD34D' : '#78350F',
    amberSoft: isDark ? '#FBBF24' : '#B45309',
    red: isDark ? '#F87171' : '#B91C1C',
    amberBg: isDark ? 'rgba(245,158,11,0.10)' : '#FFFBEB',
    amberBorder: 'rgba(251,191,36,0.5)',
  };
}

/** The reader's own confidence, 0-100. Colour is a hint, never a verdict: 90+ clear, 70-89 check it, under 70 doubtful, 0 not found. */
function Conf({ v }: { v: number | null | undefined }) {
  const { colors } = useTheme();
  const t = useTones();
  if (v == null) return null;
  const n = Math.round(v);
  const color = n <= 0 ? colors.textTertiary : n >= 90 ? t.green : n >= 70 ? t.amberSoft : t.red;
  return (
    <Text style={[st.conf, { color, backgroundColor: `${n <= 0 ? '#64748B' : n >= 90 ? '#10B981' : n >= 70 ? '#F59E0B' : '#EF4444'}1A` }]}>
      {n <= 0 ? ' not read ' : ` ${n}% `}
    </Text>
  );
}

/** What the reader found on the invoice, so a person can see at a glance it got the main fields right. */
function WhatWasRead({ orgId, invoiceId }: { orgId: string; invoiceId: string }) {
  const { colors } = useTheme();
  const t = useTones();
  const [open, setOpen] = useState(false);
  const [d, setD] = useState(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || d) return;
    let alive = true;
    getInvoiceRead(orgId, invoiceId)
      .then((j) => alive && setD(j))
      .catch((e) => alive && setErr(friendlyError(e, 'Could not load what was read.')));
    return () => {
      alive = false;
    };
  }, [open, d, invoiceId, orgId]);

  const i = d?.invoice;
  const x = (i?.extracted ?? {}) as Record<string, any>;
  const tax = [
    x.cgst_amount != null && `CGST ${inr(x.cgst_amount)}`,
    x.sgst_amount != null && `SGST ${inr(x.sgst_amount)}`,
    x.igst_amount != null && `IGST ${inr(x.igst_amount)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const fc = (x.field_confidence ?? {}) as Record<string, number>;
  const keyScores = ['invoice_number', 'invoice_date', 'taxable_amount', 'invoice_total', 'vendor'].map((k) => fc[k]).filter((v) => typeof v === 'number');
  const notRead = keyScores.filter((v) => v <= 0).length;
  const lowest = keyScores.filter((v) => v > 0).length ? Math.min(...keyScores.filter((v) => v > 0)) : null;
  // The two checks below are arithmetic, not opinion: they are exact.
  const nz = (v: unknown) => (v == null || v === '' ? null : Number(v));
  const taxable = nz(i?.taxable_amount),
    taxAmt = nz(i?.tax_amount),
    total = nz(i?.invoice_total),
    other = nz(i?.other_charges) ?? 0,
    disc = nz(i?.discount_amount) ?? 0;
  const headerOk = taxable != null && taxAmt != null && total != null ? Math.abs(taxable + taxAmt + other - disc - total) <= 2 : null;
  const lineAmts = (d?.lines ?? []).map((l) => l.taxable_amount ?? l.line_total).filter((v) => v != null);
  const linesOk =
    taxable != null && lineAmts.length
      ? [taxable, taxable - other, taxable + disc, taxable - other + disc].some(
          (tt) => Math.abs(lineAmts.reduce((a, b) => a + b, 0) - tt) <= Math.max(2, taxable * 0.001)
        )
      : null;
  const show = (v: unknown) => (v == null || v === '' ? null : String(v));
  const rows: [string, string | null, any][] = i
    ? [
        ['Vendor', show(i.vendor_name_read), fc.vendor],
        ['Vendor GSTIN', show(i.vendor_gstin_read), i.vendor_gstin_read ? fc.vendor : null],
        ['Billed to', show(x.buyer_name), null],
        ['Billed-to GSTIN', show(x.buyer_gstin), null],
        ['Invoice number', show(i.invoice_number), fc.invoice_number],
        ['Invoice date', show(i.invoice_date), fc.invoice_date],
        ['PO on invoice', show(x.po_reference), null],
        ['Due date', show(x.due_date), null],
        ['Taxable amount', inr(i.taxable_amount), fc.taxable_amount],
        ['Tax', `${inr(i.tax_amount)}${tax ? ` (${tax})` : ''}`, null],
        ['Round off', x.round_off == null ? '—' : inr(x.round_off), null],
        ['Total', inr(i.invoice_total), fc.invoice_total],
      ]
    : [];

  return (
    <View style={{ marginTop: 6 }}>
      <TouchableOpacity onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8}>
        <Text style={[st.link, { color: colors.primary }]}>{open ? 'Hide what was read' : 'Show what was read from the invoice'}</Text>
      </TouchableOpacity>
      {open && !d && !err ? <Text style={[st.small, { color: colors.textTertiary, marginTop: 4 }]}>Loading…</Text> : null}
      {err ? <Text style={[st.small, { color: colors.error, marginTop: 4 }]}>{err}</Text> : null}
      {d && i ? (
        <View style={[st.readBox, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
          <View style={[st.readHead, { borderColor: colors.border }]}>
            <Text style={[st.small, { color: colors.textSecondary }]}>
              Reader confidence:{' '}
              {lowest == null ? (
                <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>nothing read</Text>
              ) : (
                <>
                  <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>{Math.round(lowest)}%</Text> on the least sure key field
                </>
              )}
              {notRead > 0 ? `, ${notRead} key field${notRead > 1 ? 's' : ''} not read` : ''}
            </Text>
            {headerOk != null ? (
              <Text style={[st.small, { color: headerOk ? t.green : t.red }]}>
                {headerOk ? '✓' : '✗'} Taxable + tax {headerOk ? 'equals' : 'does not equal'} the total
              </Text>
            ) : null}
            {linesOk != null ? (
              <Text style={[st.small, { color: linesOk ? t.green : t.red }]}>
                {linesOk ? '✓' : '✗'} Line amounts {linesOk ? 'add up to' : 'do not add up to'} the taxable amount
              </Text>
            ) : null}
          </View>
          {rows.map(([k, v, c]) => (
            <View key={k} style={st.kv}>
              <Text style={[st.small, st.kvKey, { color: colors.textTertiary }]}>{k}</Text>
              <Text style={[st.small, { color: colors.textPrimary, flex: 1, fontWeight: k === 'Total' ? '800' : '400' }]}>
                {v == null ? <Text style={{ color: colors.textTertiary }}>not found</Text> : v}
                <Conf v={c} />
              </Text>
            </View>
          ))}
          <Text style={[st.tiny, { color: colors.textTertiary }]}>
            Percentages are the reader's own estimate of how sure it is, not a measured accuracy. The two ticks above are exact arithmetic on the
            figures read.
          </Text>
          {Array.isArray(x.repairs) && x.repairs.length > 0 ? (
            <Text style={[st.small, { color: t.amberSoft, marginTop: 4 }]}>
              {x.repairs.map((r) => (r === 'taxable_amount' ? 'Taxable amount' : r === 'tax_amount' ? 'Tax total' : r)).join(' and ')} worked out from
              other figures printed on the invoice, because the first read did not add up.
            </Text>
          ) : null}
          {d.lines.length > 0 ? (
            <View style={{ marginTop: 8 }}>
              {d.lines.map((l) => (
                <View key={l.line_no} style={[st.line, { borderColor: colors.border }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[st.small, { color: colors.textPrimary }]}>{l.description ?? '—'}</Text>
                    <Text style={[st.tiny, { color: colors.textTertiary }]}>
                      HSN/SAC {l.hsn_or_sac ?? '—'} · Qty {l.quantity ?? '—'}
                      {l.unit ? ` ${l.unit}` : ''} · Rate {l.unit_rate == null ? '—' : inr(l.unit_rate)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[st.small, { fontFamily: 'Urbanist-Bold', color: colors.textPrimary }]}>{inr(l.taxable_amount ?? l.line_total)}</Text>
                    <Conf v={l.extraction_confidence == null ? null : Number(l.extraction_confidence) * 100} />
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export default function InvoiceLiveStatus({ orgId, poId, uploadedAt }: { orgId: string; poId: string; uploadedAt?: string | null }) {
  const { colors } = useTheme();
  const t = useTones();
  const [v, setV] = useState(null);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    getInvoiceVerdict(orgId, poId).then((d) => {
      if (alive && d) {
        setV(d);
        setNow(Date.now());
      }
    });
    return () => {
      alive = false;
    };
  }, [orgId, poId, tick]);

  const fresh = !!uploadedAt && now - new Date(uploadedAt).getTime() < STARTING_WINDOW_MS;
  const working = v?.state === 'reading' || (v?.state === 'none' && fresh);

  useEffect(() => {
    if (!working) return;
    const tm = setTimeout(() => setTick((n) => n + 1), 2500);
    return () => clearTimeout(tm);
  }, [working, tick]);

  if (!v || v.state === 'unavailable') return null;
  if (working) {
    return (
      <View style={st.inline} accessibilityRole="text" accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={colors.primary} style={{ transform: [{ scale: 0.7 }] }} />
        <Text style={[st.small, { color: colors.textSecondary, flex: 1 }]}>
          {v.state === 'none' ? 'Starting the check…' : 'Reading the invoice and checking it against the PO…'}
        </Text>
      </View>
    );
  }
  if (v.state === 'matched') {
    return (
      <View accessibilityLiveRegion="polite">
        <View style={st.inline}>
          <Ionicons name="checkmark-circle" size={14} color={t.green} />
          <Text style={[st.small, { fontFamily: 'Urbanist-Bold', color: t.green, flex: 1 }]}>
            Matches the PO{v.invoice_number ? ` · ${v.invoice_number}` : ''}
          </Text>
        </View>
        {v.invoice_id ? <WhatWasRead key={v.invoice_id} orgId={orgId} invoiceId={v.invoice_id} /> : null}
      </View>
    );
  }
  if (v.state === 'none') return null;
  return (
    <View style={[st.warnBox, { borderColor: t.amberBorder, backgroundColor: t.amberBg }]} accessibilityLiveRegion="polite">
      <View style={st.inline}>
        <Ionicons name="warning-outline" size={14} color={t.amber} />
        <Text style={[st.small, { fontFamily: 'Urbanist-Bold', color: t.amber, flex: 1 }]}>
          {v.headline || 'This invoice needs attention'}
          {v.invoice_number ? ` · ${v.invoice_number}` : ''}
        </Text>
      </View>
      {(v.reasons ?? []).map((r) => (
        <Text key={r} style={[st.small, { color: t.amber, marginTop: 3 }]}>
          · {r}
        </Text>
      ))}
      {v.next ? <Text style={[st.small, { fontFamily: 'Urbanist-Bold', color: t.amber, marginTop: 4 }]}>{v.next}</Text> : null}
      {v.invoice_id && v.headline !== 'The invoice could not be read' ? <WhatWasRead key={v.invoice_id} orgId={orgId} invoiceId={v.invoice_id} /> : null}
    </View>
  );
}

const st = StyleSheet.create({
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 10, lineHeight: 14, marginTop: 6 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  conf: { fontFamily: 'Urbanist-Bold', fontSize: 10, borderRadius: 8, overflow: 'hidden' },
  readBox: { marginTop: 6, borderWidth: 1, borderRadius: 10, padding: 10 },
  readHead: { paddingBottom: 8, marginBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, gap: 3 },
  kv: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  kvKey: { width: 112 },
  line: { flexDirection: 'row', gap: 8, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth },
  warnBox: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
});
