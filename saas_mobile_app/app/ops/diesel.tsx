/** Figma 02_11 · Diesel & DG detail. */
import React from 'react';
import { useRouter } from 'expo-router';
import { Gauge, Fuel } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkBoxes, AreaChart, AlertCard, SectionHead, Group, IconRow } from '@/components/ops/DetailParts';
import { OC, formatINR } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';

const STATUS_PILL: Record<string, { bg: string; fg: string }> = {
  running: { bg: '#D1FAE5', fg: '#047857' },
  standby: { bg: '#F1F5F9', fg: '#334155' },
  fault: { bg: '#FEE2E2', fg: '#DC2626' },
};

export default function OpsDieselScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel, properties } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('diesel', { propertyId });
  const open = (pid?: string | null) => {
    const id = pid ?? propertyId ?? properties[0]?.id;
    if (id) router.push(`/property/${id}/diesel` as any);
  };
  const hasStatus = data && (data.running != null || data.standby != null || data.fault != null);

  return (
    <OpsPage
      title="Diesel & DG"
      subtitle={`${scopeLabel} · This month`}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: Fuel, title: 'No diesel logged this month', sub: 'DG readings logged this month show here.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="DG sets" chip="This month">
            {hasStatus ? (
              <DarkBoxes
                boxes={[
                  { label: 'Running', value: String(data.running ?? 0), color: OC.heroGreen },
                  { label: 'Standby', value: String(data.standby ?? 0) },
                  { label: 'Fault', value: String(data.fault ?? 0), color: OC.heroPink },
                ]}
              />
            ) : null}
            <BigNumber value={`${Math.round(data.litres).toLocaleString('en-IN')} L`} unit={`diesel used · ${formatINR(data.cost)}`} />
            <AreaChart points={data.week} color="#8AA5AC" />
          </DarkCard>

          {data.dataNote ? (
            <AlertCard
              icon={Gauge}
              tint="amber"
              title="Diesel log coverage"
              sub={data.dataNote}
            />
          ) : null}

          {data.lowTank ? (
            <AlertCard
              icon={Gauge}
              tint="amber"
              title={`Low diesel at ${data.lowTank.propertyName}`}
              sub={`${Math.round(data.lowTank.pctLeft)}% left${data.lowTank.daysLeft != null ? ` · about ${data.lowTank.daysLeft} days of backup` : ''}`}
              action="Order"
              onAction={() => {
                const pid = properties.find((p) => p.name === data.lowTank!.propertyName)?.id;
                const id = pid ?? propertyId ?? properties[0]?.id;
                if (id) router.push(`/property/${id}/procurement` as any);
              }}
            />
          ) : null}

          {data.sets.length ? (
            <>
              <SectionHead title="Sets by property" />
              <Group>
                {data.sets.map((g) => {
                  const st = String(g.status || '').toLowerCase();
                  const pill = STATUS_PILL[st];
                  const label = st ? st.charAt(0).toUpperCase() + st.slice(1) : `${Math.round(g.litres)} L`;
                  return (
                    <IconRow
                      key={g.generatorId}
                      icon={Gauge}
                      tint={st === 'running' ? 'green' : st === 'fault' ? 'red' : 'slate'}
                      title={`${g.propertyName} · ${g.name}`}
                      sub={[label, g.runHours != null ? `${Math.round(g.runHours)} hrs this month` : `${Math.round(g.litres)} L this month`].join(' · ')}
                      pill={pill ? { label: st.toUpperCase(), ...pill } : null}
                      onPress={() => open(g.propertyId)}
                    />
                  );
                })}
              </Group>
            </>
          ) : null}
        </>
      ) : null}
    </OpsPage>
  );
}
