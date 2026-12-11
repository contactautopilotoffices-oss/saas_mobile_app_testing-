/**
 * Figma 03_12 · Vendor revenue at one property (property admin). Revenue and commission per vendor come from
 * GET /api/cafeteria/analytics (web vendor-summary rules: revenue_date in range, commission at each vendor's
 * rate). Pending collections are commission cycles still payable or overdue (GET /api/vendors/{id}/commission-cycles).
 * There is no order table, so the count per vendor is days with revenue logged.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Coffee, ChevronRight, Store } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats } from '@/components/ops/DetailParts';
import { Segmented, OBar } from '@/components/ops/primitives';
import { SectionHead } from '@/components/ops/DetailParts';
import { OC, OF, TINT, formatINR } from '@/components/ops/theme';
import { useOpsScope } from '@/hooks/useOpsDetail';
import { cafeteriaService, type CommissionCycle } from '@/services/cafeteriaService';

type Range = 'month' | 'last' | 'year';
const LABEL: Record<Range, string> = { month: 'This month', last: 'Last month', year: 'This year' };

/** IST calendar dates for the three ranges (the server reads revenue_date as an IST date). */
function rangeOf(r: Range) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m] = today.split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (r === 'month') return { from: `${y}-${pad(m)}-01`, to: today };
  if (r === 'year') return { from: `${y}-01-01`, to: today };
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(last)}` };
}

const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function OpsVendorScreen() {
  const router = useRouter();
  const { propertyId, property, properties } = useOpsScope();
  const pid = propertyId ?? properties[0]?.id ?? null;
  const name = property?.shortName ?? properties.find((p) => p.id === pid)?.shortName ?? 'Property';
  const [range, setRange] = useState<Range>('month');
  const { from, to } = rangeOf(range);

  const analytics = useQuery({
    queryKey: ['ops', 'vendor', pid, from, to],
    enabled: !!pid,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const r = await cafeteriaService.fetchAnalytics(pid!, from, to);
      if (!r.success) throw new Error(String(r.error || 'Could not load vendor revenue'));
      return r.data;
    },
  });
  const vendors = analytics.data?.vendor_breakdown ?? [];
  const vendorIds = vendors.map((v) => v.vendor_id).sort().join(',');

  const cycles = useQuery({
    queryKey: ['ops', 'vendor-cycles', pid, vendorIds],
    enabled: !!pid && vendors.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const out: (CommissionCycle & { vendorName: string })[] = [];
      // All vendors in parallel; results are walked in vendor order, so the list is the same as before.
      const results = await Promise.all(vendors.map((v) => cafeteriaService.fetchCycles(v.vendor_id)));
      results.forEach((r, i) => {
        const v = vendors[i];
        for (const c of r.data?.cycles ?? []) if (c.status === 'payable' || c.status === 'overdue') out.push({ ...c, vendorName: v.vendor_name });
      });
      return out.sort((a, b) => a.cycle_end.localeCompare(b.cycle_end));
    },
  });
  const pending = cycles.data ?? [];
  const pendingTotal = pending.reduce((a, c) => a + Number(c.commission_due || 0), 0);
  const rows = [...vendors].sort((a, b) => b.total_revenue - a.total_revenue);
  const max = Math.max(1, ...rows.map((r) => r.total_revenue));
  const openCafeteria = () => pid && router.push(`/property/${pid}/cafeteria` as any);

  return (
    <OpsPage
      title="Vendor revenue"
      subtitle={`${name} · ${LABEL[range].toLowerCase()}`}
      loading={analytics.isLoading}
      error={!analytics.data ? analytics.error : null}
      refreshing={analytics.isRefetching}
      onRefresh={() => {
        analytics.refetch();
        cycles.refetch();
      }}
      empty={analytics.data && vendors.length === 0 ? { title: 'No vendors yet', sub: 'Vendors added to this property show here.', icon: Store } : null}
    >
      <Segmented<Range>
        value={range}
        onChange={setRange}
        options={[
          { key: 'month', label: 'This month' },
          { key: 'last', label: 'Last month' },
          { key: 'year', label: 'This year' },
        ]}
      />

      <DarkCard label={`Vendor revenue at ${name}`} chip={LABEL[range]}>
        <BigNumber value={formatINR(analytics.data?.total_revenue ?? 0)} unit={`booked ${LABEL[range].toLowerCase()}`} />
        <DarkStats
          items={[
            { value: formatINR(analytics.data?.total_commission ?? 0), label: 'commission', color: OC.heroGreen },
            { value: String(vendors.length), label: vendors.length === 1 ? 'vendor' : 'vendors' },
            pendingTotal > 0 && { value: formatINR(pendingTotal), label: 'pending', color: OC.heroYellow },
          ]}
        />
        <View style={{ marginTop: 12 }}>
          {rows.map((v, i) => (
            <Pressable key={v.vendor_id} onPress={openCafeteria} style={[s.vRow, i > 0 && s.vBorder]}>
              <Text style={s.vName} numberOfLines={1}>
                {v.vendor_name}
              </Text>
              <Text style={s.vMid} numberOfLines={1}>
                {v.entry_count ? `${v.entry_count} ${v.entry_count === 1 ? 'day' : 'days'}` : '—'}
              </Text>
              <OBar value={(v.total_revenue / max) * 100} color={i === 0 && v.total_revenue > 0 ? OC.heroGreen : OC.heroWhiteBar} height={5} track={OC.heroFaint} style={{ flex: 1 }} />
              <Text style={[s.vAmt, i === 0 && v.total_revenue > 0 && { color: OC.heroGreen }]}>{formatINR(v.total_revenue)}</Text>
            </Pressable>
          ))}
        </View>
      </DarkCard>

      <SectionHead title="Pending collections" />
      {cycles.isLoading ? (
        <Text style={s.muted}>Checking commission cycles…</Text>
      ) : pending.length === 0 ? (
        <Text style={s.muted}>Nothing pending — every commission cycle is paid or still running.</Text>
      ) : (
        <View style={s.card}>
          {pending.map((c, i) => (
            <Pressable key={c.id} onPress={openCafeteria} style={[s.pRow, i > 0 && s.pBorder]}>
              <View style={[s.icon, { backgroundColor: TINT.orange.bg }]}>
                <Coffee size={18} color={TINT.orange.fg} />
              </View>
              <View style={{ flex: 1, marginHorizontal: 12 }}>
                <Text style={s.pName} numberOfLines={1}>
                  {c.vendorName}
                </Text>
                <Text style={s.pSub} numberOfLines={1}>
                  Cycle #{c.cycle_number} · {fmtDate(c.cycle_start)}–{fmtDate(c.cycle_end)}
                  {c.status === 'overdue' ? ' · overdue' : ''}
                </Text>
              </View>
              <Text style={[s.pAmt, c.status === 'overdue' && { color: OC.errorText }]}>{formatINR(Number(c.commission_due || 0), { compact: false })}</Text>
              <ChevronRight size={16} color={OC.textSoft} />
            </Pressable>
          ))}
        </View>
      )}
    </OpsPage>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 22, paddingHorizontal: 14, shadowColor: '#1A2332', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  vRow: { flexDirection: 'row', alignItems: 'center', height: 38, gap: 10 },
  vBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.12)' },
  vName: { width: 110, fontFamily: OF.body, fontSize: 13, color: '#fff' },
  vMid: { width: 52, textAlign: 'right', fontFamily: OF.body, fontSize: 11, color: OC.heroMuted },
  vAmt: { width: 58, textAlign: 'right', fontFamily: OF.display, fontSize: 13, color: '#fff' },
  muted: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  pRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  pBorder: { borderTopWidth: 1, borderTopColor: OC.hairline },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pName: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  pSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  pAmt: { fontFamily: OF.display, fontSize: 15, color: OC.text, marginRight: 6 },
});
