import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, RefreshControl } from 'react-native';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { Stack } from 'expo-router';
import { Fuel, Zap, IndianRupee, Droplets, Building2 } from 'lucide-react-native';
import { useTheme, useAuth } from '@/context';
import { Colors } from '@/constants/Colors';
import { useServerQuery } from '@/hooks/useServerQuery';
import { dieselService, type OrgDieselSummary } from '@/services/dieselService';
import DieselScreenHeader from '@/components/diesel/DieselScreenHeader';

type Period = 'today' | 'week' | 'month' | 'all';
const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'all', label: 'All' },
];

const fmt = (n: number) => Math.round(n || 0).toLocaleString();

/**
 * Org-wide diesel summary for org admins — the data of web
 * /api/organizations/[orgId]/diesel-summary (org admin dashboard): org totals plus every
 * property ranked by consumption units (litres, else kWh), with refills and today's figures.
 */
export default function DieselOrgSummaryScreen() {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const { membership } = useAuth();
  const orgId = membership?.org_id as string | undefined;
  const [period, setPeriod] = useState<Period>('month');

  const load = useCallback(async (): Promise<OrgDieselSummary | null> => {
    if (!orgId) return null;
    const res = await dieselService.fetchOrgSummary(orgId, period);
    if (!res.success) throw new Error(String(res.error || 'Failed to load the summary'));
    return res.data;
  }, [orgId, period]);

  const { data, isLoading, isFetching, error, refetch } = useServerQuery(['diesel-org-summary', orgId || 'none', period], load, { staleTime: 1000 * 60 * 2 });
  const { refreshing, onRefresh } = usePullToRefresh(refetch);
  const s = data?.org_summary;
  const maxUnits = Math.max(1, ...(data?.properties ?? []).map((p) => p.period_total_units));

  const tile = (label: string, value: string, Icon: any, color: string, sub?: string) => (
    <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Icon size={16} color={color} />
      <Text style={[styles.tileValue, { color: colors.text }]}>{value}</Text>
      <Text style={[styles.tileLabel, { color: colors.textTertiary }]}>{label}</Text>
      {sub ? <Text style={[styles.tileSub, { color: colors.textSecondary }]}>{sub}</Text> : null}
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <DieselScreenHeader title="Diesel — All Properties" subtitle={membership?.org_name || 'Organization summary'} colors={colors} />

      <View style={[styles.periods, { borderColor: colors.border }]}>
        {PERIODS.map((p) => (
          <TouchableOpacity key={p.key} onPress={() => setPeriod(p.key)} style={[styles.period, period === p.key && { backgroundColor: colors.primaryFill }]}>
            <Text style={[styles.periodText, { color: period === p.key ? '#FFF' : colors.textSecondary }]}>{p.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {!orgId ? (
        <View style={styles.center}><Text style={{ color: colors.textSecondary }}>No organization selected</Text></View>
      ) : isLoading && !data ? (
        <LoadingState variant="cards" count={3} style={{ padding: 16 }} />
      ) : error && !data ? (
        <ErrorState error={error} fallback="Couldn't load the summary." onRetry={() => { refetch(); }} retrying={isFetching} />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        >
          <View style={styles.tiles}>
            {tile('Litres', `${fmt(s?.total_litres ?? 0)} L`, Fuel, '#F59E0B', `Today ${fmt(s?.today_total ?? 0)} L`)}
            {tile('Energy', `${fmt(s?.total_kwh ?? 0)} kWh`, Zap, '#F97316', `Today ${fmt(s?.today_total_kwh ?? 0)} kWh`)}
            {tile('Cost', `₹${fmt(s?.total_cost ?? 0)}`, IndianRupee, '#10B981')}
            {tile('Refills', String(s?.refill_count ?? 0), Droplets, '#3B82F6', `${fmt(s?.total_capacity_litres ?? 0)} L capacity`)}
          </View>

          <Text style={[styles.section, { color: colors.textSecondary }]}>PROPERTIES BY CONSUMPTION ({s?.properties_count ?? 0})</Text>
          {(data?.properties ?? []).map((p) => (
            <View key={p.property_id} style={[styles.propCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.propTop}>
                <Text style={[styles.rank, { color: colors.primary }]}>#{p.rank}</Text>
                <Building2 size={14} color={colors.textTertiary} />
                <Text style={[styles.propName, { color: colors.text }]} numberOfLines={1}>
                  {p.property_name}{p.property_code ? ` · ${p.property_code}` : ''}
                </Text>
                <Text style={[styles.propUnits, { color: colors.text }]}>{fmt(p.period_total_units)}</Text>
              </View>
              <View style={[styles.barTrack, { backgroundColor: colors.border }]}>
                <View style={[styles.barFill, { width: `${(p.period_total_units / maxUnits) * 100}%`, backgroundColor: colors.primary }]} />
              </View>
              <Text style={[styles.propMeta, { color: colors.textSecondary }]}>
                {fmt(p.period_total_litres)} L · {fmt(p.period_total_kwh)} kWh · ₹{fmt(p.total_cost)} · {p.refill_count} refill(s) · {p.readings_count} reading(s)
              </Text>
            </View>
          ))}
          {(data?.properties ?? []).length === 0 && <Text style={{ color: colors.textTertiary }}>No properties in this organization</Text>}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  periods: { flexDirection: 'row', margin: 16, marginBottom: 0, borderWidth: 1, borderRadius: 12, padding: 3, gap: 3 },
  period: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  periodText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48%', borderWidth: 1, borderRadius: 14, padding: 12, gap: 2 },
  tileValue: { fontSize: 18, fontFamily: 'Poppins-SemiBold', marginTop: 4 },
  tileLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase' },
  tileSub: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  section: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5, marginTop: 20, marginBottom: 8 },
  propCard: { borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 8 },
  propTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rank: { fontSize: 13, fontFamily: 'Poppins-SemiBold' },
  propName: { flex: 1, fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  propUnits: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  barTrack: { height: 6, borderRadius: 3, marginTop: 8, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  propMeta: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 6 },
});
