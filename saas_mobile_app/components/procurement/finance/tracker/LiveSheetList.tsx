/**
 * Live Sheet · All POs — port of web components/accounts/PaymentTrackerTable.tsx as a card list.
 * Every PO's payment status, the same for procurement, accounts and super admin. Filters:
 * Vendor / PO# search (the API's partial `search`), status, date range; 50 per page.
 * Realtime: po_payments + po_activity_log changes refetch once (400 ms debounce) and the touched
 * row shows "<actor> just updated this" for 5 s, as on web. A 404 or provisioned:false is the
 * "not set up yet" state.
 *
 * Rendered inside the Payment Tracker's ScrollView, so it maps its rows (no nested list).
 *
 *   <LiveSheetList orgId={orgId} onOpenPo={(poId) => setOpenPoId(poId)} refreshKey={n} />
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createClient } from '@/utils/supabase/client';
import PressableScale from '@/components/ui/PressableScale';
import { LoadingState, EmptyState } from '@/components/ui/StateViews';
import { Btn, toneText } from '@/components/procurement/CatalogUi';
import { inr } from '@/services/accounts/roles';
import { FinanceError } from '@/services/financeApi';
import { getTracker } from '@/services/accountsService';
import { useTrackerTheme, ChoiceField, OptionalDateField } from './TrackerUi';

const PAGE = 50;

/** web liveStatusMeta: --warning / amber-500 / --secondary / --success / text-tertiary, colour on TEXT. */
const LIVE_STATUS: Record<string, { label: string; color: string }> = {
  to_align: { label: 'To Align', color: '#F59E0B' },
  pre_aligned: { label: 'Pre-Aligned', color: '#F59E0B' },
  aligned: { label: 'Aligned', color: '#AA895F' },
  completed: { label: 'Completed', color: '#10B981' },
  cancelled: { label: 'Cancelled', color: '#94A3B8' },
};
const liveMeta = (s?: string | null) => LIVE_STATUS[s || ''] || LIVE_STATUS.to_align;

const COMPLIANCE_META: Record<string, { label: string; color: string; icon: string }> = {
  verified: { label: 'Verified', color: '#10B981', icon: 'shield-checkmark' },
  in_review: { label: 'In review', color: '#3B82F6', icon: 'help-circle' },
  unverified: { label: 'Unverified', color: '#F59E0B', icon: 'shield-outline' },
  rejected: { label: 'Rejected', color: '#EF4444', icon: 'shield-outline' },
  expired: { label: 'Expired', color: '#EF4444', icon: 'shield-outline' },
};

