// @ts-nocheck
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Dimensions,
  Modal,
} from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, useAuth } from '@/context';
import { Colors } from '@/constants/Colors';

import { serverApi } from '@/lib/serverApi';
import { istToday, addDaysYmd, monthStartYmd, monthEndYmd, electricityService } from '@/services/electricityService';
import ElectricityOCRModule from '@/components/electricity/ElectricityOCRModule';
import { ShieldCheck, Building2 } from 'lucide-react-native';

// Org-wide analytics (web ElectricityAnalyticsDashboard mounted with orgId): same gate as
// the server route (canManageOrganization).
const ORG_ANALYTICS_ROLES = ['org_super_admin', 'org_admin', 'admin', 'owner'];
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import { LoadingState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAnalyticsPalette, ANALYTICS_PALETTES, GrowBar } from '@/components/electricity/AnalyticsKit';
import {
  Zap,
  TrendingUp,
  AlertTriangle,
  ArrowLeft,
  IndianRupee,
  BarChart3,
  Activity,
  ChevronDown,
  Calendar,
  X,
} from 'lucide-react-native';

const { width: SCREEN_W } = Dimensions.get('window');

// ─── Types ────────────────────────────────────────────────────────────────────

interface ElectricityMeter {
  id: string;
  name: string;
  meter_number?: string;
  meter_type?: string;
  max_load_kw?: number;
  status: string;
}

interface GridTariff {
  id: string;
  property_id: string;
  rate_per_unit: number;
  effective_from: string;
  effective_to: string | null;
  created_by?: string;
  created_at: string;
}

interface ElectricityReading {
  id: string;
  meter_id: string;
  opening_reading: number;
  closing_reading: number;
  computed_units?: number;
  final_units?: number;
  computed_cost?: number;
  tariff_rate_used?: number;
  multiplier_value_used?: number;
  multiplier_value?: number;
  reading_date?: string;
  created_at: string;
}

interface TrendPoint {
  date: string;
  cost: number;
  units: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getPeriodDates(days: number): { start: string; days: number } {
  return { start: addDaysYmd(istToday(), -days), days };
}

function formatDateLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

const fmtCost = (val: number) => val > 0 ? `₹${Math.round(val).toLocaleString()}` : '—';
const fmtUnits = (val: number) => {
  if (val === 0 || !val) return '—';
  return `${val.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kVAh`;
};

// ─── Glass Card ───────────────────────────────────────────────────────────────

function GlassCard({ children, style, intensity = 50 }: { children: React.ReactNode; style?: any; intensity?: number }) {
  const P = useAnalyticsPalette();
  const styles = STYLES[P.mode];
  return (
    <SafeBlurView intensity={intensity} tint={P.tint} style={[styles.glassCard, { borderColor: P.chipBorder }, style]}>
      <LinearGradient
        colors={P.glassGrad}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.glassCardInner}>{children}</View>
    </SafeBlurView>
  );
}

// ─── Trend Chart ──────────────────────────────────────────────────────────────

