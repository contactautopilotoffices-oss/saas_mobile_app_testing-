// @ts-nocheck
import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { LoadingState, ErrorState } from '@/components/ui/StateViews';
import AppSheet from '@/components/ui/AppSheet';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';

import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { waterService, WaterReading, WaterSource, WaterTariff, computeReadingCost, istToday, addDaysToDateStr, shortDateLabel } from '@/services/waterService';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { Ionicons } from '@expo/vector-icons';
import { Droplets, IndianRupee, Calendar, ChevronDown, TrendingUp, Activity, Plus } from 'lucide-react-native';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { WaterLoggerCard } from '@/components/water/WaterLoggerCard';
import { useQueryClient } from '@tanstack/react-query';

export default function WaterAnalyticsScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();

  const [viewMode, setViewMode] = useState<'combined' | 'source'>('combined');
  const [selectedSourceId, setSelectedSourceId] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [isCustomRange, setIsCustomRange] = useState(false);
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [showFromPicker, setShowFromPicker] = useState(false);
  const [showToPicker, setShowToPicker] = useState(false);
  const [trendPeriod, setTrendPeriod] = useState<'7D' | '30D'>('7D');
  // Web WaterAnalyticsDashboard: trend metric toggle and the "Log Entry" modal.
  const [trendMetric, setTrendMetric] = useState<'cost' | 'quantity'>('cost');
  const [showLogModal, setShowLogModal] = useState(false);
  const queryClient = useQueryClient();
  const todayStr = istToday();
  // A custom range is only applied once both ends are picked (web behaviour).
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
    // The range is part of the key so picking a custom range actually refetches.
    queryKeys.property.waterAnalyticsRange(propertyId, rangeFrom, rangeTo),
    async () => {
      const res = await waterService.fetchAnalytics(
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

  const sources = data?.sources ?? [];
  const tariffs = useMemo<WaterTariff[]>(() => {
    const list: WaterTariff[] = [];
    sources.forEach((s: WaterSource) => {
      if (s.water_tariffs) list.push(...s.water_tariffs);
    });
    return list;
  }, [sources]);
  const rawReadings = data ?? { today: [], month: [], prevMonth: [], trend: [], custom: [] };

  const filterFn = useCallback((r: WaterReading) => {
    if (viewMode === 'combined') return true;
    return r.source_id === selectedSourceId;
  }, [viewMode, selectedSourceId]);

  const calc = useCallback((readings: WaterReading[]) => {
    return readings.filter(filterFn).reduce(
      (acc, r) => ({
        cost: acc.cost + computeReadingCost(r, tariffs),
        quantity: acc.quantity + (Number(r.quantity) || 0),
      }),
      { cost: 0, quantity: 0 }
    );
  }, [filterFn, tariffs]);

  const avgCalc = useCallback((readings: WaterReading[]) => {
    const uniqueDays = new Set(readings.filter(filterFn).map(r => r.reading_date)).size || 1;
    const totals = calc(readings);
    return { cost: totals.cost / uniqueDays, quantity: totals.quantity / uniqueDays };
  }, [filterFn, calc]);

  const metrics = useMemo(() => {
    const today = calc(rawReadings.today);
    const month = calc(rawReadings.month);
    const prevMonth = calc(rawReadings.prevMonth);
    const custom = calc(rawReadings.custom);
    const monthAvgs = avgCalc(rawReadings.month);
    const customAvgs = isCustomRange ? avgCalc(rawReadings.custom) : monthAvgs;
    return { today, month, prevMonth, custom, averages: isCustomRange ? customAvgs : monthAvgs };
  }, [rawReadings, calc, avgCalc, isCustomRange]);

  const displayCost = isCustomRange ? metrics.custom.cost : metrics.month.cost;
  const displayQty = isCustomRange ? metrics.custom.quantity : metrics.month.quantity;

  const chartData = useMemo(() => {
    const relevantReadings = isCustomRange && dateFrom && dateTo
      ? rawReadings.custom.filter(filterFn)
      : rawReadings.trend.filter(filterFn);

    if (isCustomRange && dateFrom && dateTo) {
      const result: { date: string; cost: number; quantity: number }[] = [];
      for (let dateStr = dateFrom; dateStr <= dateTo; dateStr = addDaysToDateStr(dateStr, 1)) {
        const label = shortDateLabel(dateStr);
        const dayTotals = relevantReadings.filter(r => r.reading_date === dateStr).reduce(
          (acc, r) => ({
            cost: acc.cost + computeReadingCost(r, tariffs),
            quantity: acc.quantity + (Number(r.quantity) || 0),
          }),
          { cost: 0, quantity: 0 }
        );
        result.push({ date: label, ...dayTotals });
      }
      return result;
    }

    const days = trendPeriod === '7D' ? 7 : 30;
    const result: { date: string; cost: number; quantity: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const dateStr = addDaysToDateStr(todayStr, -i);
      const label = shortDateLabel(dateStr);
      const dayTotals = relevantReadings.filter(r => r.reading_date === dateStr).reduce(
        (acc, r) => ({ cost: acc.cost + computeReadingCost(r), quantity: acc.quantity + (Number(r.quantity) || 0) }),
        { cost: 0, quantity: 0 }
      );
      result.push({ date: label, ...dayTotals });
    }
    return result;
  }, [rawReadings, filterFn, isCustomRange, dateFrom, dateTo, trendPeriod, todayStr]);

  const maxChartValue = useMemo(() => {
    return Math.max(...chartData.map(d => d[trendMetric]), 1);
  }, [chartData, trendMetric]);
  const chartEmpty = chartData.every(d => d[trendMetric] === 0);
  const barColor = trendMetric === 'cost' ? '#10B981' : '#3B82F6';

  const handleSaveReading = useCallback(async (payload: { source_id: string; reading_date: string; quantity: number }) => {
    const res = await waterService.submitReading({
      property_id: propertyId,
      source_id: payload.source_id,
      reading_date: payload.reading_date,
      quantity: payload.quantity,
    });
    if (!res.success) throw new Error(String(res.error || 'Failed to save'));
    queryClient.invalidateQueries({ queryKey: queryKeys.property.water(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
  }, [propertyId, queryClient]);

  const fmtCost = (val: number) => `₹${Math.round(val || 0).toLocaleString()}`;
  const fmtQty = (val: number) => `${(val || 0).toFixed(val % 1 === 0 ? 0 : 1)}`;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.header, { paddingTop: insets.top + 12, borderBottomColor: colors.border }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Water Analytics</Text>
          <TouchableOpacity
            onPress={() => setShowLogModal(true)}
            style={[styles.backBtn, { backgroundColor: '#0EA5E9' }]}
            accessibilityLabel="Log entry"
          >
            <Plus size={20} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.content}
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        {/* Scope Toggle */}
        <View style={[styles.toggleRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TouchableOpacity
            style={[styles.toggleBtn, viewMode === 'combined' && { backgroundColor: '#0EA5E9' }]}
            onPress={() => setViewMode('combined')}
          >
            <Text style={[styles.toggleText, { color: viewMode === 'combined' ? '#fff' : colors.text }]}>Combined</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.toggleBtn, viewMode === 'source' && { backgroundColor: '#0EA5E9' }]}
            onPress={() => setViewMode('source')}
          >
            <Text style={[styles.toggleText, { color: viewMode === 'source' ? '#fff' : colors.text }]}>By Source</Text>
          </TouchableOpacity>
        </View>

        {viewMode === 'source' && (
          <View style={styles.sourcePickerWrap}>
            <TouchableOpacity
              style={[styles.sourcePicker, { backgroundColor: colors.card, borderColor: colors.border }]}
              onPress={() => setShowSourcePicker(!showSourcePicker)}
            >
              <Text style={[styles.sourcePickerText, { color: colors.text }]}>
                {selectedSourceId === 'all' ? 'All Sources' : sources.find(s => s.id === selectedSourceId)?.name || 'Select Source'}
              </Text>
              <ChevronDown size={16} color={colors.textSecondary} />
            </TouchableOpacity>
            {showSourcePicker && (
              <View style={[styles.pickerDropdown, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <TouchableOpacity
                  style={[styles.pickerOption, selectedSourceId === 'all' && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }]}
                  onPress={() => { setSelectedSourceId('all'); setShowSourcePicker(false); }}
                >
                  <Text style={[styles.pickerOptionText, { color: colors.text }]}>All Sources</Text>
                </TouchableOpacity>
                {sources.map(s => (
                  <TouchableOpacity
                    key={s.id}
                    style={[styles.pickerOption, selectedSourceId === s.id && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }]}
                    onPress={() => { setSelectedSourceId(s.id); setShowSourcePicker(false); }}
                  >
                    <Text style={[styles.pickerOptionText, { color: colors.text }]}>{s.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}

        {/* Summary Tiles */}
        {isLoading && !data ? (
          <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />
        ) : isError && !data ? (
          <ErrorState
            error={error}
            fallback="We couldn't load water analytics. Please try again."
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        ) : (
          <>
            <View style={styles.tilesRow}>
              <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={[styles.tileIcon, { backgroundColor: 'rgba(245,158,11,0.1)' }]}>
                  <IndianRupee size={18} color="#F59E0B" />
                </View>
                <Text style={[styles.tileValue, { color: colors.text }]}>{fmtCost(displayCost)}</Text>
                <Text style={[styles.tileLabel, { color: colors.textSecondary }]}>
                  {isCustomRange ? 'Custom Range' : 'This Month'}
                </Text>
              </View>
              <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={[styles.tileIcon, { backgroundColor: 'rgba(14,165,233,0.1)' }]}>
                  <Droplets size={18} color="#0EA5E9" />
                </View>
                <Text style={[styles.tileValue, { color: colors.text }]}>{fmtQty(displayQty)}</Text>
                <Text style={[styles.tileLabel, { color: colors.textSecondary }]}>
                  {isCustomRange ? 'Custom Qty' : 'This Month Qty'}
                </Text>
              </View>
            </View>

            <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 20 }]}>
              <View style={styles.tileHeader}>
                <View style={[styles.tileIcon, { backgroundColor: 'rgba(16,185,129,0.1)' }]}>
                  <Activity size={18} color="#10B981" />
                </View>
                <View>
                  <Text style={[styles.tileValue, { color: colors.text }]}>{fmtCost(metrics.averages.cost)}</Text>
                  <Text style={[styles.tileLabel, { color: colors.textSecondary }]}>Avg Daily Cost</Text>
                </View>
              </View>
            </View>

            {/* Custom Date Range */}
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, marginBottom: 20 }]}>
              <View style={styles.cardHeader}>
                <Calendar size={18} color={colors.textSecondary} />
                <Text style={[styles.cardTitle, { color: colors.text }]}>Custom Range</Text>
                <TouchableOpacity
                  style={[styles.customToggle, { backgroundColor: isCustomRange ? '#0EA5E9' : colors.border }]}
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
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.cardHeader}>
                <TrendingUp size={18} color="#0EA5E9" />
                <Text style={[styles.cardTitle, { color: colors.text }]}>Consumption Trends</Text>
                <View style={styles.periodToggle}>
                  <TouchableOpacity
                    style={[styles.periodBtn, trendPeriod === '7D' && { backgroundColor: '#0EA5E9' }]}
                    onPress={() => setTrendPeriod('7D')}
                  >
                    <Text style={{ color: trendPeriod === '7D' ? '#fff' : colors.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>7D</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.periodBtn, trendPeriod === '30D' && { backgroundColor: '#0EA5E9' }]}
                    onPress={() => setTrendPeriod('30D')}
                  >
                    <Text style={{ color: trendPeriod === '30D' ? '#fff' : colors.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>30D</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={[styles.periodToggle, { alignSelf: 'flex-start', marginBottom: 12 }]}>
                <TouchableOpacity
                  style={[styles.periodBtn, trendMetric === 'cost' && { backgroundColor: '#10B981' }]}
                  onPress={() => setTrendMetric('cost')}
                >
                  <Text style={{ color: trendMetric === 'cost' ? '#fff' : colors.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>₹ Cost</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.periodBtn, trendMetric === 'quantity' && { backgroundColor: '#3B82F6' }]}
                  onPress={() => setTrendMetric('quantity')}
                >
                  <Text style={{ color: trendMetric === 'quantity' ? '#fff' : colors.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>Quantity</Text>
                </TouchableOpacity>
              </View>

              {chartData.length === 0 || chartEmpty ? (
                <Text style={[styles.emptyChart, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>No data logged for selected period</Text>
              ) : (
                <View style={styles.chart}>
                  {chartData.map((point, idx) => {
                    const heightPct = (point[trendMetric] / maxChartValue) * 100;
                    return (
                      <View key={idx} style={styles.barColumn}>
                        <View style={styles.barWrap}>
                          <View style={[styles.bar, { height: `${Math.max(heightPct, 4)}%`, backgroundColor: barColor }]} />
                        </View>
                        <Text style={[styles.barLabel, { color: isDark ? colors.textTertiary : colors.textSecondary }]} numberOfLines={1}>{point.date}</Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>

      {/* Log Entry (web: "Log Water Data" modal over the analytics) */}
      <AppSheet
        visible={showLogModal}
        onClose={() => setShowLogModal(false)}
        title="Log Water Data"
        height="88%"
        contentContainerStyle={{ paddingHorizontal: 16 }}
      >
        {sources.length === 0 ? (
          <Text style={[styles.emptyChart, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>No water sources configured.</Text>
        ) : (
          sources.map((source) => (
            <WaterLoggerCard
              key={source.id}
              source={source}
              readings={rawReadings.month}
              tariffs={tariffs}
              onSaveReading={handleSaveReading}
              colors={colors}
              isDark={isDark}
            />
          ))
        )}
      </AppSheet>

      <CustomDatePicker
        visible={showFromPicker}
        selectedDate={dateFrom || todayStr}
        onSelect={(date) => {
          // Web caps "from" at the chosen "to" (or today).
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
          // Web caps "to" at today and never lets it precede "from".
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
  logOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  logSheet: {
    maxHeight: '90%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  logHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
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
  toggleRow: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  toggleText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  sourcePickerWrap: {
    marginBottom: 16,
  },
  sourcePicker: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  sourcePickerText: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  pickerDropdown: {
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 6,
    overflow: 'hidden',
  },
  pickerOption: {
    padding: 12,
    paddingHorizontal: 16,
  },
  pickerOptionText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  loader: {
    paddingVertical: 60,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tilesRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  tile: {
    flex: 1,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
  },
  tileIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  tileValue: {
    fontFamily: 'Poppins-SemiBold', fontSize: 22,
    marginBottom: 4,
  },
  tileLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
  },
  tileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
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
    flex: 1,
    fontFamily: 'Urbanist-Bold', fontSize: 16,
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
    fontFamily: 'Urbanist-Bold', fontSize: 15,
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
  emptyChart: {
    textAlign: 'center',
    paddingVertical: 40,
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  chart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 160,
    paddingTop: 10,
  },
  barColumn: {
    flex: 1,
    alignItems: 'center',
    height: '100%',
    justifyContent: 'flex-end',
  },
  barWrap: {
    width: '60%',
    height: '85%',
    justifyContent: 'flex-end',
  },
  bar: {
    borderRadius: 6,
    minHeight: 4,
  },
  barLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    marginTop: 6,
    transform: [{ rotate: '-45deg' }],
  },
});
