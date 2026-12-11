/**
 * Asset reports — port of web AssetReportsView (GET /api/assets/reports, this
 * property): KPI row (total, open tickets, overdue PPM, AMC needed), performance
 * distribution, assets by category, R&M spend (month / YTD) and the two
 * watchlists (warranty expiring in 60 days, AMC needs processing).
 * Web draws the two charts with recharts; here they are plain bar rows.
 */

import React from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { ErrorState, LoadingState, EmptyState } from '@/components/ui/StateViews';
import IconButton from '@/components/ui/IconButton';
import { assetService, GRADE_META, formatINR, type AssetGrade } from '@/services/assetService';

export default function AssetReportsScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const { propertyId } = useLocalSearchParams<{ propertyId: string }>();

  const { data, isLoading, isError, error, refetch } = useServerQuery(['assets', 'reports', propertyId as string], () =>
    assetService.getReport(propertyId as string)
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const card = { backgroundColor: isDark ? colors.surface : '#FFFFFF', borderColor: isDark ? colors.border : '#E5E7EB' };
  const track = isDark ? 'rgba(255,255,255,0.08)' : '#F1F5F9';

  const header = (
    <View style={styles.header}>
      <IconButton accessibilityLabel="Back" icon="arrow-back" onPress={() => router.back()} color={colors.textPrimary} />
      <View style={{ flex: 1, marginLeft: 4 }}>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Asset Reports</Text>
        <Text style={[styles.headerSub, { color: colors.textSecondary }]}>Health, coverage and R&M spend</Text>
      </View>
    </View>
  );

  if (isLoading && !data) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <LoadingState variant="detail" />
      </SafeAreaView>
    );
  }
  if (isError && !data) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <ErrorState error={error instanceof Error ? error.message : 'Could not load asset reports'} onRetry={refetch} />
      </SafeAreaView>
    );
  }
  if (!data) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <EmptyState icon="bar-chart-outline" title="No report data" message="No report data available" />
      </SafeAreaView>
    );
  }

  const grades: AssetGrade[] = ['P1', 'P2', 'P3'];
  const maxCat = Math.max(1, ...data.by_category.map((c) => c.count));
  const shortDate = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

  const kpis: { label: string; value: number; icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
    { label: 'Total Assets', value: data.total_assets, icon: 'construct-outline', color: '#708F96' },
    { label: 'Open Tickets', value: data.open_ticket_total, icon: 'ticket-outline', color: '#3B82F6' },
    { label: 'Overdue PPM', value: data.overdue_ppm_total, icon: 'calendar-outline', color: '#F59E0B' },
    { label: 'AMC Needed', value: data.amc_pending.length, icon: 'shield-outline', color: '#EF4444' },
  ];

  const watchlist = (
    title: string,
    rows: { id: string; primary: string; secondary: string; tag: string }[],
    empty: string
  ) => (
    <View style={[styles.card, card]}>
      <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>{title.toUpperCase()}</Text>
      {rows.length === 0 ? (
        <Text style={[styles.muted, { color: colors.textSecondary }]}>{empty}</Text>
      ) : (
        rows.map((r) => (
          <View key={r.id} style={styles.watchRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.watchPrimary, { color: colors.textPrimary }]} numberOfLines={1}>
                {r.primary}
              </Text>
              <Text style={[styles.muted, { color: colors.textSecondary }]} numberOfLines={1}>
                {r.secondary}
              </Text>
            </View>
            <Text style={styles.watchTag}>{r.tag}</Text>
          </View>
        ))
      )}
    </View>
  );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {header}
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      >
        <View style={styles.kpiGrid}>
          {kpis.map((k) => (
            <View key={k.label} style={[styles.kpi, card]}>
              <View style={styles.kpiHead}>
                <Ionicons name={k.icon} size={15} color={k.color} />
                <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>{k.label.toUpperCase()}</Text>
              </View>
              <Text style={[styles.kpiValue, { color: colors.textPrimary }]}>{k.value}</Text>
            </View>
          ))}
        </View>

        <View style={[styles.card, card]}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>PERFORMANCE DISTRIBUTION</Text>
          {grades.map((g) => {
            const count = data.by_grade[g] || 0;
            const pct = data.total_assets ? (count / data.total_assets) * 100 : 0;
            return (
              <View key={g} style={styles.barRow}>
                <Text style={[styles.barLabel, { color: colors.textPrimary }]} numberOfLines={1}>
                  {GRADE_META[g].label}
                </Text>
                <View style={[styles.barTrack, { backgroundColor: track }]}>
                  <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: GRADE_META[g].color }]} />
                </View>
                <Text style={[styles.barValue, { color: colors.textPrimary }]}>{count}</Text>
              </View>
            );
          })}
        </View>

        <View style={[styles.card, card]}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>ASSETS BY CATEGORY</Text>
          {data.by_category.length === 0 && (
            <Text style={[styles.muted, { color: colors.textSecondary }]}>No assets yet</Text>
          )}
          {data.by_category.map((c) => (
            <View key={c.name} style={styles.barRow}>
              <Text style={[styles.barLabel, { color: colors.textPrimary }]} numberOfLines={1}>
                {c.name}
              </Text>
              <View style={[styles.barTrack, { backgroundColor: track }]}>
                <View style={[styles.barFill, { width: `${(c.count / maxCat) * 100}%`, backgroundColor: c.color || '#708F96' }]} />
              </View>
              <Text style={[styles.barValue, { color: colors.textPrimary }]}>{c.count}</Text>
            </View>
          ))}
        </View>

        {data.rnm_spend.length > 0 && (
          <View style={[styles.card, card]}>
            <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>R&M SPEND BY PROPERTY</Text>
            <View style={styles.spendHead}>
              <Text style={[styles.spendCell, styles.spendName, { color: colors.textSecondary }]}>Property</Text>
              <Text style={[styles.spendCell, { color: colors.textSecondary }]}>This Month</Text>
              <Text style={[styles.spendCell, { color: colors.textSecondary }]}>Year to Date</Text>
            </View>
            {data.rnm_spend.map((r) => (
              <View key={r.property_id} style={styles.spendRow}>
                <Text style={[styles.spendCell, styles.spendName, { color: colors.textPrimary }]} numberOfLines={1}>
                  {r.name}
                </Text>
                <Text style={[styles.spendCell, { color: colors.textSecondary }]}>{formatINR(r.mtd)}</Text>
                <Text style={[styles.spendCell, { fontFamily: 'Urbanist-Bold', color: colors.textPrimary }]}>{formatINR(r.ytd)}</Text>
              </View>
            ))}
          </View>
        )}

        {watchlist(
          'Warranty Expiring (60 days)',
          data.expiring_warranty.map((w) => ({
            id: w.id,
            primary: w.name,
            secondary: `${w.asset_code} · ${w.property}`,
            tag: shortDate(w.warranty_end),
          })),
          'No warranties expiring soon'
        )}
        {watchlist(
          'AMC Needs Processing',
          data.amc_pending.map((a) => ({ id: a.id, primary: a.name, secondary: `${a.asset_code} · ${a.property}`, tag: a.grade })),
          'Every asset that needs AMC has one'
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, letterSpacing: -0.3 },
  headerSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: { flexBasis: '47%', flexGrow: 1, borderRadius: 14, borderWidth: 1, padding: 14 },
  kpiHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  kpiLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 0.4 },
  kpiValue: { fontFamily: 'Poppins-SemiBold', fontSize: 24 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.4 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barLabel: { width: 110, fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  barTrack: { flex: 1, height: 10, borderRadius: 5, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 5 },
  barValue: { width: 34, textAlign: 'right', fontFamily: 'Urbanist-Bold', fontSize: 12 },
  spendHead: { flexDirection: 'row' },
  spendRow: { flexDirection: 'row', paddingVertical: 4 },
  spendCell: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 12, textAlign: 'right' },
  spendName: { fontFamily: 'Urbanist-SemiBold', flex: 1.4, textAlign: 'left' },
  watchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  watchPrimary: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  watchTag: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#D97706' },
  muted: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
});