export default function LiveSheetList({ orgId, onOpenPo, refreshKey = 0 }: { orgId?: string; onOpenPo: (poId: string) => void; refreshKey?: number }) {
  const t = useTrackerTheme();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [vendor, setVendor] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [highlight, setHighlight] = useState<Record<string, { actor: string | null; at: number }>>({});
  const reqId = useRef(0);

  const fetchTracker = useCallback(async () => {
    if (!orgId) return;
    const id = ++reqId.current;
    setLoading(true);
    try {
      const d = await getTracker({
        orgId, page, pageSize: PAGE, status: status || undefined, search: vendor.trim() || undefined,
        dateFrom: dateFrom || undefined, dateTo: dateTo || undefined,
      });
      if (id !== reqId.current) return;
      if (d.provisioned === false) { setSetup(true); setRows([]); setError(null); return; }
      setSetup(false); setError(null);
      setRows(d.rows || []);
      setTotal(d.pagination?.total ?? (d.rows || []).length);
    } catch (e) {
      if (id !== reqId.current) return;
      if (e instanceof FinanceError && e.status === 404) { setSetup(true); setRows([]); setError(null); return; }
      if (e instanceof FinanceError && e.status) { setError('Could not load the payment tracker.'); setRows([]); return; }
      setError('Could not reach the payment tracker service.');
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [orgId, status, vendor, dateFrom, dateTo, page]);

  useEffect(() => { fetchTracker(); }, [fetchTracker]);
  // A new filter starts again at the first page.
  useEffect(() => { setPage(1); }, [status, vendor, dateFrom, dateTo]);
  // Parent refresh (pull-to-refresh / refresh button).
  const firstKey = useRef(refreshKey);
  useEffect(() => { if (refreshKey !== firstKey.current) fetchTracker(); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Realtime — one debounced refetch timer for every event.
  const fetchRef = useRef(fetchTracker);
  useEffect(() => { fetchRef.current = fetchTracker; });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const markHighlight = useCallback((poId?: string | null, actor?: string | null) => {
    if (!poId) return;
    setHighlight((h) => ({ ...h, [poId]: { actor: actor || null, at: Date.now() } }));
    timers.current.push(setTimeout(() => setHighlight((h) => {
      if (!h[poId]) return h;
      const next = { ...h };
      delete next[poId];
      return next;
    }), 5000));
  }, []);

  useEffect(() => {
    if (!orgId) return;
    const supabase = createClient();
    let channel = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => fetchRef.current(), 400);
    };
    try {
      channel = supabase
        .channel(`po_tracker_${orgId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'po_payments', filter: `organization_id=eq.${orgId}` },
          (payload) => { const row = (payload.new || payload.old) as any; markHighlight(row?.po_id, null); bump(); })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'po_activity_log', filter: `organization_id=eq.${orgId}` },
          (payload) => { const row = payload.new as any; markHighlight(row?.po_id, row?.actor_name); bump(); })
        .subscribe();
    } catch {
      // Refresh still works without realtime.
    }
    return () => {
      if (timer) clearTimeout(timer);
      timers.current.forEach(clearTimeout);
      timers.current = [];
      if (channel) supabase.removeChannel(channel);
    };
  }, [orgId, markHighlight]);

  if (setup) {
    return (
      <View style={[styles.card, { borderColor: t.border, backgroundColor: t.card, alignItems: 'center', paddingVertical: 32 }]}>
        <Ionicons name="construct-outline" size={34} color={t.muted} />
        <Text style={{ fontFamily: 'Urbanist-Bold', color: t.text, marginTop: 10, textAlign: 'center' }}>The live payment sheet isn’t set up yet</Text>
        <Text style={{ color: t.subtext, fontSize: 13, marginTop: 4, textAlign: 'center' }}>
          This organisation hasn’t had the payment-tracker compliance migration applied. Once it is, PO, vendor and document status will appear here for everyone at once.
        </Text>
      </View>
    );
  }

  return (
    <View>
      {/* Filters */}
      <View style={[styles.search, { backgroundColor: t.input, borderColor: t.border }]}>
        <Ionicons name="search" size={16} color={t.subtext} />
        <TextInput
          value={vendor}
          onChangeText={setVendor}
          placeholder="Vendor / PO#…"
          placeholderTextColor={t.muted}
          autoCorrect={false}
          style={{ flex: 1, marginLeft: 8, color: t.text, padding: 0, fontSize: 14 }}
        />
      </View>
      <ChoiceField
        value={status}
        title="Status"
        options={[
          { value: '', label: 'All statuses' },
          { value: 'to_align', label: 'To Align' },
          { value: 'aligned', label: 'Aligned' },
          { value: 'completed', label: 'Completed' },
        ]}
        onChange={setStatus}
        style={{ marginTop: 10, marginBottom: 10 }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <OptionalDateField value={dateFrom} onChange={setDateFrom} placeholder="From" style={{ flex: 1 }} />
        <Text style={{ color: t.muted, fontSize: 12, marginTop: 14 }}>to</Text>
        <OptionalDateField value={dateTo} onChange={setDateTo} placeholder="To" style={{ flex: 1 }} />
      </View>

      {error ? <Text style={{ color: toneText('#EF4444', t.isDark), fontSize: 12, marginBottom: 8 }}>{error}</Text> : null}

      {loading && rows.length === 0 ? (
        <LoadingState variant="list" count={6} style={{ paddingHorizontal: 0 }} />
      ) : rows.length === 0 ? (
        <EmptyState icon="cash-outline" title="No purchase orders match this filter." compact />
      ) : (
        rows.map((row) => {
          const meta = liveMeta(row.status);
          const cmeta = row.compliance_status ? COMPLIANCE_META[row.compliance_status] : null;
          const hl = highlight[row.po_id];
          return (
            <PressableScale
              key={row.po_id}
              onPress={() => onOpenPo(row.po_id)}
              accessibilityRole="button"
              accessibilityLabel={`Open ${row.po_number}`}
              style={[styles.card, { borderColor: hl ? t.primary : t.border, backgroundColor: hl ? t.primary + '0D' : t.card }]}
            >
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={{ color: t.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }} numberOfLines={1}>{row.po_number}</Text>
                  {hl ? (
                    <Text style={{ color: t.primary, fontFamily: 'Urbanist-SemiBold', fontSize: 10 }}>{hl.actor ? `${hl.actor} just updated this` : 'Just updated'}</Text>
                  ) : null}
                  <Text style={{ color: t.subtext, fontSize: 12, marginTop: 2 }} numberOfLines={1}>{row.vendor_name || '—'}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={[styles.dot, { backgroundColor: meta.color }]} />
                  <Text style={{ color: toneText(meta.color, t.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{meta.label}</Text>
                  <Ionicons name="chevron-forward" size={16} color={t.muted} style={{ marginLeft: 4 }} />
                </View>
              </View>
              <View style={[styles.grid, { borderTopColor: t.border }]}>
                <Cell label="PO Amount" value={inr(row.po_amount)} />
                <Cell label="Tranches" value={String(row.tranche_count ?? 0)} />
                <Cell label="Paid" value={inr(row.paid_total)} />
                <Cell label="Outstanding" value={inr(row.outstanding)} bold />
              </View>
              <View style={[styles.rowBetween, { marginTop: 8 }]}>
                <Text style={{ color: t.subtext, fontSize: 11, fontFamily: 'monospace', flex: 1 }} numberOfLines={1}>UTR {row.utr_no || '—'}</Text>
                {cmeta ? (
                  <View style={[styles.pill, { backgroundColor: cmeta.color + '1A' }]}>
                    <Ionicons name={cmeta.icon as any} size={11} color={toneText(cmeta.color, t.isDark)} style={{ marginRight: 3 }} />
                    <Text style={{ color: toneText(cmeta.color, t.isDark), fontFamily: 'Urbanist-Bold', fontSize: 11 }}>
                      {cmeta.label}{row.documents_missing ? ` · ${row.documents_missing} missing` : ''}
                    </Text>
                  </View>
                ) : (
                  <Text style={{ color: t.muted, fontSize: 11 }}>—</Text>
                )}
              </View>
            </PressableScale>
          );
        })
      )}

      {total > 0 ? (
        <View style={[styles.rowBetween, { marginTop: 4 }]}>
          <Text style={{ color: t.subtext, fontSize: 12 }}>{(page - 1) * PAGE + 1}–{Math.min(page * PAGE, total)} of {total}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn label="Previous" outline color={t.subtext} disabled={page <= 1 || loading} onPress={() => setPage((x) => x - 1)} style={styles.pageBtn} />
            <Btn label="Next" outline color={t.subtext} disabled={page * PAGE >= total || loading} onPress={() => setPage((x) => x + 1)} style={styles.pageBtn} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Cell({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  const t = useTrackerTheme();
  return (
    <View style={{ width: '50%', paddingVertical: 4 }}>
      <Text style={{ color: t.muted, fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Text>
      <Text style={{ color: t.text, fontFamily: bold ? 'Urbanist-Bold' : 'Urbanist-SemiBold', fontSize: 13 }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: StyleSheet.hairlineWidth, marginTop: 10, paddingTop: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 5 },
  pill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  search: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  pageBtn: { paddingVertical: 7, paddingHorizontal: 12 },
});
