/** Figma 02_13 · Purchases & bills. */
import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { ListFilter, IndianRupee } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats, ApprovalCard, SuccessBanner } from '@/components/ops/DetailParts';
import { Segmented, OCard } from '@/components/ops/primitives';
import { OC, OF, formatINR } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';
import { useApprovalFlow } from '@/components/ops/approvals';

type Tab = 'approve' | 'utr' | 'risk';
const month = () => new Date().toLocaleDateString('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' });

export default function OpsPurchasesScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch, invalidateAll } = useOpsDetail('purchases', { propertyId });
  const [tab, setTab] = useState<Tab>('approve');
  const [done, setDone] = useState<string | null>(null);
  const flow = useApprovalFlow((msg) => {
    setDone(msg);
    invalidateAll();
  });

  return (
    <OpsPage
      title="Purchases & bills"
      subtitle={`${scopeLabel} · ${month()}`}
      right={ListFilter}
      rightLabel="Open PO approvals"
      onRight={() => router.push('/po-approvals' as any)}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      banner={<SuccessBanner message={done} onDone={() => setDone(null)} />}
      empty={data && !data.available ? { icon: IndianRupee, title: 'No purchase orders this month', sub: 'POs raised this month show here.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="Purchase orders" chip="This month">
            <BigNumber value={formatINR(data.totalValue)} unit={`${data.poCount} POs this month`} />
            <DarkStats
              items={[
                { value: formatINR(data.completedValue), label: 'completed', color: OC.heroGreen },
                { value: String(data.awaitingUtrCount), label: 'awaiting UTR', color: OC.heroYellow },
                { value: formatINR(data.atRiskValue), label: 'at risk', color: OC.heroPink },
              ]}
            />
          </DarkCard>

          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { key: 'approve', label: `To approve · ${data.toApprove.length}` },
              { key: 'utr', label: `Awaiting UTR · ${data.awaitingUtr.length}` },
              { key: 'risk', label: `Bills at risk · ${data.billsAtRisk.length}` },
            ]}
          />

          {tab === 'approve'
            ? data.toApprove.map((it) => (
                <ApprovalCard
                  key={it.id}
                  item={it}
                  icon={IndianRupee}
                  layout="po"
                  busy={flow.busyId === it.id}
                  onApprove={() => flow.start(it, 'approve')}
                  onReject={() => flow.start(it, 'reject')}
                />
              ))
            : tab === 'utr'
              ? data.awaitingUtr.map((p) => (
                  <OCard key={p.id} style={s.card}>
                    <Text style={s.meta}>{[p.ref, p.propertyName].filter(Boolean).join(' · ')}</Text>
                    <Text style={s.title} numberOfLines={2}>{p.title}</Text>
                    <View style={s.row}>
                      <Text style={s.meta}>{p.party ?? ''}</Text>
                      <Text style={s.amount}>{formatINR(p.amount, { compact: false })}</Text>
                    </View>
                  </OCard>
                ))
              : data.billsAtRisk.map((b) => (
                  <OCard key={b.id} style={s.card}>
                    <View style={s.row}>
                      <Text style={s.meta}>{[b.ref, b.propertyName].filter(Boolean).join(' · ')}</Text>
                      <View style={s.pill}>
                        <Text style={s.pillText}>{b.urgency.replace(/_/g, ' ').toUpperCase()}</Text>
                      </View>
                    </View>
                    <Text style={s.title} numberOfLines={2}>{b.title}</Text>
                    <View style={s.row}>
                      <Text style={s.meta}>{b.dueDate ? `Due ${new Date(b.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}</Text>
                      <Text style={s.amount}>{formatINR(b.amount, { compact: false })}</Text>
                    </View>
                  </OCard>
                ))}
          {(tab === 'approve' ? data.toApprove : tab === 'utr' ? data.awaitingUtr : data.billsAtRisk).length === 0 ? (
            <Text style={[s.meta, { textAlign: 'center' }]}>Nothing here right now.</Text>
          ) : null}
        </>
      ) : null}
      {flow.sheet}
    </OpsPage>
  );
}

const s = StyleSheet.create({
  card: { padding: 16, borderRadius: 22, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  meta: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  amount: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  pill: { backgroundColor: '#FEF2F2', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { fontFamily: OF.display, fontSize: 11, color: OC.errorText, letterSpacing: 0.4 },
});
