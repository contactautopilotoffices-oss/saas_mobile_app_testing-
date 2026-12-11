// @ts-nocheck
import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { LoadingState, ErrorState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { cafeteriaService } from '@/services/cafeteriaService';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { Ionicons } from '@expo/vector-icons';
import { IndianRupee, TrendingUp, Calendar, Store } from 'lucide-react-native';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';

// IST calendar-date helpers (device-timezone independent).
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (dateStr: string, days: number) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortLabel = (dateStr: string) => {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${SHORT_MONTHS[(m || 1) - 1]} ${d || ''}`.trim();
};

export default function CafeteriaAnalyticsScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [isCustomRange, setIsCustomRange] = useState(false);
  const [showFromPicker, setShowFromPicker] = useState(false);
  const [showToPicker, setShowToPicker] = useState(false);
  const [trendPeriod, setTrendPeriod] = useState<'7D' | '30D'>('7D');
  const todayStr = istToday();
  // The range is applied (and refetched) once both ends are picked.
  const rangeActive = isCustomRange && !!dateFrom && !!dateTo;
  const rangeFrom = rangeActive ? dateFrom : '';
  const rangeTo = rangeActive ? dateTo : '';

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useServerQuery(
    // The range is part of the key so a custom range actually refetches.
    queryKeys.property.cafeteriaAnalyticsRange(propertyId, rangeFrom, rangeTo),
    async () => {
      const res = await cafeteriaService.fetchAnalytics(
        propertyId,
        rangeFrom || undefined,
        rangeTo || undefined
      );
      if (!res.success || !res.data) throw new Error(String(res.error || 'Failed to load analytics'));
      return res.data;
    },
    { staleTime: 1000 * 60 * 2, refetchOnMount: true }
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const totalRevenue = data?.total_revenue ?? 0;
  const totalCommission = data?.total_commission ?? 0;
  const activeVendors = data?.active_vendors ?? 0;
  const vendorBreakdown = data?.vendor_breakdown ?? [];

  const chartData = useMemo(() => {
    if (isCustomRange && dateFrom && dateTo) {
      const result: { date: string; revenue: number; commission: number }[] = [];
      for (let dateStr = dateFrom; dateStr <= dateTo; dateStr = addDays(dateStr, 1)) {
        const label = shortLabel(dateStr);
        const dayData = (data?.trend ?? []).find(t => t.date === dateStr);
        result.push({ date: label, revenue: dayData?.revenue || 0, commission: dayData?.commission || 0 });
      }
      return result;
    }

    const days = trendPeriod === '7D' ? 7 : 30;
    const result: { date: string; revenue: number; commission: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const dateStr = addDays(todayStr, -i);
      const label = shortLabel(dateStr);
      const dayData = (data?.trend ?? []).find(t => t.date === dateStr);
      result.push({ date: label, revenue: dayData?.revenue || 0, commission: dayData?.commission || 0 });
    }
    return result;
  }, [data?.trend, isCustomRange, dateFrom, dateTo, trendPeriod, todayStr]);

  const maxChartValue = useMemo(() => {
    return Math.max(...chartData.map(d => d.revenue), 1);
  }, [chartData]);

  const fmtCost = (val: number) => `₹${Math.round(val || 0).toLocaleString()}`;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.header, { paddingTop: insets.top + 12, borderBottomColor: colors.border }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Cafeteria Analytics</Text>
          <View style={styles.backBtn} />
        </View>
      </View>

      <ScrollView
        style={styles.content}
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        {isLoading && !data ? (
          <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />
        ) : isError && !data ? (
          <ErrorState
            error={error}
            fallback="We couldn't load cafeteria analytics. Please try again."
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        ) : (
          <>
            {/* Summary Tiles */}
            <View style={styles.tilesRow}>
              <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={[styles.tileIcon, { backgroundColor: 'rgba(245,158,11,0.1)' }]}>
                  <IndianRupee size={18} color="#F59E0B" />
                </View>
                <Text style={[styles.tileValue, { color: colors.text }]}>{fmtCost(totalRevenue)}</Text>
                <Text style={[styles.tileLabel, { color: colors.textSecondary }]}>
                  {isCustomRange ? 'Custom Revenue' : 'This Month'}
                </Text>
              </View>
              <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={[styles.tileIcon, { backgroundColor: 'rgba(16,185,129,0.1)' }]}>
                  <TrendingUp size={18} color="#10B981" />
                </View>
                <Text style={[styles.tileValue, { color: colors.text }]}>{fmtCost(totalCommission)}</Text>
                <Text style={[styles.tileLabel, { color: colors.textSecondary }]}>
                  {isCustomRange ? 'Custom Commission' : 'This Month Fee'}
                </Text>
              </View>
            </View>

            <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 20 }]}>
              <View style={styles.tileHeader}>
                <View style={[styles.tileIcon, { backgroundColor: 'rgba(14,165,233,0.1)' }]}>
                  <Store size={18} color="#0EA5E9" />
                </View>
                <View>
                  <Text style={[styles.tileValue, { color: colors.text }]}>{activeVendors}</Text>
                  <Text style={[styles.tileLabel, { color: colors.textSecondary }]}>Active Vendors</Text>
                </View>
              </View>
            </View>

            {/* Custom Date Range */}
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 20 }]}>
              <View style={styles.cardHeader}>
                <Calendar size={18} color={colors.textSecondary} />
                <Text style={[styles.cardTitle, { color: colors.text }]}>Custom Range</Text>
                <TouchableOpacity
                  style={[styles.customToggle, { backgroundColor: isCustomRange ? '#F59E0B' : colors.border }]}
                  onPress={() => setIsCustomRange(!isCustomRange)}
                >
                  <Text style={{ color: '#fff', fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{isCustomRange ? 'ON' : 'OFF'}</Text>
                </TouchableOpacity>
              </View>
              {isCustomRange && (
                <View style={styles.dateRow}>
                  <TouchableOpacity
                    style={[styles.dateBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
                    onPress={() => setShowFromPicker(true)}
                  >
                    <Text style={[styles.dateBtnText, { color: colors.text }]}>
                      {dateFrom ? new Date(dateFrom + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'From'}
                    </Text>
                  </TouchableOpacity>
                  <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>→</Text>
                  <TouchableOpacity
                    style={[styles.dateBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
                    onPress={() => setShowToPicker(true)}
                  >
                    <Text style={[styles.dateBtnText, { color: colors.text }]}>
                      {dateTo ? new Date(dateTo + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : 'To'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* Trend Chart */}
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 20 }]}>
              <View style={styles.cardHeader}>
                <TrendingUp size={18} color="#F59E0B" />
                <Text style={[styles.cardTitle, { color: colors.text }]}>Revenue Trend</Text>
                {!isCustomRange && (
                  <View style={styles.periodToggle}>
                    <TouchableOpacity
                      style={[styles.periodBtn, trendPeriod === '7D' && { backgroundColor: '#F59E0B' }]}
                      onPress={() => setTrendPeriod('7D')}
                    >
                      <Text style={{ color: trendPeriod === '7D' ? '#fff' : colors.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>7D</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.periodBtn, trendPeriod === '30D' && { backgroundColor: '#F59E0B' }]}
                      onPress={() => setTrendPeriod('30D')}
                    >
                      <Text style={{ color: trendPeriod === '30D' ? '#fff' : colors.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>30D</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>

              <View style={styles.chartContainer}>
                {chartData.map((item, index) => {
                  const heightPercent = Math.max((item.revenue / maxChartValue) * 100, 4);
                  return (
                    <View key={index} style={styles.chartColumn}>
                      <View style={[styles.bar, { height: `${heightPercent}%`, backgroundColor: '#F59E0B' }]} />
                      <Text style={[styles.chartLabel, { color: isDark ? colors.textTertiary : colors.textSecondary }]} numberOfLines={1}>{item.date}</Text>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Vendor Breakdown */}
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.cardHeader}>
                <Store size={18} color="#F59E0B" />
                <Text style={[styles.cardTitle, { color: colors.text }]}>Vendor Breakdown</Text>
              </View>
              {vendorBreakdown.length === 0 ? (
                <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No vendor data available.</Text>
              ) : (
                vendorBreakdown.map((vendor) => (
                  <View key={vendor.vendor_id} style={[styles.breakdownRow, { borderBottomColor: colors.border }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.breakdownName, { color: colors.text }]} numberOfLines={1}>{vendor.vendor_name}</Text>
                      <Text style={[styles.breakdownMeta, { color: colors.textSecondary }]}>
                        {vendor.entry_count} entries · {vendor.commission_rate}% fee
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={[styles.breakdownValue, { color: colors.text }]}>{fmtCost(vendor.total_revenue)}</Text>
                      <Text style={[styles.breakdownCommission, { color: (isDark ? '#F59E0B' : '#B45309') }]}>{fmtCost(vendor.total_commission)} fee</Text>
                    </View>
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>

      <CustomDatePicker
        visible={showFromPicker}
        selectedDate={dateFrom || todayStr}
        onSelect={(date) => {
          const max = dateTo && dateTo < todayStr ? dateTo : todayStr;
          setDateFrom(date > max ? max : date);
          setShowFromPicker(false);
        }}
        onClose={() => setShowFromPicker(false)}
        colors={colors}
      />
      <CustomDatePicker
        visible={showToPicker}
        selectedDate={dateTo || todayStr}
        onSelect={(date) => {
          let next = date > todayStr ? todayStr : date;
          if (dateFrom && next < dateFrom) next = dateFrom;
          setDateTo(next);
          setShowToPicker(false);
        }}
        onClose={() => setShowToPicker(false)}
        colors={colors}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
  },
  content: {
    flex: 1,
  },
  tilesRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  tile: {
    flex: 1,
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  tileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  tileIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tileValue: {
    fontFamily: 'Poppins-SemiBold', fontSize: 22,
    marginTop: 12,
  },
  tileLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    marginTop: 4,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
  },
  cardTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
    flex: 1,
  },
  customToggle: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  dateBtn: {
    flex: 1,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  dateBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  periodToggle: {
    flexDirection: 'row',
    gap: 6,
  },
  periodBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  chartContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 160,
    paddingTop: 20,
    gap: 4,
  },
  chartColumn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    height: '100%',
  },
  bar: {
    width: '80%',
    borderRadius: 4,
    minHeight: 4,
  },
  chartLabel: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 10,
    marginTop: 6,
    transform: [{ rotate: '-45deg' }],
    width: 40,
    textAlign: 'right',
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  breakdownName: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    marginBottom: 4,
  },
  breakdownMeta: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  breakdownValue: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    marginBottom: 2,
  },
  breakdownCommission: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  emptyText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
    textAlign: 'center',
    paddingVertical: 20,
  },
});
