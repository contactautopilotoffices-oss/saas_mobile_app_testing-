// @ts-nocheck
/**
 * Port of web components/accounts/PoOrderedItems.tsx — what the PO orders, as Zoho has it:
 * each line, then the delivery date / reference, then the terms and notes (collapsed).
 * GET /api/accounts/po/[id]/lines?org_id. The web table becomes one row per line.
 *
 *   <PoOrderedItems orgId={orgId} poId={poId} />
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useTheme } from '@/context';
import { friendlyError } from '@/lib/errors';
import { inr } from '@/services/accounts/roles';
import { getPoLines } from '@/services/poService';
import { PoCard } from './poUi';

const qty = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }));

export default function PoOrderedItems({ orgId, poId }: { orgId: string; poId: string }) {
  const { colors } = useTheme();
  const [d, setD] = useState(null);
  const [error, setError] = useState<string | null>(null);
  const [showTerms, setShowTerms] = useState(false);

  useEffect(() => {
    let alive = true;
    setD(null);
    setError(null);
    getPoLines(orgId, poId)
      .then((j) => alive && setD(j))
      .catch((e) => alive && setError(friendlyError(e, 'Could not load the PO lines')));
    return () => {
      alive = false;
    };
  }, [orgId, poId]);

  const basic = (d?.lines ?? []).reduce((sum, l) => sum + (l.item_total ?? 0), 0);

  return (
    <PoCard
      title="What was ordered"
      right={
        d && d.lines.length > 0 ? (
          <Text style={[st.meta, { color: colors.textTertiary }]}>
            {d.lines.length} line{d.lines.length > 1 ? 's' : ''} · {inr(basic)} before GST
          </Text>
        ) : null
      }
    >
      {error ? <Text style={[st.small, { color: colors.error }]}>Could not load the PO lines: {error}</Text> : null}
      {!d && !error ? <Text style={[st.body, { color: colors.textTertiary }]}>Loading…</Text> : null}
      {d && d.lines.length === 0 ? <Text style={[st.body, { color: colors.textTertiary }]}>No line items are synced for this PO.</Text> : null}
      {d && d.lines.length > 0
        ? d.lines.map((l, idx) => (
            <View key={l.id} style={[st.line, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
              <View style={st.lineTop}>
                <Text style={[st.name, { color: colors.textPrimary }]}>{l.name || '—'}</Text>
                <Text style={[st.amount, { color: colors.textPrimary }]}>{l.item_total == null ? '—' : inr(l.item_total)}</Text>
              </View>
              {l.description && l.description !== l.name ? (
                <Text style={[st.small, { color: colors.textTertiary }]} numberOfLines={3}>
                  {l.description}
                </Text>
              ) : null}
              {l.hsn_or_sac ? <Text style={[st.tiny, { color: colors.textTertiary }]}>HSN/SAC {l.hsn_or_sac}</Text> : null}
              <Text style={[st.small, { color: colors.textSecondary, marginTop: 2 }]}>
                Qty {qty(l.quantity)}
                {l.unit ? ` ${l.unit}` : ''} · Rate {l.rate == null ? '—' : inr(l.rate)} · GST {l.tax_percentage == null ? '—' : `${l.tax_percentage}%`}
              </Text>
            </View>
          ))
        : null}
      {d && (d.terms || d.notes || d.delivery_date || d.reference) ? (
        <View style={[st.foot, { borderColor: colors.border }]}>
          {d.delivery_date || d.reference ? (
            <Text style={[st.small, { color: colors.textSecondary }]}>
              {[
                d.delivery_date &&
                  `Delivery by ${new Date(d.delivery_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`,
                d.reference && `Reference ${d.reference}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          ) : null}
          {d.terms || d.notes ? (
            <>
              <TouchableOpacity onPress={() => setShowTerms((v) => !v)} accessibilityState={{ expanded: showTerms }} hitSlop={8}>
                <Text style={[st.link, { color: colors.primary }]}>{showTerms ? 'Hide terms and notes' : 'Show terms and notes'}</Text>
              </TouchableOpacity>
              {showTerms ? (
                <Text style={[st.small, { color: colors.textPrimary }]} selectable>
                  {[d.terms, d.notes].filter(Boolean).join('\n\n')}
                </Text>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </PoCard>
  );
}

const st = StyleSheet.create({
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  body: { fontFamily: 'Urbanist-Regular', fontSize: 13, paddingVertical: 8 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 6, marginBottom: 4 },
  line: { paddingVertical: 9 },
  lineTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 13, flex: 1 },
  amount: { fontFamily: 'Urbanist-Bold', fontSize: 13, fontVariant: ['tabular-nums'] },
  foot: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, marginTop: 4, gap: 2 },
});
