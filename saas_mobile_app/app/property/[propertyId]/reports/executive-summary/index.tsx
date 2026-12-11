import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity, Switch, Alert, ActivityIndicator } from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronLeft, ChevronRight, FileDown } from 'lucide-react-native';
import { toast } from '@/lib/toast';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { queryKeys } from '@/utils/queryKeys';
import { BarChart, LineChart, KPICard } from '@/components/shared/ReportCharts';
import { ActionButton, Chip, ChipRow, R, useReportColors } from '@/components/reports/ReportUi';
import MonthPickerModal from '@/components/reports/MonthPickerModal';
import { executiveSummaryHtml } from '@/components/reports/reportHtml';
import {
  ExecutiveSummary, MonthStats, currentMonth, getExecutiveSummaryRange, reportErrorMessage, shareHtmlAsPdf, shiftMonth,
} from '@/services/reportsService';

// Web ExecutiveSummaryPanel presets: offsets from this month (start, end)
const PRESETS = [
  { label: 'Last 1 month', s: -1, e: -1 },
  { label: 'Last 2 months', s: -2, e: -1 },
  { label: 'Last 3 months', s: -3, e: -1 },
  { label: 'Last 6 months', s: -6, e: -1 },
  { label: 'Last 12 months', s: -12, e: -1 },
  { label: 'This month', s: 0, e: 0 },
];

function shortMonth(m: string, withYear: boolean) {
  const [y, mm] = m.split('-').map(Number);
  const d = new Date(y, mm - 1, 1);
  return d.toLocaleDateString('en-US', { month: 'short' }) + (withYear ? ` '${String(y).slice(2)}` : '');
}

