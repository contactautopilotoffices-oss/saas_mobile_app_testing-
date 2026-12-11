/** Figma 02_16 · PPM tasks. */
import React, { useState } from 'react';
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { CalendarDays, Wrench, Gauge } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats, SectionHead, Group, IconRow, AlertCard, lateTone } from '@/components/ops/DetailParts';
import { Segmented } from '@/components/ops/primitives';
import { OC, OF } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';
import type { PpmTask } from '@/components/ops/detailTypes';

type Tab = 'today' | 'overdue' | 'week';

export default function OpsPpmScreen() {
  const router = useRouter();
  const { propertyId, scopeLabel, properties } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('ppm', { propertyId });
  const [tab, setTab] = useState<Tab>('overdue');
  const list: PpmTask[] = !data ? [] : tab === 'today' ? data.dueToday : tab === 'overdue' ? data.overdue : data.thisWeek;
  const openPpm = (pid?: string | null) => {
    const id = pid ?? propertyId ?? properties[0]?.id;
    if (id) router.push(`/property/${id}/ppm` as any);
  };

  return (
    <OpsPage
      title="PPM tasks"
      subtitle={scopeLabel}
      right={CalendarDays}
      rightLabel="Open PPM calendar"
      onRight={() => openPpm()}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: Wrench, title: 'No PPM schedule yet', sub: 'Planned maintenance shows here once it is scheduled.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="Compliance" chip="This month">
            <BigNumber value={`${data.compliancePct}%`} unit="on time" />
            <DarkStats
              items={[
                { value: String(data.dueToday.length), label: 'due today', color: OC.heroYellow },
                { value: String(data.overdue.length), label: 'overdue', color: OC.heroPink },
                { value: String(data.thisWeek.length), label: 'next 7 days' },
              ]}
            />
          </DarkCard>

          <Segmented<Tab>
            value={tab}
            onChange={setTab}
            options={[
              { key: 'today', label: `Due today · ${data.dueToday.length}` },
              { key: 'overdue', label: `Overdue · ${data.overdue.length}` },
              { key: 'week', label: 'This week' },
            ]}
          />

          {list.length ? (
            <Group>
              {list.slice(0, 30).map((t) => {
                const tone = lateTone(t.daysLate);
                return (
                  <IconRow
                    key={t.id}
                    icon={Wrench}
                    tint={t.daysLate > 0 ? tone.tint : 'slate'}
                    title={t.title}
                    sub={[t.propertyName, t.daysLate > 0 ? `overdue ${t.daysLate} ${t.daysLate === 1 ? 'day' : 'days'}` : new Date(t.plannedDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), t.vendor].filter(Boolean).join(' · ')}
                    pill={t.daysLate > 0 ? { label: `${t.daysLate}D LATE`, bg: tone.bg, fg: tone.fg, border: tone.border } : null}
                    onPress={() => openPpm(t.propertyId)}
                  />
                );
              })}
            </Group>
          ) : (
            <Text style={{ fontFamily: OF.body, color: OC.textMuted, textAlign: 'center', marginTop: 8 }}>
              {tab === 'overdue' ? 'Nothing overdue.' : tab === 'today' ? 'Nothing due today.' : 'Nothing due in the next 7 days.'}
            </Text>
          )}

          {data.mostOverdueSystem ? (
            <>
              <SectionHead title="Most overdue system" />
              <AlertCard
                icon={Gauge}
                tint="slate"
                title={data.mostOverdueSystem.name}
                sub={`${data.mostOverdueSystem.tasks} tasks late across ${data.mostOverdueSystem.properties} ${data.mostOverdueSystem.properties === 1 ? 'property' : 'properties'}`}
                action="View"
                onAction={() => setTab('overdue')}
              />
            </>
          ) : null}
        </>
      ) : null}
    </OpsPage>
  );
}
