/** Figma 02_19 · Visitors by property. */
import React from 'react';
import { useRouter } from 'expo-router';
import { Users } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkCols, SectionHead, Group, PropertyRow } from '@/components/ops/DetailParts';
import { OC } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';

export default function OpsVisitorsScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('visitors', { propertyId });
  const max = Math.max(1, ...(data?.properties ?? []).map((p) => p.checkedIn));

  return (
    <OpsPage
      title="Visitors"
      subtitle={`${scopeLabel} · Today`}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: Users, title: 'No visitors today', sub: 'Check-ins at your properties show here.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="Visitors" chip="Today">
            <BigNumber value={String(data.checkedIn)} unit="checked in" />
            <DarkCols
              cols={[
                { label: 'On site', value: String(data.onSite), color: OC.heroGreen },
                { label: 'Left', value: String(data.left) },
                // Expected / Walk-in (Figma 02_19) need a pre-registration field visitor_logs does not have yet;
                // they show only once the server reports them.
                ...(data.expected > 0 ? [{ label: 'Expected', value: String(data.expected), color: OC.heroYellow }] : []),
                ...(data.walkIn > 0 ? [{ label: 'Walk-in', value: String(data.walkIn), color: '#C4B5FD' }] : []),
              ]}
            />
          </DarkCard>

          <SectionHead title="By property" />
          <Group>
            {data.properties.map((p) => (
              <PropertyRow
                key={p.propertyId}
                name={p.name}
                sub={`${p.checkedIn} checked in · ${p.onSite} on site`}
                value={String(p.checkedIn)}
                valueColor="#2563EB"
                bar={(p.checkedIn / max) * 100}
                barColor="#3B82F6"
                onPress={() => router.push(`/property/${p.propertyId}/visitors` as any)}
              />
            ))}
          </Group>
        </>
      ) : null}
    </OpsPage>
  );
}
