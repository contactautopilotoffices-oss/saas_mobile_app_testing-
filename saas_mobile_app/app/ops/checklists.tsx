/** Figma 02_14 · Checklists by property. */
import React from 'react';
import { useRouter } from 'expo-router';
import { ClipboardCheck, TriangleAlert } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkBreakdown, SectionHead, Group, PropertyRow, IconRow } from '@/components/ops/DetailParts';
import { OC, pct } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).toUpperCase() : null;

export default function OpsChecklistsScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel, properties } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('checklists', { propertyId });
  const pidByName = (name: string) => properties.find((p) => p.name === name)?.id;

  return (
    <OpsPage
      title="Checklists"
      subtitle={`${scopeLabel} · Today`}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: ClipboardCheck, title: 'No checklists due today', sub: 'Scheduled checklists for today show here.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="Completion" chip="Today">
            <BigNumber value={`${data.done} / ${data.total}`} unit={`done · ${pct(data.done, data.total)}%`} />
            <DarkBreakdown
              parts={[
                { label: 'Done', value: data.done, color: OC.heroGreen },
                { label: 'Pending', value: data.pending, color: OC.heroYellow },
                { label: 'Missed', value: data.missed, color: OC.heroPink },
              ]}
            />
          </DarkCard>

          <SectionHead title="By property" />
          <Group>
            {data.properties.map((p) => {
              const rate = pct(p.done, p.total);
              const color = rate >= 90 ? OC.success : rate >= 85 ? OC.primary : OC.error;
              return (
                <PropertyRow
                  key={p.propertyId}
                  name={p.name}
                  sub={`${p.done}/${p.total} done · ${p.missed} missed`}
                  value={`${rate}%`}
                  valueColor={color === OC.success ? OC.successText : color === OC.error ? OC.errorText : OC.primaryDark}
                  bar={rate}
                  barColor={color}
                  onPress={() => router.push(`/property/${p.propertyId}/checklist` as any)}
                />
              );
            })}
          </Group>

          {data.missedToday.length ? (
            <>
              <SectionHead title="Missed today" />
              <Group>
                {data.missedToday.slice(0, 8).map((m) => (
                  <IconRow
                    key={m.id}
                    icon={TriangleAlert}
                    tint="red"
                    title={`${m.title} · ${m.propertyName}`}
                    sub={[m.team, time(m.dueAt) && `due ${time(m.dueAt)}`, m.assignee].filter(Boolean).join(' · ')}
                    pill={{ label: 'MISSED', bg: '#FEF2F2', fg: OC.errorText, border: '#FECACA' }}
                    onPress={() => {
                      const pid = pidByName(m.propertyName) ?? propertyId;
                      if (pid) router.push(`/property/${pid}/checklist` as any);
                    }}
                  />
                ))}
              </Group>
            </>
          ) : null}
        </>
      ) : null}
    </OpsPage>
  );
}

