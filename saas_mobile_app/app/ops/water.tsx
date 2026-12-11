/** Figma 02_12 · Water detail. */
import React from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { Droplets } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats, AreaChart, SectionHead, Group, PropertyRow, Tank } from '@/components/ops/DetailParts';
import { OC, formatINR } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';

export default function OpsWaterScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('water', { propertyId });
  const max = Math.max(1, ...(data?.properties ?? []).map((p) => p.cost));

  return (
    <OpsPage
      title="Water"
      subtitle={`${scopeLabel} · This week`}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: Droplets, title: 'No water readings this week', sub: 'Readings logged this week show here.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="Water bill" chip="This week">
            <BigNumber value={formatINR(data.expected)} unit="expected" />
            <DarkStats
              items={[
                data.lastWeek != null && { value: formatINR(data.lastWeek), label: 'last week' },
                data.saving != null && data.saving > 0 && { value: formatINR(data.saving), label: 'saving', color: OC.heroGreen },
                data.tanksLow > 0 && { value: String(data.tanksLow), label: data.tanksLow === 1 ? 'tank low' : 'tanks low', color: OC.heroPink },
              ]}
            />
            <AreaChart points={data.week} color="#7BA7F7" />
          </DarkCard>

          {data.tanks.length ? (
            <>
              <SectionHead title="Overhead tanks now" />
              <Group>
                <View style={{ flexDirection: 'row', paddingVertical: 18, paddingHorizontal: 8 }}>
                  {data.tanks.slice(0, 4).map((t) => (
                    <Tank key={t.propertyId} pct={t.pct} label={t.name} />
                  ))}
                </View>
              </Group>
            </>
          ) : null}

          <SectionHead title="By property" right="KL · ₹" />
          <Group>
            {data.properties.map((p, i) => (
              <PropertyRow
                key={p.propertyId}
                name={p.name}
                sub={`${Math.round(p.kl)} KL · ${p.sources} ${p.sources === 1 ? 'source' : 'sources'}`}
                value={formatINR(p.cost)}
                valueColor={i === data.properties.length - 1 && data.properties.length > 1 ? OC.successText : '#2563EB'}
                bar={(p.cost / max) * 100}
                barColor={i === data.properties.length - 1 && data.properties.length > 1 ? OC.success : '#3B82F6'}
                onPress={() => router.push(`/property/${p.propertyId}/water` as any)}
              />
            ))}
          </Group>
        </>
      ) : null}
    </OpsPage>
  );
}