function TrendChart({
  data,
  height = 200,
  color,
  labelColor,
  formatValue,
  fillGradient,
}: {
  data: { label: string; value: number }[];
  height?: number;
  color: string;
  labelColor: string;
  formatValue?: (v: number) => string;
  fillGradient?: readonly [string, string, ...string[]];
}) {
  const P = useAnalyticsPalette();
  const styles = STYLES[P.mode];
  if (data.length === 0) return null;
  const maxVal = Math.max(...data.map((d) => d.value), 1);
  const chartW = SCREEN_W - 72;
  const barW = Math.max(6, (chartW - 32) / data.length - 3);

  return (
    <View style={{ height }}>
      <View style={[styles.barChartInner, { height: height - 24 }]}>
        <View style={styles.barChartYAxis}>
          <Text style={[styles.barChartYLabel, { color: labelColor }]}>{formatValue ? formatValue(maxVal) : maxVal.toFixed(0)}</Text>
          <Text style={[styles.barChartYLabel, { color: labelColor }]}>{formatValue ? formatValue(maxVal / 2) : (maxVal / 2).toFixed(0)}</Text>
          <Text style={[styles.barChartYLabel, { color: labelColor }]}>0</Text>
        </View>
        <View style={styles.barChartBars}>
          {data.map((d, i) => {
            const pct = maxVal > 0 ? (d.value / maxVal) * 100 : 0;
            return (
              <View key={i} style={[styles.barWrapper, { width: barW }]}>
                <View style={[styles.barChartTrack, { backgroundColor: color + '18' }]}>
                  <GrowBar
                    pct={pct}
                    minPct={1}
                    delay={Math.min(i * 15, 300)}
                    style={[styles.barChartBar, { backgroundColor: color }]}
                  />
                  {fillGradient && (
                    <LinearGradient
                      colors={fillGradient as readonly [string, string, ...string[]]}
                      style={[StyleSheet.absoluteFill, { opacity: 0.25, borderRadius: 4 }]}
                    />
                  )}
                </View>
                {data.length <= 14 && (
                  <Text style={[styles.barChartXLabel, { color: labelColor }]} numberOfLines={1}>
                    {d.label}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

// ─── Metric Tile ──────────────────────────────────────────────────────────────

function MetricTile({
  label,
  value,
  unit,
  icon,
  accentColor,
  subtitle,
  timeframe,
  onTimeframeChange,
  isCustom,
}: {
  label: string;
  value: string;
  unit?: string;
  icon: React.ReactNode;
  accentColor: string;
  subtitle?: string;
  timeframe?: 'today' | 'month';
  onTimeframeChange?: (t: 'today' | 'month') => void;
  isCustom?: boolean;
}) {
  const P = useAnalyticsPalette();
  const styles = STYLES[P.mode];
  return (
    <View style={{ flex: 1, borderRadius: 24, overflow: 'hidden', marginBottom: 12 }}>
      <SafeBlurView intensity={60} tint={P.tint} style={[styles.glassCard, { borderColor: accentColor + '30', borderWidth: 1, margin: 0, padding: 0, flex: 1 }]}>
        <LinearGradient colors={[accentColor + '15', 'transparent']} style={StyleSheet.absoluteFill} />
        <View style={styles.glassCardInner}>
          <View style={styles.metricHeader}>
            <View style={[styles.metricIconWrap, { backgroundColor: accentColor + '25', shadowColor: accentColor, shadowOpacity: 0.4, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 5 }]}>
              {icon}
            </View>
            {isCustom ? (
              <View style={[styles.customBadge, { backgroundColor: accentColor + '18' }]}>
                <Text style={[styles.customBadgeText, { color: accentColor }]}>Custom</Text>
              </View>
            ) : onTimeframeChange ? (
              <View style={styles.metricToggle}>
                <TouchableOpacity
                  onPress={() => onTimeframeChange('today')}
                  style={[styles.metricToggleBtn, timeframe === 'today' && { backgroundColor: accentColor + '25' }]}
                >
                  <Text style={[styles.metricToggleText, { color: timeframe === 'today' ? accentColor : P.soft }]}>Today</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => onTimeframeChange('month')}
                  style={[styles.metricToggleBtn, timeframe === 'month' && { backgroundColor: accentColor + '25' }]}
                >
                  <Text style={[styles.metricToggleText, { color: timeframe === 'month' ? accentColor : P.soft }]}>Month</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
          <View style={styles.metricValueWrap}>
            <Text style={[styles.metricValue, { color: P.strong }]}>{value}</Text>
            {unit && <Text style={[styles.metricUnit, { color: P.soft }]}>{unit}</Text>}
          </View>
          <Text style={[styles.metricSub, { color: P.soft, marginBottom: 4 }]}>{subtitle}</Text>
          <Text style={[styles.metricLabel, { color: P.mute }]}>{label}</Text>
        </View>
      </SafeBlurView>
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function ElectricityAnalyticsScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();
  const P = useAnalyticsPalette();
  const styles = STYLES[P.mode];
  // Accent text/icon colours: bright on dark (unchanged), deeper shades on white for contrast.
  const A = P.mode === 'dark'
    ? { amber: '#F59E0B', mint: '#34D399', teal: '#2DD4BF', blue: '#60A5FA', red: '#F87171', sky: '#38BDF8', green: '#10B981', ok: '#34C759', warn: '#FF9F0A', brand: '#708F96', gold: '#FBBF24' }
    : { amber: '#B45309', mint: '#047857', teal: '#0F766E', blue: '#1D4ED8', red: '#DC2626', sky: '#0369A1', green: '#047857', ok: '#047857', warn: '#B45309', brand: '#5A737A', gold: '#D97706' };

  // UI State
  const [viewMode, setViewMode] = useState<'combined' | 'meter'>('combined');
  const [selectedMeterId, setSelectedMeterId] = useState<string>('all');
  const [costTimeframe, setCostTimeframe] = useState<'today' | 'month'>('month');
  const [unitsTimeframe, setUnitsTimeframe] = useState<'today' | 'month'>('month');
  const [trendMetric, setTrendMetric] = useState<'cost' | 'units'>('cost');
  const [trendPeriod, setTrendPeriod] = useState<'7D' | '30D'>('7D');
  const [isCustomRange, setIsCustomRange] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showMeterPicker, setShowMeterPicker] = useState(false);

  // Data State
  const [showOCRCenter, setShowOCRCenter] = useState(false);

  // Scope: this property, or every property of the organization (org admins)
  const { membership } = useAuth();
  const [scope, setScope] = useState<'property' | 'org'>('property');
  const orgId = membership?.org_id ?? null;
  const canViewOrg = !!orgId && (!!membership?.is_master_admin || ORG_ANALYTICS_ROLES.includes(String(membership?.org_role || '').toLowerCase()));

  const todayStr = istToday();

  const fetchData = useCallback(async () => {
    if (!propertyId) return { meters: [] as ElectricityMeter[], activeTariff: 0, rawReadings: { today: [] as ElectricityReading[], month: [] as ElectricityReading[], prevMonth: [] as ElectricityReading[], trend: [] as ElectricityReading[], custom: [] as ElectricityReading[] } };
    if (scope === 'org' && orgId) {
      // Web: org view reads /organizations/[orgId]/electricity-readings (main meters only, no tariff fallback).
      const monthStart = monthStartYmd(todayStr, 0);
      const prevMonthStart = monthStartYmd(todayStr, -1);
      const prevMonthEnd = monthEndYmd(todayStr, -1);
      const trendStart = addDaysYmd(todayStr, -30);
      const recentStart = [todayStr, monthStart, trendStart, prevMonthStart].sort()[0];
      const [recentRes, customRes] = await Promise.all([
        electricityService.fetchOrgElectricity(orgId, { startDate: recentStart }),
        isCustomRange && dateFrom && dateTo
          ? electricityService.fetchOrgElectricity(orgId, { startDate: dateFrom, endDate: dateTo })
          : Promise.resolve(null),
      ]);
      if (!recentRes.success) throw new Error(String(recentRes.error?.message || 'Failed to load organization readings'));
      const rows = recentRes.data.readings as any[];
      return {
        meters: recentRes.data.meters as any[],
        properties: recentRes.data.properties,
        activeTariff: 0,
        rawReadings: {
          today: rows.filter((r) => r.reading_date === todayStr),
          month: rows.filter((r) => r.reading_date >= monthStart),
          prevMonth: rows.filter((r) => r.reading_date >= prevMonthStart && r.reading_date <= prevMonthEnd),
          trend: rows.filter((r) => r.reading_date >= trendStart),
          custom: (customRes?.data.readings as any[]) || [],
        },
      };
    }
    try {
      const metersRes = await serverApi.query<ElectricityMeter[]>({
        table: 'electricity_meters',
        action: 'select',
        select: '*',
        filters: [
          { op: 'eq', column: 'property_id', value: propertyId },
          { op: 'is', column: 'deleted_at', value: null },
        ],
        orders: [{ column: 'name', ascending: true }],
      });
      const mts = (metersRes.data as ElectricityMeter[]) || [];

      // Tariff
      let currentTariff = 0;
      const tariffRes = await serverApi.query<GridTariff[]>({
        table: 'grid_tariffs',
        action: 'select',
        select: '*',
        filters: [
          { op: 'eq', column: 'property_id', value: propertyId },
          { op: 'lte', column: 'effective_from', value: todayStr },
        ],
        orders: [{ column: 'effective_from', ascending: false }],
      });
      const tariffs = (tariffRes.data || []) as GridTariff[];
      // Same window as get_active_grid_tariff: started on/before today and not ended (effective_to)
      const active = tariffs.find((t) => !t.effective_to || t.effective_to >= todayStr);
      if (active) {
        currentTariff = active.rate_per_unit || 0;
      }

      // Calendar-month boundaries of the IST business date (string arithmetic, no TZ shift)
      const monthStart = monthStartYmd(todayStr, 0);
      const prevMonthStart = monthStartYmd(todayStr, -1);
      const prevMonthEnd = monthEndYmd(todayStr, -1);
      const trendStart = addDaysYmd(todayStr, -30);

      const baseFilters = [{ op: 'eq' as const, column: 'property_id', value: propertyId }];

      const [todayR, monthR, prevMonthR, trendR] = await Promise.all([
        serverApi.query<ElectricityReading[]>({ table: 'electricity_readings', action: 'select', filters: [...baseFilters, { op: 'eq', column: 'reading_date', value: todayStr }] }),
        serverApi.query<ElectricityReading[]>({ table: 'electricity_readings', action: 'select', filters: [...baseFilters, { op: 'gte', column: 'reading_date', value: monthStart }] }),
        serverApi.query<ElectricityReading[]>({ table: 'electricity_readings', action: 'select', filters: [...baseFilters, { op: 'gte', column: 'reading_date', value: prevMonthStart }, { op: 'lte', column: 'reading_date', value: prevMonthEnd }] }),
        serverApi.query<ElectricityReading[]>({ table: 'electricity_readings', action: 'select', filters: [...baseFilters, { op: 'gte', column: 'reading_date', value: trendStart }] }),
      ]);

      let customR: any = { data: [] };
      if (isCustomRange && dateFrom && dateTo) {
        customR = await serverApi.query<ElectricityReading[]>({
          table: 'electricity_readings',
          action: 'select',
          filters: [...baseFilters, { op: 'gte', column: 'reading_date', value: dateFrom }, { op: 'lte', column: 'reading_date', value: dateTo }],
        });
      }

      return {
        meters: mts,
        activeTariff: currentTariff,
        rawReadings: {
          today: (todayR.data as ElectricityReading[]) || [],
          month: (monthR.data as ElectricityReading[]) || [],
          prevMonth: (prevMonthR.data as ElectricityReading[]) || [],
          trend: (trendR.data as ElectricityReading[]) || [],
          custom: (customR.data as ElectricityReading[]) || [],
        }
      };
    } catch (e) {
      console.error('Electricity analytics fetch error:', e);
      return { meters: [] as ElectricityMeter[], activeTariff: 0, rawReadings: { today: [] as ElectricityReading[], month: [] as ElectricityReading[], prevMonth: [] as ElectricityReading[], trend: [] as ElectricityReading[], custom: [] as ElectricityReading[] } };
    }
  }, [propertyId, isCustomRange, dateFrom, dateTo, scope, orgId, todayStr]);

  const analyticsKey = queryKeys.property.electricityAnalytics(propertyId);
  // The key carries scope + custom range, so each range is cached on its own and a
  // range change fetches instead of showing the previous range's data.
  const rangeKey = isCustomRange && dateFrom && dateTo ? `${dateFrom}_${dateTo}` : 'default';
  const { data, isLoading, refetch } = useServerQuery(
    scope === 'org' ? [...analyticsKey, 'org', rangeKey] : [...analyticsKey, rangeKey],
    fetchData,
    { staleTime: 1000 * 60 * 5, refetchOnMount: true, placeholderData: (prev: any) => prev }
  );

  const meters = data?.meters ?? [];
  const activeTariff = data?.activeTariff ?? 0;
  const rawReadings = data?.rawReadings ?? { today: [], month: [], prevMonth: [], trend: [], custom: [] };
  const mainMeterIds = useMemo(
    () => new Set(meters.filter((m) => m.meter_type === 'main').map((m) => m.id)),
    [meters]
  );

  // Spinner only for a user pull, never for background refetches.
  const { refreshing: isRefreshing, onRefresh: handleRefresh } = usePullToRefresh(refetch);

  // Derived Metrics
  const metrics = useMemo(() => {
    // Web: the main view counts only meter_type 'main' (no double counting of sub/DG/solar)
    const filterFn = (r: ElectricityReading) => {
      if (viewMode === 'combined') return mainMeterIds.has(r.meter_id);
      return r.meter_id === selectedMeterId;
    };

    const calc = (readings: ElectricityReading[]) => {
      return readings.filter(filterFn).reduce(
        (acc, r) => {
          let cost = r.computed_cost || 0;
          const units = r.final_units ?? r.computed_units ?? 0;
          if (cost === 0 && activeTariff > 0) {
            cost = units * activeTariff;
          }
          return { cost: acc.cost + cost, units: acc.units + units };
        },
        { cost: 0, units: 0 }
      );
    };

    const today = calc(rawReadings.today);
    const month = calc(rawReadings.month);
    const prevMonth = calc(rawReadings.prevMonth);
    const custom = calc(rawReadings.custom);

    const avgCalc = (readings: ElectricityReading[]) => {
      const uniqueDays = new Set(readings.filter(filterFn).map((r) => r.reading_date)).size || 1;
      const totals = calc(readings);
      return { cost: totals.cost / uniqueDays, units: totals.units / uniqueDays };
    };

    const monthAvgs = avgCalc(rawReadings.month);
    const customAvgs = isCustomRange ? avgCalc(rawReadings.custom) : monthAvgs;

    return { today, month, prevMonth, custom, averages: isCustomRange ? customAvgs : monthAvgs };
  }, [rawReadings, viewMode, selectedMeterId, isCustomRange, activeTariff, mainMeterIds]);

  // Chart Data
  const chartData = useMemo(() => {
    // Web: the main view counts only meter_type 'main' (no double counting of sub/DG/solar)
    const filterFn = (r: ElectricityReading) => {
      if (viewMode === 'combined') return mainMeterIds.has(r.meter_id);
      return r.meter_id === selectedMeterId;
    };

    if (isCustomRange && dateFrom && dateTo) {
      const result: TrendPoint[] = [];
      const relevant = rawReadings.custom.filter(filterFn);
      for (let dateStr = dateFrom; dateStr <= dateTo; dateStr = addDaysYmd(dateStr, 1)) {
        const label = formatDateLabel(dateStr);
        const dayReadings = relevant.filter((r) => r.reading_date === dateStr);
        const dayTotals = dayReadings.reduce(
          (acc, r) => {
            let cost = r.computed_cost || 0;
            const units = r.final_units ?? r.computed_units ?? 0;
            if (cost === 0 && activeTariff > 0) cost = units * activeTariff;
            return { cost: acc.cost + cost, units: acc.units + units };
          },
          { cost: 0, units: 0 }
        );
        result.push({ date: label, cost: dayTotals.cost, units: dayTotals.units });
      }
      return result;
    }

    const days = trendPeriod === '7D' ? 7 : 30;
    const result: TrendPoint[] = [];
    const relevant = rawReadings.trend.filter(filterFn);

    for (let i = days - 1; i >= 0; i--) {
      const dateStr = addDaysYmd(todayStr, -i);
      const label = formatDateLabel(dateStr);
      const dayReadings = relevant.filter((r) => r.reading_date === dateStr);
      const dayTotals = dayReadings.reduce(
        (acc, r) => {
          let cost = r.computed_cost || 0;
          const units = r.final_units ?? r.computed_units ?? 0;
          if (cost === 0 && activeTariff > 0) cost = units * activeTariff;
          return { cost: acc.cost + cost, units: acc.units + units };
        },
        { cost: 0, units: 0 }
      );
      result.push({ date: label, cost: dayTotals.cost, units: dayTotals.units });
    }
    return result;
  }, [rawReadings.trend, rawReadings.custom, trendPeriod, viewMode, selectedMeterId, isCustomRange, dateFrom, dateTo, activeTariff, mainMeterIds]);

  const trendChartData = useMemo(() => {
    return chartData.map((d) => ({ label: d.date, value: trendMetric === 'cost' ? d.cost : d.units }));
  }, [chartData, trendMetric]);

  const displayCost = isCustomRange ? metrics.custom.cost : costTimeframe === 'today' ? metrics.today.cost : metrics.month.cost;
  const displayUnits = isCustomRange ? metrics.custom.units : unitsTimeframe === 'today' ? metrics.today.units : metrics.month.units;

  // Per-meter totals
  const perMeterTotals = useMemo(() => {
    const m: Record<string, number> = {};
    meters.forEach((mt) => { m[mt.id] = 0; });
    rawReadings.month.forEach((r) => { m[r.meter_id] = (m[r.meter_id] ?? 0) + (r.final_units ?? r.computed_units ?? 0); });
    return m;
  }, [rawReadings.month, meters]);

  // Daily stats
  const dailyStats = useMemo(() => {
    const buckets: Record<string, number[]> = {};
    const days = trendPeriod === '7D' ? 7 : 30;
    for (let i = days - 1; i >= 0; i--) {
      buckets[addDaysYmd(todayStr, -i)] = [];
    }
    rawReadings.trend.forEach((r) => {
      const d = r.reading_date;
      const inScope = viewMode === 'combined' ? mainMeterIds.has(r.meter_id) : r.meter_id === selectedMeterId;
      if (d && buckets[d] && inScope) {
        buckets[d].push(r.final_units ?? r.computed_units ?? 0);
      }
    });
    const dailyTotals = Object.values(buckets).map((vals) => vals.reduce((a, b) => a + b, 0));
    if (dailyTotals.length === 0) return { peak: 0, avg: 0, low: 0 };
    return {
      peak: Math.max(...dailyTotals),
      avg: dailyTotals.reduce((a, b) => a + b, 0) / dailyTotals.length,
      low: Math.min(...dailyTotals.filter((v) => v > 0)) || 0,
    };
  }, [rawReadings.trend, trendPeriod, viewMode, selectedMeterId, mainMeterIds, todayStr]);

  const selectedMeterName = meters.find((m) => m.id === selectedMeterId)?.name || 'All Meters';

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      {/* Gradient Background */}
      <LinearGradient colors={P.bg} style={StyleSheet.absoluteFill} />

      {/* Header */}
      <GlassCard intensity={60} style={styles.headerCard}>
        <LinearGradient
          colors={P.headerGrad}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.headerTop}>
          <IconButton accessibilityLabel="Back" style={styles.backBtn} onPress={() => router.back()}>
            <ArrowLeft size={20} color={P.text} />
          </IconButton>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Zap size={18} color={A.amber} />
            <Text style={styles.headerTitle}>Grid Power Analytics</Text>
          </View>
          <IconButton accessibilityLabel="OCR control center" style={styles.backBtn} onPress={() => setShowOCRCenter(true)}>
            <ShieldCheck size={18} color={A.mint} />
          </IconButton>
        </View>

        {canViewOrg && (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            {([['property', 'This Property', Zap], ['org', 'All Properties', Building2]] as const).map(([key, label, Icon]) => (
              <TouchableOpacity
                key={key}
                onPress={() => { setScope(key); setSelectedMeterId('all'); setViewMode('combined'); }}
                style={{
                  flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
                  paddingVertical: 8, borderRadius: 12, borderWidth: 1,
                  backgroundColor: scope === key ? 'rgba(245,158,11,0.18)' : P.hairline,
                  borderColor: scope === key ? 'rgba(245,158,11,0.45)' : P.chipBorder,
                }}
              >
                <Icon size={14} color={scope === key ? A.amber : P.soft} />
                <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: scope === key ? A.amber : P.soft }}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Tariff Badge */}
        {activeTariff > 0 ? (
          <View style={[styles.tariffBadge, { backgroundColor: 'rgba(52,199,89,0.15)', borderColor: 'rgba(52,199,89,0.25)' }]}>
            <Text style={[styles.tariffText, { color: A.ok }]}>Active Tariff: ₹{activeTariff}/kVAh</Text>
          </View>
        ) : (
          <View style={[styles.tariffBadge, { backgroundColor: 'rgba(255,159,10,0.15)', borderColor: 'rgba(255,159,10,0.25)' }]}>
            <AlertTriangle size={12} color={A.warn} />
            <Text style={[styles.tariffText, { color: A.warn }]}>No Active Tariff</Text>
          </View>
        )}

        {/* View Mode + Date Range */}
        <View style={styles.headerControls}>
          <View style={styles.scopeToggle}>
            <TouchableOpacity
              onPress={() => { setViewMode('combined'); setSelectedMeterId('all'); }}
              style={[styles.scopeBtn, viewMode === 'combined' && styles.scopeBtnActive]}
            >
              <Text style={[styles.scopeText, viewMode === 'combined' && styles.scopeTextActive]}>Main</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => { setViewMode('meter'); if (meters.length) setSelectedMeterId(meters[0].id); }}
              style={[styles.scopeBtn, viewMode === 'meter' && styles.scopeBtnActive]}
            >
              <Text style={[styles.scopeText, viewMode === 'meter' && styles.scopeTextActive]}>Meter</Text>
              {viewMode === 'meter' && <ChevronDown size={12} color={P.text} />}
            </TouchableOpacity>
          </View>

          <TouchableOpacity style={styles.dateRangeBtn} onPress={() => setShowDatePicker(true)}>
            <Calendar size={14} color={P.soft} />
            <Text style={styles.dateRangeText}>
              {isCustomRange ? `${dateFrom} → ${dateTo}` : 'Date Range'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Meter Selector */}
        {viewMode === 'meter' && (
          <TouchableOpacity style={styles.meterSelector} onPress={() => setShowMeterPicker(true)}>
            <Text style={styles.meterSelectorText}>{selectedMeterName}</Text>
            <ChevronDown size={14} color={P.soft} />
          </TouchableOpacity>
        )}
      </GlassCard>

      {isLoading && !data ? (
        <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 16 }} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} tintColor="#708F96" />}
        >
          {/* Summary Tiles */}
          <View style={styles.tilesRow}>
            <MetricTile
              label="ELECTRICITY COST"
              value={fmtCost(displayCost)}
              accentColor={A.teal}
              icon={<IndianRupee size={18} color={A.teal} />}
              subtitle={isCustomRange ? `${dateFrom} to ${dateTo}` : costTimeframe === 'today' ? 'Total today' : 'Total this month'}
              timeframe={isCustomRange ? undefined : costTimeframe}
              onTimeframeChange={isCustomRange ? undefined : setCostTimeframe}
              isCustom={isCustomRange}
            />
            <MetricTile
              label="UNITS CONSUMED"
              value={fmtUnits(displayUnits)}
              accentColor={A.blue}
              icon={<Zap size={18} color={A.blue} />}
              subtitle={isCustomRange ? `${dateFrom} to ${dateTo}` : unitsTimeframe === 'today' ? 'Total today' : 'Total this month'}
              timeframe={isCustomRange ? undefined : unitsTimeframe}
              onTimeframeChange={isCustomRange ? undefined : setUnitsTimeframe}
              isCustom={isCustomRange}
            />
          </View>

          {/* Daily Average */}
          <GlassCard style={[styles.averageCard, { borderColor: '#F59E0B' + '30', borderWidth: 1 }]} intensity={60}>
            <LinearGradient colors={['rgba(245,158,11,0.05)', 'transparent']} style={StyleSheet.absoluteFill} />
            <View style={styles.averageHeader}>
              <View style={[styles.metricIconWrap, { backgroundColor: '#F59E0B' + '25', shadowColor: '#F59E0B', shadowOpacity: 0.4, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 5 }]}>
                <BarChart3 size={18} color={A.gold} />
              </View>
              <Text style={[styles.metricLabel, { color: P.soft, marginTop: 0 }]}>DAILY AVERAGE</Text>
            </View>
            <View style={styles.averageValues}>
              <View>
                <Text style={[styles.metricValue, { color: P.strong, fontSize: 24 }]}>{fmtCost(Math.round(metrics.averages.cost))}</Text>
                <View style={[styles.miniLine, { backgroundColor: '#FBBF24', width: 24, height: 3 }]} />
              </View>
              <View>
                <Text style={[styles.averageValueSecondary, { color: P.text, fontSize: 20 }]}>{fmtUnits(Math.round(metrics.averages.units))}</Text>
                <View style={[styles.miniLine, { backgroundColor: '#FCD34D', width: 24, height: 3 }]} />
              </View>
            </View>
          </GlassCard>

          {/* Daily Stats */}
          <GlassCard style={styles.statsCard}>
            <Text style={[styles.chartTitle, { color: P.strong, marginBottom: 12 }]}>Daily Usage Summary</Text>
            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Text style={[styles.statLabel, { color: P.soft }]}>Peak Day</Text>
                <Text style={[styles.statValue, { color: A.red }]}>{dailyStats.peak.toFixed(1)}</Text>
                <Text style={[styles.statUnit, { color: P.mute }]}>kVAh</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statItem}>
                <Text style={[styles.statLabel, { color: P.soft }]}>Average</Text>
                <Text style={[styles.statValue, { color: A.sky }]}>{dailyStats.avg.toFixed(1)}</Text>
                <Text style={[styles.statUnit, { color: P.mute }]}>kVAh</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statItem}>
                <Text style={[styles.statLabel, { color: P.soft }]}>Lowest</Text>
                <Text style={[styles.statValue, { color: A.mint }]}>{dailyStats.low.toFixed(1)}</Text>
                <Text style={[styles.statUnit, { color: P.mute }]}>kVAh</Text>
              </View>
            </View>
          </GlassCard>

          {/* Trend Chart */}
          <GlassCard style={styles.chartCard}>
            <View style={styles.chartHeader}>
              <View>
                <Text style={[styles.chartTitle, { color: P.text }]}>Consumption Trends</Text>
                <Text style={[styles.chartSub, { color: P.mute }]}>
                  {isCustomRange ? `${dateFrom} to ${dateTo}` : 'Analyze usage patterns over time'}
                </Text>
              </View>
            </View>

            {/* Metric Toggle */}
            <View style={styles.chartToggles}>
              <View style={styles.metricToggleRow}>
                <TouchableOpacity
                  onPress={() => setTrendMetric('cost')}
                  style={[styles.chartToggleBtn, trendMetric === 'cost' && { backgroundColor: 'rgba(45,212,191,0.2)' }]}
                >
                  <IndianRupee size={12} color={trendMetric === 'cost' ? A.teal : P.mute} />
                  <Text style={[styles.chartToggleText, { color: trendMetric === 'cost' ? A.teal : P.mute }]}>Cost</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setTrendMetric('units')}
                  style={[styles.chartToggleBtn, trendMetric === 'units' && { backgroundColor: 'rgba(96,165,250,0.2)' }]}
                >
                  <Zap size={12} color={trendMetric === 'units' ? A.blue : P.mute} />
                  <Text style={[styles.chartToggleText, { color: trendMetric === 'units' ? A.blue : P.mute }]}>Units</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.periodToggleRow}>
                <TouchableOpacity
                  onPress={() => setTrendPeriod('7D')}
                  style={[styles.periodToggleBtn, trendPeriod === '7D' && styles.periodToggleBtnActive]}
                >
                  <Text style={[styles.periodToggleText, trendPeriod === '7D' && styles.periodToggleTextActive]}>7 Days</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setTrendPeriod('30D')}
                  style={[styles.periodToggleBtn, trendPeriod === '30D' && styles.periodToggleBtnActive]}
                >
                  <Text style={[styles.periodToggleText, trendPeriod === '30D' && styles.periodToggleTextActive]}>30 Days</Text>
                </TouchableOpacity>
              </View>
            </View>

            {trendChartData.every((d) => d.value === 0) ? (
              <View style={styles.chartEmpty}>
                <TrendingUp size={32} color={P.faint} />
                <Text style={[styles.chartEmptyText, { color: P.mute }]}>No data logged for selected period</Text>
              </View>
            ) : (
              <TrendChart
                data={trendChartData}
                height={200}
                color={trendMetric === 'cost' ? '#2DD4BF' : '#60A5FA'}
                labelColor={P.soft}
                formatValue={(v) => (trendMetric === 'cost' ? `₹${v}` : `${v}`)}
                fillGradient={trendMetric === 'cost' ? ['#2DD4BF', '#0F766E'] : ['#60A5FA', '#1D4ED8']}
              />
            )}
          </GlassCard>

          {/* Cost Breakdown */}
          {activeTariff > 0 && (
            <GlassCard style={styles.chartCard}>
              <Text style={[styles.chartTitle, { color: P.text }]}>Cost Breakdown</Text>
              <Text style={[styles.chartSub, { color: P.mute, marginBottom: 12 }]}>By meter</Text>
              {meters.map((m) => {
                const units = perMeterTotals[m.id] ?? 0;
                const cost = units * activeTariff;
                const pct = displayUnits > 0 ? (units / displayUnits) * 100 : 0;
                return (
                  <View key={m.id} style={styles.costRow}>
                    <View style={styles.costLeft}>
                      <Text style={[styles.costName, { color: P.text }]}>{m.name}</Text>
                      <View style={[styles.costBarTrack, { backgroundColor: P.track }]}>
                        <GrowBar axis="width" pct={pct} style={[styles.costBarFill, { backgroundColor: '#708F96' }]} />
                      </View>
                    </View>
                    <View style={styles.costRight}>
                      <Text style={[styles.costAmount, { color: A.green }]}>{cost > 0 ? `₹${cost.toFixed(0)}` : '-'}</Text>
                      <Text style={[styles.costPct, { color: P.mute }]}>{pct.toFixed(0)}%</Text>
                    </View>
                  </View>
                );
              })}
              <View style={[styles.costTotalRow, { borderColor: P.line }]}>
                <Text style={[styles.costTotalLabel, { color: P.text }]}>Total Estimated Cost</Text>
                <Text style={[styles.costTotalAmount, { color: A.brand }]}>
                  ₹{((isCustomRange ? metrics.custom.cost : metrics.month.cost) || 0).toFixed(0)}
                </Text>
              </View>
            </GlassCard>
          )}

          {/* Meter Comparison */}
          <GlassCard style={styles.chartCard}>
            <Text style={[styles.chartTitle, { color: P.text }]}>Meter Comparison</Text>
            <Text style={[styles.chartSub, { color: P.mute, marginBottom: 12 }]}>Total kVAh consumed</Text>
            {meters.map((m) => {
              const total = perMeterTotals[m.id] ?? 0;
              const maxTotal = Math.max(...Object.values(perMeterTotals), 1);
              const pct = maxTotal > 0 ? (total / maxTotal) * 100 : 0;
              return (
                <View key={m.id} style={styles.meterCompareRow}>
                  <View style={styles.meterCompareLeft}>
                    <Text style={[styles.meterCompareName, { color: P.text }]}>{m.name}</Text>
                    <Text style={[styles.meterCompareMeta, { color: P.mute }]}>{m.meter_type || 'Meter'}</Text>
                  </View>
                  <View style={styles.meterCompareBarWrap}>
                    <View style={[styles.meterCompareTrack, { backgroundColor: P.track }]}>
                      <GrowBar axis="width" pct={pct} style={[styles.meterCompareFill, { backgroundColor: '#3B82F6' }]} />
                    </View>
                  </View>
                  <Text style={[styles.meterCompareValue, { color: P.text }]}>{total.toFixed(0)}</Text>
                </View>
              );
            })}
          </GlassCard>

          {/* Meter Summary Table */}
          <GlassCard style={styles.chartCard}>
            <Text style={[styles.chartTitle, { color: P.text, marginBottom: 10 }]}>Meter Summary</Text>
            <View style={styles.tableHeader}>
              <Text style={[styles.tableH, { color: P.mute, flex: 2 }]}>Meter</Text>
              <Text style={[styles.tableH, { color: P.mute, textAlign: 'right' }]}>Total kVAh</Text>
              <Text style={[styles.tableH, { color: P.mute, textAlign: 'right' }]}>Avg/Day</Text>
            </View>
            {meters.map((m) => {
              const total = perMeterTotals[m.id] ?? 0;
              const days = isCustomRange && dateFrom && dateTo
                ? Math.max(1, Math.round((new Date(dateTo).getTime() - new Date(dateFrom).getTime()) / (24 * 60 * 60 * 1000)) + 1)
                : 30;
              return (
                <View key={m.id} style={[styles.tableRow, { borderColor: P.track }]}>
                  <View style={{ flex: 2 }}>
                    <Text style={[styles.tableName, { color: P.text }]}>{m.name}</Text>
                    <Text style={[styles.tableMeta, { color: P.mute }]}>
                      {m.meter_type || 'Meter'} · {m.meter_number || 'No #'}
                    </Text>
                  </View>
                  <Text style={[styles.tableVal, { color: P.text, textAlign: 'right' }]}>{total.toFixed(0)}</Text>
                  <Text style={[styles.tableVal, { color: P.soft, textAlign: 'right' }]}>{(total / days).toFixed(1)}</Text>
                </View>
              );
            })}
          </GlassCard>

          <View style={{ height: 120 }} />
        </ScrollView>
      )}

      {/* Date Range Modal */}
      <AppSheet
        visible={showDatePicker}
        onClose={() => setShowDatePicker(false)}
        title="Select Date Range"
        footer={
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: P.line }]}
                onPress={() => { setIsCustomRange(false); setDateFrom(''); setDateTo(''); setShowDatePicker(false); }}
              >
                <Text style={[styles.modalBtnText, { color: P.soft }]}>Reset</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: '#4F6E75' }]}
                onPress={() => { if (dateFrom && dateTo) setIsCustomRange(true); setShowDatePicker(false); }}
              >
                <Text style={[styles.modalBtnText, { color: '#FFFFFF' }]}>Apply</Text>
              </TouchableOpacity>
            </View>
        }
      >
            <View style={styles.dateInputs}>
              <View style={[styles.dateInputWrap, { borderColor: P.chipBorder }]}>
                <Text style={[styles.dateInputLabel, { color: P.mute }]}>From</Text>
                <Text style={[styles.dateInputValue, { color: P.text }]}>{dateFrom || 'YYYY-MM-DD'}</Text>
              </View>
              <View style={[styles.dateInputWrap, { borderColor: P.chipBorder }]}>
                <Text style={[styles.dateInputLabel, { color: P.mute }]}>To</Text>
                <Text style={[styles.dateInputValue, { color: P.text }]}>{dateTo || 'YYYY-MM-DD'}</Text>
              </View>
            </View>
            <View style={styles.presetRow}>
              {[
                { label: 'Last 7 Days', from: getPeriodDates(7).start, to: todayStr },
                { label: 'Last 30 Days', from: getPeriodDates(30).start, to: todayStr },
                { label: 'This Month', from: monthStartYmd(todayStr, 0), to: todayStr },
              ].map((preset) => (
                <TouchableOpacity
                  key={preset.label}
                  style={[styles.presetBtn, { borderColor: P.chipBorder }]}
                  onPress={() => { setDateFrom(preset.from); setDateTo(preset.to); }}
                >
                  <Text style={[styles.presetText, { color: P.soft }]}>{preset.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
      </AppSheet>

      {/* Meter Picker Modal */}
      <AppSheet visible={showMeterPicker} onClose={() => setShowMeterPicker(false)} title="Select Meter">
            {meters.map((m) => (
              <TouchableOpacity
                key={m.id}
                style={[styles.meterOption, selectedMeterId === m.id && { backgroundColor: 'rgba(112,143,150,0.15)' }]}
                onPress={() => { setSelectedMeterId(m.id); setShowMeterPicker(false); }}
              >
                <Text style={[styles.meterOptionText, { color: P.text }]}>{m.name}</Text>
                {selectedMeterId === m.id && <View style={styles.meterOptionDot} />}
              </TouchableOpacity>
            ))}
      </AppSheet>

      {/* OCR Control Center — web feeds it this month's readings */}
      <ElectricityOCRModule
        visible={showOCRCenter}
        onClose={() => setShowOCRCenter(false)}
        readings={rawReadings.month as any}
        properties={scope === 'org' ? (data?.properties ?? []) : []}
        meterNames={Object.fromEntries(meters.map((m) => [m.id, m.name]))}
        colors={colors}
        onChanged={() => refetch()}
      />
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const makeStyles = (P: any) => StyleSheet.create({
  container: { flex: 1 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scrollContent: { padding: 16, paddingTop: 8, paddingBottom: 100 },

  // Glass Card
  glassCard: {
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 12,
  },
  glassCardInner: { padding: 16, position: 'relative', zIndex: 1 },

  // Header
  headerCard: { margin: 16, marginBottom: 8, marginTop: 8 },
  headerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  backBtn: { width: 36, height: 36, borderRadius: 12, backgroundColor: P.line, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 22, fontFamily: 'Poppins-SemiBold', color: P.strong },

  tariffBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 10,
  },
  tariffText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },

  headerControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  scopeToggle: { flexDirection: 'row', backgroundColor: P.track, borderRadius: 10, padding: 3 },
  scopeBtn: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 8 },
  scopeBtnActive: { backgroundColor: P.chipActive },
  scopeText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: P.soft },
  scopeTextActive: { color: P.text },

  dateRangeBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, backgroundColor: P.track },
  dateRangeText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: P.soft },

  meterSelector: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: P.hairline, borderWidth: 1, borderColor: P.line },
  meterSelectorText: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: P.text },

  // Tiles
  tilesRow: { flexDirection: 'row', gap: 12, marginBottom: 10 },
  metricTile: { flex: 1, padding: 0, overflow: 'hidden' },
  metricHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  metricIconWrap: { width: 36, height: 36, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  customBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  customBadgeText: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
  metricToggle: { flexDirection: 'row', backgroundColor: P.track, borderRadius: 8, padding: 2 },
  metricToggleBtn: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  metricToggleText: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
  metricValueWrap: { flexDirection: 'row', alignItems: 'baseline', gap: 4, marginBottom: 4 },
  metricValue: { fontSize: 24, fontFamily: 'Poppins-SemiBold', letterSpacing: -0.5 },
  metricUnit: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  metricAccentLine: { height: 3, width: 24, borderRadius: 2, marginBottom: 6 },
  metricSub: { fontSize: 10, fontFamily: 'Urbanist-Medium', marginBottom: 2 },
  metricLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.5 },

  // Average Card
  averageCard: { marginBottom: 10 },
  averageHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  averageValues: { flexDirection: 'row', gap: 24 },
  averageValueSecondary: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  miniLine: { height: 2, width: 16, borderRadius: 1, marginTop: 4 },

  // Stats Card
  statsCard: { marginBottom: 10 },
  statsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statItem: { flex: 1, alignItems: 'center' },
  statLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.3 },
  statValue: { fontSize: 22, fontFamily: 'Poppins-SemiBold', marginTop: 4 },
  statUnit: { fontSize: 10, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  statDivider: { width: 1, height: 40, backgroundColor: P.line },

  // Chart
  chartCard: { marginBottom: 10 },
  chartHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 10 },
  chartTitle: { fontSize: 16, fontFamily: 'Poppins-SemiBold' },
  chartSub: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  chartToggles: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  metricToggleRow: { flexDirection: 'row', backgroundColor: P.track, borderRadius: 10, padding: 3, gap: 2 },
  chartToggleBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  chartToggleText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
  periodToggleRow: { flexDirection: 'row', gap: 6 },
  periodToggleBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: P.chipBorder },
  periodToggleBtnActive: { backgroundColor: P.periodActiveBg, borderColor: P.periodActiveBg },
  periodToggleText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: P.soft },
  periodToggleTextActive: { color: P.periodActiveText },

  chartEmpty: { height: 160, justifyContent: 'center', alignItems: 'center', gap: 8 },
  chartEmptyText: { fontSize: 13, fontFamily: 'Urbanist-Medium' },

  // Bar Chart
  barChartInner: { flexDirection: 'row', alignItems: 'flex-end', paddingLeft: 36 },
  barChartYAxis: { position: 'absolute', left: 0, top: 0, bottom: 20, justifyContent: 'space-between', paddingVertical: 4 },
  barChartYLabel: { fontSize: 10, fontFamily: 'Urbanist-Medium', textAlign: 'right', width: 30 },
  barChartBars: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 3, paddingRight: 4 },
  barWrapper: { alignItems: 'center', justifyContent: 'flex-end' },
  barChartTrack: { width: '100%', borderRadius: 4, overflow: 'hidden', justifyContent: 'flex-end', height: '100%' },
  barChartBar: { width: '100%', borderRadius: 4 },
  barChartXLabel: { fontSize: 10, fontFamily: 'Urbanist-Medium', marginTop: 4, textAlign: 'center', width: '100%' },

  // Cost Breakdown
  costRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderColor: P.hairline },
  costLeft: { flex: 1, paddingRight: 12 },
  costName: { fontSize: 13, fontFamily: 'Poppins-SemiBold', marginBottom: 4 },
  costBarTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  costBarFill: { height: '100%', borderRadius: 2 },
  costRight: { alignItems: 'flex-end', minWidth: 70 },
  costAmount: { fontSize: 13, fontFamily: 'Poppins-SemiBold' },
  costPct: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  costTotalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12, borderTopWidth: 1 },
  costTotalLabel: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  costTotalAmount: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },

  // Meter Comparison
  meterCompareRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderColor: P.hairline },
  meterCompareLeft: { width: 100 },
  meterCompareName: { fontSize: 13, fontFamily: 'Poppins-SemiBold' },
  meterCompareMeta: { fontSize: 10, fontFamily: 'Urbanist-Medium', marginTop: 1 },
  meterCompareBarWrap: { flex: 1, paddingHorizontal: 8 },
  meterCompareTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  meterCompareFill: { height: '100%', borderRadius: 3 },
  meterCompareValue: { fontSize: 12, fontFamily: 'Poppins-SemiBold', width: 50, textAlign: 'right' },

  // Table
  tableHeader: { flexDirection: 'row', paddingVertical: 8, borderBottomWidth: 1, borderColor: P.line, marginBottom: 4 },
  tableH: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.3 },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1 },
  tableName: { fontSize: 13, fontFamily: 'Poppins-SemiBold' },
  tableMeta: { fontSize: 10, fontFamily: 'Urbanist-Medium', marginTop: 1 },
  tableVal: { fontSize: 13, fontFamily: 'Poppins-SemiBold', flex: 1 },

  // Modal
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  modalSheet: { margin: 16, marginBottom: 40, borderRadius: 24, overflow: 'hidden' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  modalTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  dateInputs: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  dateInputWrap: { flex: 1, padding: 12, borderRadius: 12, borderWidth: 1 },
  dateInputLabel: { fontSize: 11, fontFamily: 'Urbanist-Bold', marginBottom: 4, textTransform: 'uppercase' },
  dateInputValue: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  presetBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  presetText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  modalActions: { flexDirection: 'row', gap: 10 },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  modalBtnText: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },

  meterOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 8, borderRadius: 10, marginBottom: 4 },
  meterOptionText: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  meterOptionDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#708F96' },
});

// One StyleSheet per theme, built once.
const STYLES = { dark: makeStyles(ANALYTICS_PALETTES.dark), light: makeStyles(ANALYTICS_PALETTES.light) };
