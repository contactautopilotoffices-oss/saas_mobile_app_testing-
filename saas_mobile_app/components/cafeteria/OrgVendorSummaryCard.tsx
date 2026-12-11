/**
 * Org-wide cafeteria vendor revenue (web OrgDashboard "Cafeteria Revenue" VendorSummary and
 * command-center MoreAtAGlance): today / month / year totals across every property of the
 * organization, plus the per-property breakdown. Data: GET /api/organizations/[id]/vendor-summary
 * (org admins only, same calculation as web).
 *
 * Usage:
 *   {isOrgAdmin && orgId ? <OrgVendorSummaryCard orgId={orgId} /> : null}
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Building2, IndianRupee, PieChart, Store } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { useServerQuery } from '@/hooks/useServerQuery';
import { ErrorState } from '@/components/ui/StateViews';
import Skeleton from '@/components/ui/Skeleton';
import * as haptics from '@/lib/haptics';
import { cafeteriaService, type OrgVendorSummary, type OrgVendorSummaryPeriod } from '@/services/cafeteriaService';

const PERIODS: { value: OrgVendorSummaryPeriod; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

/** Web formats with toLocaleString('en-IN') (no rounding of its own). */
const inr = (n: number | null | undefined) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function OrgVendorSummaryCard({ orgId }: { orgId: string }) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const [period, setPeriod] = useState<OrgVendorSummaryPeriod>('today');

  const { data, isLoading, isError, error, isFetching, refetch } = useServerQuery<OrgVendorSummary>(
    ['org', orgId, 'vendor-summary', period],
    async () => {
      const res = await cafeteriaService.fetchOrgVendorSummary(orgId, period);
      if (!res.success || !res.data) throw new Error(String(res.error || 'Failed to load the organization summary'));
      return res.data;
    },
    { staleTime: 1000 * 60 * 5, refetchOnMount: true, placeholderData: (prev: OrgVendorSummary | undefined) => prev },
  );

  const stats = [
    { label: 'Total Revenue', value: inr(data?.total_revenue), Icon: IndianRupee, color: '#10B981' },
    { label: 'Total Commission', value: inr(data?.total_commission), Icon: PieChart, color: '#3B82F6' },
    { label: 'Active Vendors', value: String(data?.total_vendors || 0), Icon: Store, color: '#F59E0B' },
    { label: 'Properties', value: String(data?.properties?.length || 0), Icon: Building2, color: '#708F96' },
  ];

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.text }]}>All Properties</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Cross-property cafeteria revenue</Text>
        </View>
        <View style={[styles.periodRow, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }]}>
          {PERIODS.map((p) => {
            const active = p.value === period;
            return (
              <TouchableOpacity
                key={p.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => { if (!active) { haptics.select(); setPeriod(p.value); } }}
                style={[styles.periodBtn, active && { backgroundColor: colors.primaryFill }]}
              >
                <Text style={[styles.periodText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>{p.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {isLoading && !data ? (
        <View style={styles.grid}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[styles.statTile, { borderColor: colors.border }]}>
              <Skeleton width={28} height={28} borderRadius={8} />
              <Skeleton width="70%" height={18} borderRadius={6} style={{ marginTop: 8 }} />
            </View>
          ))}
        </View>
      ) : isError && !data ? (
        <ErrorState
          compact
          error={error}
          fallback="We couldn't load the organization summary. Please try again."
          onRetry={() => refetch()}
          retrying={isFetching}
        />
      ) : (
        <>
          <View style={styles.grid}>
            {stats.map(({ label, value, Icon, color }) => (
              <View key={label} style={[styles.statTile, { borderColor: colors.border }]}>
                <View style={[styles.statIcon, { backgroundColor: color + '1A' }]}>
                  <Icon size={16} color={color} />
                </View>
                <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
                <Text style={[styles.statLabel, { color: colors.textSecondary }]}>{label}</Text>
              </View>
            ))}
          </View>

          <Text style={[styles.sectionTitle, { color: colors.text }]}>Property Breakdown</Text>
          {(data?.properties?.length ?? 0) === 0 ? (
            <Text style={[styles.emptyText, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>No vendor data found for this period.</Text>
          ) : (
            data!.properties.map((prop) => (
              <View key={prop.property_id} style={[styles.propRow, { borderTopColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.propName, { color: colors.text }]} numberOfLines={1}>{prop.property_name}</Text>
                  <Text style={[styles.propMeta, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>
                    {prop.vendor_count} vendor{prop.vendor_count === 1 ? '' : 's'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.propRevenue, { color: prop.total_revenue > 0 ? (isDark ? '#10B981' : '#047857') : (isDark ? colors.textTertiary : colors.textSecondary) }]}>
                    {inr(prop.total_revenue)}
                  </Text>
                  <Text style={[styles.propCommission, { color: (isDark ? '#3B82F6' : '#1D4ED8') }]}>{inr(prop.total_commission)} commission</Text>
                </View>
              </View>
            ))
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, padding: 16, marginBottom: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  subtitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginTop: 2 },
  periodRow: { flexDirection: 'row', borderRadius: 10, padding: 3, gap: 2 },
  periodBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, minHeight: 32, justifyContent: 'center' },
  periodText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statTile: { flexBasis: '47%', flexGrow: 1, borderWidth: 1, borderRadius: 14, padding: 12 },
  statIcon: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  statValue: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  statLabel: { fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 2 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginTop: 16, marginBottom: 6 },
  emptyText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, paddingVertical: 12, textAlign: 'center' },
  propRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  propName: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  propMeta: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginTop: 2 },
  propRevenue: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  propCommission: { fontFamily: 'Urbanist-Bold', fontSize: 11, marginTop: 2 },
});