function CategoryBars({ title, cats, isDark }: { title: string; cats: { name: string; count: number }[]; isDark: boolean }) {
  const c = useReportColors(isDark);
  const top = cats.slice(0, 7);
  const max = top[0]?.count || 1;
  return (
    <View style={[styles.card, { backgroundColor: c.card }]}>
      <Text style={[styles.cardTitle, { color: c.text }]}>{title}</Text>
      {top.length === 0 ? (
        <Text style={[styles.muted, { color: c.muted }]}>No tickets in this period.</Text>
      ) : top.map((cat, i) => (
        <View key={cat.name} style={styles.catRow}>
          <View style={styles.catTop}>
            <Text style={[styles.catName, { color: c.text }]} numberOfLines={1}>{i + 1}. {cat.name}</Text>
            <Text style={[styles.catCount, { color: c.text }]}>{cat.count}</Text>
          </View>
          <View style={[styles.track, { backgroundColor: c.chipBg }]}>
            <View style={[styles.fill, { width: `${(cat.count / max) * 100}%`, backgroundColor: R.blue }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

function statusOf(rate: number, totalRow = false) {
  if (rate >= 95) return { text: 'Excellent', color: '#16A34A' };
  if (rate >= 80 || totalRow) return { text: 'Needs Attention', color: '#D97706' };
  return { text: 'Critical', color: '#DC2626' };
}

export default function ExecutiveSummaryScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const c = useReportColors(isDark);
  const insets = useSafeAreaInsets();

  // Default: last 2 months (last month to this month), internal tickets excluded (web)
  const [startMonth, setStartMonth] = useState(() => shiftMonth(currentMonth(), -1));
  const [endMonth, setEndMonth] = useState(currentMonth);
  const [includeInternal, setIncludeInternal] = useState(false);
  const [picker, setPicker] = useState<null | 'start' | 'end'>(null);
  const [exporting, setExporting] = useState(false);

  const { data, isLoading, error, refetch, isFetching } = useServerQuery<ExecutiveSummary>(
    [...queryKeys.property.reportsExecutive(propertyId), startMonth, endMonth, includeInternal ? 'internal' : 'client'],
    () => getExecutiveSummaryRange(propertyId, startMonth, endMonth, includeInternal),
    { staleTime: 1000 * 60 * 5, placeholderData: (prev: ExecutiveSummary | undefined) => prev },
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const shiftRange = (delta: number) => {
    setStartMonth(s => shiftMonth(s, delta));
    setEndMonth(e => shiftMonth(e, delta));
  };
  const applyPreset = (s: number, e: number) => {
    setStartMonth(shiftMonth(currentMonth(), s));
    setEndMonth(shiftMonth(currentMonth(), e));
  };

  const exportPdf = async () => {
    if (!data?.range) return;
    setExporting(true);
    try {
      const name = `Executive_Impact_${data.property?.name || 'Report'}_${data.range.label.replace(/ /g, '_')}.pdf`;
      const kind = await shareHtmlAsPdf(executiveSummaryHtml(data), name);
      if (kind === 'html') toast.info('Saved as web page', 'PDF export is not available in this build; print the page to PDF.');
    } catch (e) {
      toast.fromError(e, "Couldn't create the PDF.");
    } finally {
      setExporting(false);
    }
  };

  const r = data?.range;
  const months: MonthStats[] = r?.months || [];
  const many = months.length > 6;
  const monthLabels = months.map(m => shortMonth(m.yearMonth, many));
  const topPeriod = r?.period.topCategories[0];
  const rateStr = r ? `${r.period.rate.toFixed(1)}%` : '0%';
  const dailyLabels = (r?.period.daily || []).map((_, i, a) => (i % Math.max(1, Math.ceil(a.length / 6)) === 0 ? `${i + 1}` : ''));

  return (
    <View style={[styles.container, { backgroundColor: c.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={R.brand} />}
      >
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} hitSlop={10}>
            <ArrowLeft size={20} color={c.text} strokeWidth={2} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: c.text }]}>Executive Summary</Text>
            {data?.property && <Text style={[styles.subtitle, { color: c.sub }]}>{data.property.name} · {data.property.code}</Text>}
          </View>
        </View>

        {/* Range picker */}
        <View style={[styles.rangeBox, { backgroundColor: c.card }]}>
          <TouchableOpacity onPress={() => shiftRange(-1)} hitSlop={10}><ChevronLeft size={20} color={R.brand} /></TouchableOpacity>
          <Text style={[styles.rangeLabel, { color: c.text }]}>{r?.label || `${startMonth} – ${endMonth}`}</Text>
          <TouchableOpacity onPress={() => shiftRange(1)} disabled={endMonth >= currentMonth()} hitSlop={10}>
            <ChevronRight size={20} color={endMonth >= currentMonth() ? '#CBD5E1' : R.brand} />
          </TouchableOpacity>
        </View>
        <ChipRow>
          {PRESETS.map(p => {
            const ps = shiftMonth(currentMonth(), p.s);
            const pe = shiftMonth(currentMonth(), p.e);
            return (
              <Chip key={p.label} label={p.label} active={startMonth === ps && endMonth === pe} onPress={() => applyPreset(p.s, p.e)} isDark={isDark} />
            );
          })}
        </ChipRow>
        <View style={styles.customRow}>
          <TouchableOpacity style={[styles.monthBtn, { backgroundColor: c.card, borderColor: c.border }]} onPress={() => setPicker('start')}>
            <Text style={[styles.monthBtnKey, { color: c.muted }]}>From</Text>
            <Text style={[styles.monthBtnVal, { color: c.text }]}>{shortMonth(startMonth, true)}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.monthBtn, { backgroundColor: c.card, borderColor: c.border }]} onPress={() => setPicker('end')}>
            <Text style={[styles.monthBtnKey, { color: c.muted }]}>To</Text>
            <Text style={[styles.monthBtnVal, { color: c.text }]}>{shortMonth(endMonth, true)}</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.toggleRow, { backgroundColor: c.card }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.toggleLabel, { color: c.text }]}>Internal tickets</Text>
            <Text style={[styles.muted, { color: c.muted }]}>{includeInternal ? 'Included in every number below' : 'Excluded (client tickets only)'}</Text>
          </View>
          <Switch value={includeInternal} onValueChange={setIncludeInternal} trackColor={{ true: '#FBBF24', false: '#CBD5E1' }} />
        </View>
        <View style={{ marginBottom: 12 }}>
          <ActionButton label="Download PDF" icon={<FileDown size={14} color="#FFF" />} onPress={exportPdf} busy={exporting} disabled={!r} color="#4F46E5" />
        </View>

        {isLoading && !data ? (
          <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />
        ) : error && !data ? (
          <ErrorState error={error} fallback="We couldn't load the summary. Please try again." onRetry={() => refetch()} retrying={isFetching} />
        ) : r ? (
          <View style={{ opacity: isFetching ? 0.6 : 1 }}>
            <View style={styles.kpiGrid}>
              <KPICard label={`Total (${r.label})`} value={r.period.total} sub={`All time total: ${r.allTimeTotal}`} color="#1E3A8A" />
              <KPICard label="Open / WIP" value={r.period.open} sub="Requires attention" color="#F97316" />
            </View>
            <View style={styles.kpiGrid}>
              <KPICard label="Closed" value={r.period.closed} sub="Includes pending validation" color="#22C55E" />
              <KPICard label="Closure Rate" value={rateStr} sub="Target: 95%" color={r.period.rate >= 95 ? '#22C55E' : '#1E3A8A'} />
            </View>

            {months.length > 0 && (
              <View style={[styles.card, { backgroundColor: c.card }]}>
                <Text style={[styles.cardTitle, { color: c.text }]}>Monthly Ticket Volume</Text>
                <BarChart data={{
                  labels: monthLabels,
                  series: [
                    { label: 'Total', data: months.map(m => m.total), color: '#475569' },
                    { label: 'Closed', data: months.map(m => m.closed), color: '#22C55E' },
                    { label: 'Open', data: months.map(m => m.open), color: '#F97316' },
                  ],
                }} />
              </View>
            )}

            {months.length > 0 && (
              <View style={[styles.card, { backgroundColor: c.card }]}>
                <Text style={[styles.cardTitle, { color: c.text }]}>Closure Rate Performance (target 95%)</Text>
                {months.map(m => (
                  <View key={m.yearMonth} style={styles.catRow}>
                    <View style={styles.catTop}>
                      <Text style={[styles.catName, { color: c.text }]}>{m.label}</Text>
                      <Text style={[styles.catCount, { color: c.text }]}>{m.rate.toFixed(1)}%</Text>
                    </View>
                    <View style={[styles.track, { backgroundColor: c.chipBg }]}>
                      <View style={[styles.fill, { width: `${Math.min(100, m.rate)}%`, backgroundColor: m.rate >= 95 ? '#22C55E' : m.rate >= 80 ? '#EAB308' : '#EF4444' }]} />
                    </View>
                  </View>
                ))}
              </View>
            )}

            {r.period.daily.length > 0 && (
              <View style={[styles.card, { backgroundColor: c.card }]}>
                <Text style={[styles.cardTitle, { color: c.text }]}>Daily Requests · {r.label}</Text>
                <LineChart data={{ labels: dailyLabels, series: [{ label: 'Requests', data: r.period.daily, color: R.brand }] }} />
              </View>
            )}

            <CategoryBars title="Top Categories · Full Period" cats={r.period.topCategories} isDark={isDark} />
            <CategoryBars title={`Top Categories · ${r.latest?.label || ''}`} cats={r.latest?.topCategories || []} isDark={isDark} />

            {r.floorChart.labels.length > 0 && r.floorChart.series.length > 0 && (
              <View style={[styles.card, { backgroundColor: c.card }]}>
                <Text style={[styles.cardTitle, { color: c.text }]}>Floor vs Categories · {r.label}</Text>
                <BarChart data={{ labels: r.floorChart.labels, series: r.floorChart.series }} />
                <View style={styles.legend}>
                  {r.floorChart.series.map(s => (
                    <View key={s.label} style={styles.legendItem}>
                      <View style={[styles.legendDot, { backgroundColor: s.color }]} />
                      <Text style={[styles.legendText, { color: c.muted }]} numberOfLines={1}>{s.label}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* Monthly performance summary, one row per month + period total */}
            <View style={[styles.card, { backgroundColor: c.card }]}>
              <Text style={[styles.cardTitle, { color: c.text }]}>Monthly Performance Summary · {r.label}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View>
                  <View style={[styles.tr, { backgroundColor: '#1E3A8A' }]}>
                    {['Month', 'Total', 'Closed', 'Open/WIP', 'Pending', 'Closure Rate', 'Top Category', 'Status'].map((h, i) => (
                      <Text key={h} style={[styles.th, { width: COLS[i] }]}>{h}</Text>
                    ))}
                  </View>
                  {months.map(m => {
                    const st = statusOf(m.rate);
                    return (
                      <View key={m.yearMonth} style={[styles.tr, { borderBottomColor: c.border, borderBottomWidth: StyleSheet.hairlineWidth }]}>
                        <Text style={[styles.td, styles.tdBold, { width: COLS[0], color: c.text }]}>{m.label}</Text>
                        <Text style={[styles.td, { width: COLS[1], color: c.muted }]}>{m.total}</Text>
                        <Text style={[styles.td, { width: COLS[2], color: c.muted }]}>{m.closed}</Text>
                        <Text style={[styles.td, { width: COLS[3], color: c.muted }]}>{m.open}</Text>
                        <Text style={[styles.td, { width: COLS[4], color: c.muted }]}>{m.pending}</Text>
                        <Text style={[styles.td, styles.tdBold, { width: COLS[5], color: c.text }]}>{m.rate.toFixed(1)}%</Text>
                        <Text style={[styles.td, { width: COLS[6], color: c.muted }]} numberOfLines={1}>
                          {m.topCategories[0] ? `${m.topCategories[0].name} (${m.topCategories[0].count})` : '—'}
                        </Text>
                        <Text style={[styles.td, styles.tdBold, { width: COLS[7], color: st.color }]}>{st.text}</Text>
                      </View>
                    );
                  })}
                  <View style={[styles.tr, { borderTopColor: '#1E3A8A', borderTopWidth: 2 }]}>
                    {['TOTAL', r.period.total, r.period.closed, r.period.open, r.period.pending, rateStr, topPeriod?.name || 'N/A'].map((v, i) => (
                      <Text key={i} style={[styles.td, styles.tdBold, { width: COLS[i], color: '#1E3A8A' }]} numberOfLines={1}>{String(v)}</Text>
                    ))}
                    <Text style={[styles.td, styles.tdBold, { width: COLS[7], color: statusOf(r.period.rate, true).color }]}>{statusOf(r.period.rate, true).text}</Text>
                  </View>
                </View>
              </ScrollView>
            </View>
          </View>
        ) : null}
      </ScrollView>

      <MonthPickerModal
        visible={picker === 'start'}
        title="From month"
        value={startMonth}
        maxMonth={endMonth}
        onClose={() => setPicker(null)}
        onPick={setStartMonth}
        isDark={isDark}
      />
      <MonthPickerModal
        visible={picker === 'end'}
        title="To month"
        value={endMonth}
        minMonth={startMonth}
        onClose={() => setPicker(null)}
        onPick={setEndMonth}
        isDark={isDark}
      />
    </View>
  );
}

const COLS = [120, 50, 55, 70, 60, 85, 150, 110];

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, paddingBottom: 100 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  title: { fontSize: 22, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 13, fontFamily: 'Urbanist-Regular' },
  rangeBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, marginBottom: 10 },
  rangeLabel: { fontFamily: 'Poppins-SemiBold', fontSize: 15 },
  customRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  monthBtn: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  monthBtnKey: { fontFamily: 'Urbanist-Medium', fontSize: 10 },
  monthBtnVal: { fontFamily: 'Poppins-Medium', fontSize: 13 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, padding: 12, marginVertical: 10 },
  toggleLabel: { fontFamily: 'Poppins-Medium', fontSize: 13 },
  muted: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  loadingWrap: { alignItems: 'center', gap: 10, paddingTop: 40 },
  errorText: { color: '#EF4444', fontFamily: 'Urbanist-Regular', fontSize: 14 },
  kpiGrid: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  card: { borderRadius: 14, padding: 16, marginBottom: 12 },
  cardTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 14, marginBottom: 12 },
  catRow: { marginBottom: 10 },
  catTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4, gap: 8 },
  catName: { flex: 1, fontFamily: 'Urbanist-Medium', fontSize: 13 },
  catCount: { fontFamily: 'Poppins-SemiBold', fontSize: 13 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '45%' },
  legendDot: { width: 8, height: 8, borderRadius: 2 },
  legendText: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  tr: { flexDirection: 'row', alignItems: 'center' },
  th: { color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 11, paddingVertical: 8, paddingHorizontal: 6 },
  td: { fontFamily: 'Urbanist-Regular', fontSize: 12, paddingVertical: 9, paddingHorizontal: 6 },
  tdBold: { fontFamily: 'Poppins-Medium' },
});
