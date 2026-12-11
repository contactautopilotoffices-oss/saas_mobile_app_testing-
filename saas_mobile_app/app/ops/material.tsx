/** Figma 02_18 · Material requests. */
import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { ListFilter, Package } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats, DarkBreakdown } from '@/components/ops/DetailParts';
import { Segmented, OCard } from '@/components/ops/primitives';
import { OC, OF, formatINR } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';
import type { MaterialItem } from '@/components/ops/detailTypes';

type Tab = 'waiting' | 'approved' | 'ordered';

const PILL: Record<string, { label: string; bg: string; fg: string }> = {
  needs_decision: { label: 'DECIDE', bg: '#EDE9FE', fg: '#6D28D9' },
  needs_quote: { label: 'NEED QUOTE', bg: '#F1F5F9', fg: '#334155' },
  in_flight: { label: 'APPROVED', bg: '#D1FAE5', fg: '#047857' },
};

export default function OpsMaterialScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel, properties } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('material', { propertyId });
  const [tab, setTab] = useState<Tab>('waiting');
  const list: MaterialItem[] = !data ? [] : tab === 'waiting' ? data.waitingItems : tab === 'approved' ? data.approvedItems : data.orderedItems;
  const open = (name: string | null) => {
    const id = properties.find((p) => p.name === name)?.id ?? propertyId ?? properties[0]?.id;
    if (id) router.push(`/property/${id}/procurement/requests` as any);
  };

  return (
    <OpsPage
      title="Material requests"
      subtitle={scopeLabel}
      right={ListFilter}
      rightLabel="Open procurement"
      onRight={() => open(null)}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: Package, title: 'No material requests', sub: 'Requests raised at your properties show here.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="Open requests" chip="Now">
            <BigNumber
              value={String(data.needQuote + data.waiting + data.approved + (data.ordered ?? 0))}
              unit={data.committedValue ? `open · ${formatINR(data.committedValue)} committed` : 'open'}
            />
            <DarkBreakdown
              parts={[
                { label: 'Need quote', value: data.needQuote, color: '#CBD5DC' },
                { label: 'To order', value: data.approved, color: OC.heroGreen },
                { label: 'Ordered', value: data.ordered ?? 0, color: '#93C5FD' },
              ]}
            />
            <DarkStats
              items={[
                data.decideValue ? { value: formatINR(data.decideValue), label: 'to decide', color: '#C4B5FD' } : false,
                { value: String(data.deliveredMonth ?? 0), label: `delivered this month${data.deliveredMonthValue ? ` · ${formatINR(data.deliveredMonthValue)}` : ''}`, color: OC.heroGreen },
                data.oldestDays != null && { value: `${data.oldestDays}d`, label: 'oldest', color: OC.heroPink },
              ]}
            />
          </DarkCard>

          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { key: 'waiting', label: `Waiting · ${data.waitingItems.length}` },
              { key: 'approved', label: `To order · ${data.approvedItems.length}` },
              { key: 'ordered', label: `Ordered · ${data.orderedItems.length}` },
            ]}
          />

          {list.length === 0 ? <Text style={[s.sub, { textAlign: 'center' }]}>Nothing here right now.</Text> : null}
          {list.slice(0, 30).map((m) => {
            const pill = PILL[m.bucket];
            return (
              <OCard key={m.id} onPress={() => open(m.propertyName)} style={s.card}>
                <View style={s.top}>
                  <Text style={s.sub} numberOfLines={1}>
                    {[m.ref, m.propertyName].filter(Boolean).join(' · ')}
                  </Text>
                  {pill ? (
                    <View style={[s.pill, { backgroundColor: pill.bg }]}>
                      <Text style={[s.pillText, { color: pill.fg }]}>{pill.label}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={s.title} numberOfLines={2}>
                  {m.title}
                </Text>
                {/* Owner 2026-11-24: who in procurement has this request. */}
                <Text style={s.sub} numberOfLines={1}>
                  {m.assignedTo ? `Procurement: ${m.assignedTo}` : 'Procurement: not assigned'}
                  {m.raisedBy ? ` · Raised by ${m.raisedBy}` : ''}
                </Text>
                <View style={s.top}>
                  <Text style={s.sub}>
                    {m.bucket === 'needs_quote' ? 'Waiting for quotes' : `${m.quotes} ${m.quotes === 1 ? 'quote' : 'quotes'}${m.l1Amount != null ? ` · L1 ${formatINR(m.l1Amount, { compact: false })}` : ''}`}
                  </Text>
                  <Text style={s.sub}>
                    {m.ageDays} {m.ageDays === 1 ? 'day' : 'days'}
                  </Text>
                </View>
              </OCard>
            );
          })}
        </>
      ) : null}
    </OpsPage>
  );
}

const s = StyleSheet.create({
  card: { padding: 16, borderRadius: 22, gap: 8 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { fontFamily: OF.display, fontSize: 11, letterSpacing: 0.4 },
});
