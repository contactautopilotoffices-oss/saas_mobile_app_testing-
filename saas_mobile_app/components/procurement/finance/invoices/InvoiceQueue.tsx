// @ts-nocheck
/**
 * Invoice list (Review queue / Ready to reconcile / All invoices). Port of web InvoiceQueue.tsx:
 * same search (invoice number), views, page size 25, Pager, statuses and empty texts. The web table
 * becomes one card per invoice; tapping it opens the invoice review sheet.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, RefreshControl } from 'react-native';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { usePalette, toneText } from '@/components/procurement/CatalogUi';
import { getQueue, type QueueView } from '@/services/invoiceService';
import { inr, shortDate, label, matchTone, reviewTone } from './invoiceLogic';
import { Pill, ErrorLine, Empty, Pager, Card, SearchBox, errText, DANGER, s } from './invoiceUi';

const EMPTY: Record<QueueView, string> = {
  review: 'Nothing waiting for review. Mismatches and unreadable invoices land here.',
  ready: 'No matched invoices waiting for Accounts.',
  accepted: 'No accepted invoices yet.',
  all: 'No invoices yet.',
};

export default function InvoiceQueue({ orgId, view, refreshKey, onOpen, header }: {
  orgId: string; view: QueueView; refreshKey: number; onOpen: (id: string) => void; header?: React.ReactElement;
}) {
  const p = usePalette();
  const [items, setItems] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const d = await getQueue({ orgId, view, page, search });
      setItems(d.items || []); setTotalPages(d.pagination?.total_pages || 1);
    } catch (e) { setError(errText(e)); } finally { setLoading(false); }
  }, [orgId, view, page, search]);

  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load, search, refreshKey]);
  useEffect(() => { setPage(1); }, [view, search]);
  const pull = usePullToRefresh(load);

  const red = toneText(DANGER, p.isDark);

  return (
    <FlatList
      data={items}
      keyExtractor={(i) => i.id}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl {...pull} />}
      ListHeaderComponent={
        <View>
          {header}
          <SearchBox value={search} onChangeText={setSearch} placeholder="Invoice number" onRefresh={load} loading={loading} />
          <ErrorLine message={error} />
        </View>
      }
      ListEmptyComponent={!loading ? <Empty>{EMPTY[view]}</Empty> : null}
      ListFooterComponent={<Pager page={page} totalPages={totalPages} onPage={setPage} />}
      renderItem={({ item: i }) => (
        <Card onPress={() => onOpen(i.id)}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{i.invoice_number ?? '(no number)'}</Text>
              <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>{shortDate(i.invoice_date)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{inr(i.invoice_total)}</Text>
              <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>PO {inr(i.po?.po_amount)}</Text>
            </View>
          </View>
          <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 8 }}>{i.po?.po_number}</Text>
          <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }} numberOfLines={1}>{i.po?.vendor_name}</Text>
          <View style={[s.row, { marginTop: 8 }]}>
            <Pill tone={matchTone(i.match_status)}>{['pending', 'processing'].includes(i.extraction_status) ? 'Reading…' : label(i.match_status)}</Pill>
            {i.review_status !== 'pending' && <Pill tone={reviewTone(i.review_status)}>{label(i.review_status)}</Pill>}
            {i.blocking_issues > 0 && <Text style={{ color: red, fontFamily: 'Urbanist-Bold', fontSize: 11, marginBottom: 4 }}>{i.blocking_issues} blocking</Text>}
          </View>
          {i.extraction_status === 'failed' && <Text style={{ color: red, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>Could not read the file</Text>}
          <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 }}>
            Received {shortDate(i.submitted_at)} · {i.submitted_via === 'vendor_link' ? 'Vendor link' : 'Internal'}
          </Text>
        </Card>
      )}
    />
  );
}
