/**
 * Figma 02_17 · Attendance, as "on site now as per roster" (owner, 2026-11-19): rostered staff whose
 * shift covers the current time, by property, and who they are. No check-ins are used.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { UserRound, X } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkBreakdown, SectionHead, Group, PropertyRow, Initials, CallButton } from '@/components/ops/DetailParts';
import { OC, OF, pct } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';

export default function OpsAttendanceScreen() {
  const { propertyId, scopeLabel } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch } = useOpsDetail('attendance', { propertyId });
  // Owner 2026-11-24: tapping a site opened the old staff-management screen (old look and fonts). It now shows who is
  // on site at that property, here; tap the chip (or the site again) to see every property.
  const [site, setSite] = useState<string | null>(null);
  const allPeople = data?.onShiftNow ?? [];
  const people = site ? allPeople.filter((u) => u.propertyName === site) : allPeople;

  return (
    <OpsPage
      title="On site now"
      subtitle={`${scopeLabel} · as per roster`}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      empty={data && !data.available ? { icon: UserRound, title: 'Nobody rostered today', sub: 'Staff rostered for today show here by shift.' } : null}
    >
      {data ? (
        <>
          <DarkCard label="On shift right now" chip={data.nowTime ? `Now ${data.nowTime}` : 'Now'}>
            <BigNumber value={`${data.present} / ${data.total}`} unit={`rostered · ${pct(data.present, data.total)}%`} />
            <DarkBreakdown
              parts={[
                { label: 'On shift', value: data.present, color: OC.heroGreen },
                { label: 'Later today', value: data.later ?? 0, color: OC.heroYellow },
                { label: 'Shift ended', value: data.ended ?? 0, color: '#CBD5DC' },
                { label: 'Off / leave', value: data.onLeave ?? 0, color: '#C4B5FD' },
              ]}
            />
          </DarkCard>

          <SectionHead title="By property" />
          <Group>
            {data.properties.map((p) => {
              const rate = pct(p.present, p.total);
              return (
                <PropertyRow
                  key={p.propertyId}
                  name={p.name}
                  sub={`${p.present} on shift · ${p.total} rostered${p.later ? ` · ${p.later} later` : ''}`}
                  value={String(p.present)}
                  valueColor={OC.successText}
                  bar={rate}
                  barColor={OC.success}
                  onPress={() => setSite((cur) => (cur === p.name ? null : p.name))}
                />
              );
            })}
          </Group>

          {people.length || site ? (
            <>
              <SectionHead title={site ? `On shift now · ${site}` : 'On shift now'} right={String(people.length)} />
              {site ? (
                <Pressable onPress={() => setSite(null)} style={s.chip} accessibilityRole="button" accessibilityLabel={`Show all properties, now showing ${site}`}>
                  <Text style={s.chipText} numberOfLines={1}>{site}</Text>
                  <X size={14} color={OC.primaryDark} />
                </Pressable>
              ) : null}
              <Group>
                {people.length === 0 ? <Text style={[s.sub, { padding: 14 }]}>Nobody on shift at {site} right now.</Text> : null}
                {people.map((u, index) => (
                  <View key={`${u.userId}-${u.propertyName}`} style={s.row} testID={`roster-row-${index + 1}`}>
                    <Initials name={u.name} color={OC.primaryDark} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={s.title} numberOfLines={1}>
                        {u.name}
                      </Text>
                      <Text style={s.sub} numberOfLines={1}>
                        {[u.role, u.propertyName, u.shift].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <CallButton phone={u.phone} />
                  </View>
                ))}
              </Group>
            </>
          ) : (
            <Text style={[s.sub, { textAlign: 'center' }]}>Nobody's shift covers {data.nowTime ?? 'this time'}.</Text>
          )}
        </>
      ) : null}
    </OpsPage>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 13 },
  title: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  chip: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#E3ECEE', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginBottom: 10, maxWidth: '90%' },
  chipText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
});
