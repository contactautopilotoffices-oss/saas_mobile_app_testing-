// @ts-nocheck
/**
 * Accounts' list of payments Purchase has marked due. Read-only here: tranches are raised in the
 * Payment Tracker. Port of web MilestonesDue.tsx; tapping a row opens the PO's payment plan.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, RefreshControl } from 'react-native';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { usePalette } from '@/components/procurement/CatalogUi';
import { getMilestonesDue } from '@/services/invoiceService';
import { inr, shortDate, TRIGGER_LABEL } from './invoiceLogic';
import { Pill, ErrorLine, Empty, Card, SmallBtn, errText, s } from './invoiceUi';
import PoPaymentPlan from './PoPaymentPlan';

export default function MilestonesDue({ orgId, refreshKey, header }: { orgId: string; refreshKey: number; header?: React.ReactElement }) {
  const p = usePalette();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems((await getMilestonesDue(orgId)).items || []); setError(null); } catch (e) { setError(errText(e)); } finally { setLoading(false); }
  }, [orgId]);
  useEffect(() => { load(); }, [load, refreshKey]);
  const pull = usePullToRefresh(load);

  return (
    <>
      <FlatList
        data={items}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl {...pull} />}
        ListHeaderComponent={
          <View>
            {header}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 10 }}>
              <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, flex: 1, marginRight: 8 }}>Payments Purchase has marked due against each PO's agreed milestones. Raise and align each one in the Payment Tracker. Nothing is created from here.</Text>
              <SmallBtn icon={loading ? 'hourglass-outline' : 'refresh'} onPress={load} />
            </View>
            <ErrorLine message={error} />
          </View>
        }
        ListEmptyComponent={!loading ? <Empty>No milestones are marked due.</Empty> : null}
        renderItem={({ item: m }) => (
          <Card onPress={() => setOpen(m)}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{m.po?.po_number}</Text>
                <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }} numberOfLines={1}>{m.po?.vendor_name} · {m.po?.project_name}</Text>
              </View>
              <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{inr(m.amount)}</Text>
            </View>
            <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 8 }}>{m.percent}% · {m.label}</Text>
            <View style={[s.row, { marginTop: 4 }]}>
              <Pill>{TRIGGER_LABEL[m.trigger]}</Pill>
              {m.due_early && <Pill tone="amber">Marked early</Pill>}
            </View>
            {m.due_note ? <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>{m.due_note}</Text> : null}
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 }}>Marked due {shortDate(m.due_marked_at)} · {m.marker?.full_name ?? '—'}</Text>
          </Card>
        )}
      />
      <PoPaymentPlan orgId={orgId} poId={open?.po_id ?? null} poNumber={open?.po?.po_number ?? ''} onClose={() => setOpen(null)} onChanged={load} />
    </>
  );
}
