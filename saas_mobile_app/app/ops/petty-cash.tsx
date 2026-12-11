/** Figma 02_15 · Petty cash wallets. */
import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { ListFilter, Wallet } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats, SectionHead, Group, PropertyRow, Initials, SuccessBanner } from '@/components/ops/DetailParts';
import { OC, OF, formatINR, pct, shadowCard } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';
import { useApprovalFlow } from '@/components/ops/approvals';

const when = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  const f = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  return f(d) === f(new Date()) ? 'today' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

export default function OpsPettyCashScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch, invalidateAll } = useOpsDetail('petty_cash', { propertyId });
  const [done, setDone] = useState<string | null>(null);
  const flow = useApprovalFlow((msg) => {
    setDone(msg);
    invalidateAll();
  });

  return (
    <OpsPage
      title="Petty cash wallets"
      subtitle={scopeLabel}
      right={ListFilter}
      rightLabel="Open petty cash"
      onRight={() => router.push('/petty-cash' as any)}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      banner={<SuccessBanner message={done} onDone={() => setDone(null)} />}
      empty={data && !data.available ? { icon: Wallet, title: 'No petty cash yet', sub: 'Wallets and requests show here once money is issued.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="Total balance" chip="Now">
            <BigNumber value={formatINR(data.balance)} unit={`across ${data.wallets} ${data.wallets === 1 ? 'wallet' : 'wallets'}`} />
            <DarkStats
              items={[
                { value: formatINR(data.toApproveAmount), label: 'to approve', color: OC.heroYellow },
                { value: formatINR(data.spentThisMonth), label: 'spent this month' },
                data.lowWallets > 0 && { value: String(data.lowWallets), label: data.lowWallets === 1 ? 'wallet low' : 'wallets low', color: OC.heroPink },
              ]}
            />
          </DarkCard>

          {data.waiting.length ? (
            <>
              <SectionHead title="Waiting for your approval" right={String(data.waiting.length)} />
              {data.waiting.slice(0, 10).map((it) => (
                <View key={it.id} style={s.card}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Initials name={it.party ?? it.title} color="#C4B5FD" />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={s.title} numberOfLines={1}>{[it.title, it.propertyName].filter(Boolean).join(' · ')}</Text>
                      <Text style={s.sub} numberOfLines={1}>{[it.party, it.meta, when(it.createdAt)].filter(Boolean).join(' · ')}</Text>
                    </View>
                    <Text style={s.amount}>{it.amount != null ? formatINR(it.amount, { compact: false }) : ''}</Text>
                  </View>
                  {it.canAct || it.status === 'submitted' ? (
                    <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
                      <Pressable onPress={() => flow.start(it, 'reject')} style={[s.btn, s.ghost]} disabled={flow.busyId === it.id}>
                        <Text style={[s.btnText, { color: OC.text }]}>Reject</Text>
                      </Pressable>
                      <Pressable onPress={() => flow.start(it, 'approve')} style={[s.btn, { backgroundColor: OC.navy }]} disabled={flow.busyId === it.id}>
                        <Text style={[s.btnText, { color: '#fff' }]}>{it.status === 'submitted' ? 'Allocate' : 'Approve'}</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ))}
            </>
          ) : null}

          <SectionHead title="Wallets" />
          <Group>
            {data.properties.map((p) => {
              const left = pct(p.left, p.of);
              const color = p.of > 0 && left < 20 ? OC.error : left >= 75 ? OC.success : OC.primary;
              return (
                <PropertyRow
                  key={p.propertyId}
                  name={p.name}
                  sub={`${formatINR(p.left, { compact: false })} left of ${formatINR(p.of, { compact: false })} · ${p.pending} pending`}
                  value={formatINR(p.left, { compact: false })}
                  valueColor={color === OC.error ? OC.errorText : color === OC.success ? OC.successText : OC.primaryDark}
                  bar={left}
                  barColor={color}
                  onPress={() => router.push('/petty-cash' as any)}
                />
              );
            })}
          </Group>
        </>
      ) : null}
      {flow.sheet}
    </OpsPage>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 16, ...shadowCard },
  title: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  amount: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginLeft: 8 },
  btn: { flex: 1, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  ghost: { borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  btnText: { fontFamily: OF.display, fontSize: 14 },
});
