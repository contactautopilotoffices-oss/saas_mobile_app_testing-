/** Figma 02_10 · Electricity detail. */
import React from 'react';
import { useRouter } from 'expo-router';
import { CalendarDays, TriangleAlert, Zap } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats, AreaChart, AlertCard, SectionHead, Group, PropertyRow } from '@/components/ops/DetailParts';
import { OC, formatINR } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';

const kwh = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(Math.round(n)));

export default function OpsElectricityScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel, properties } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('electricity', { propertyId });
  const open = (pid?: string | null) => {
    const id = pid ?? propertyId ?? properties[0]?.id;
    if (id) router.push(`/property/${id}/electricity` as any);
  };
  const list = data?.properties ?? [];
  const useQtyBar = list.some((p) => p.valueLabel != null) || list.every((p) => p.amount === 0);
  const max = Math.max(1, ...list.map((p) => (useQtyBar ? p.kwh : p.amount)));
  const ticks = (data?.daily.length ?? 0) > 20 ? ['1', '5', '10', '15', '20', '25', String(data!.daily.length)] : undefined;
  const showKwhBig = (data?.projected ?? 0) === 0 && (data?.totalKwh ?? 0) > 0;

  return (
    <OpsPage
      title="Electricity"
      subtitle={`${scopeLabel} · This month`}
      right={CalendarDays}
      rightLabel="Open electricity log"
      onRight={() => open()}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: Zap, title: 'No readings this month', sub: 'Meter readings logged this month show here.' } : null}
    >
      {data ? (
        <>
          <DarkCard label={data.costLabel ?? 'Projected bill'} chip="This month">
            <BigNumber value={showKwhBig ? `${kwh(data.totalKwh!)} kWh` : formatINR(data.projected)} unit="this month" />
            <DarkStats
              items={[
                !showKwhBig && data.totalKwh != null && { value: `${kwh(data.totalKwh)} kWh`, label: 'used', color: OC.heroYellow },
                data.lastMonth != null && { value: formatINR(data.lastMonth), label: 'last month' },
                data.saving != null && data.saving > 0 && { value: formatINR(data.saving), label: 'saving', color: OC.heroGreen },
                { value: String(data.spikes), label: data.spikes === 1 ? 'alert' : 'alerts', color: OC.heroPink },
              ]}
            />
            <AreaChart points={data.daily} color={OC.heroYellow} ticks={ticks} />
          </DarkCard>

          {data.dataNote ? (
            <AlertCard
              icon={TriangleAlert}
              tint="amber"
              title="Partial tariff or reading coverage"
              sub={data.dataNote}
            />
          ) : null}

          {data.spike ? (
            <AlertCard
              icon={TriangleAlert}
              tint="red"
              title={`Outlier at ${data.spike.propertyName}`}
              sub={data.spike.summary || [data.spike.pctAbove != null ? `${data.spike.pctAbove}% above normal` : 'Unusual reading', data.spike.meterName].filter(Boolean).join(' · ')}
              action="Check"
              onAction={() => open(list.find((p) => p.name === data.spike!.propertyName)?.propertyId)}
            />
          ) : null}

          <SectionHead title="By property" right="kWh · ₹" />
          <Group>
            {list.map((p, i) => {
              const badRate = p.valueLabel === 'Check tariff';
              const noRate = !!p.valueLabel && !badRate;
              const color = badRate ? OC.error : noRate ? OC.primary : i === 0 && list.length > 1 ? OC.warning : p.deltaPct != null && p.deltaPct <= -12 ? OC.success : OC.primary;
              return (
                <PropertyRow
                  key={p.propertyId}
                  name={p.name}
                  sub={`${kwh(p.kwh)} kWh · ${p.sharePct}% of usage`}
                  value={p.valueLabel ?? formatINR(p.amount)}
                  valueColor={badRate ? OC.errorText : noRate ? OC.textMuted : color === OC.primary ? OC.primaryDark : color === OC.warning ? '#D97706' : OC.successText}
                  bar={((useQtyBar ? p.kwh : p.amount) / max) * 100}
                  barColor={color}
                  onPress={() => open(p.propertyId)}
                />
              );
            })}
          </Group>
        </>
      ) : null}
    </OpsPage>
  );
}
