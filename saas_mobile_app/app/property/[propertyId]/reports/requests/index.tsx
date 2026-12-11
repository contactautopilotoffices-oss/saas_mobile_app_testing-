import React, { useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity, ActivityIndicator, Alert,
} from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronLeft, ChevronRight, FileDown, FileSpreadsheet, FileCheck2, X } from 'lucide-react-native';
import { toast } from '@/lib/toast';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { queryKeys } from '@/utils/queryKeys';
import { BarChart, KPICard } from '@/components/shared/ReportCharts';
import ReportTicketCard from '@/components/reports/ReportTicketCard';
import { ActionButton, Chip, ChipRow, R, ReportDateField, useReportColors } from '@/components/reports/ReportUi';
import { ticketsReportHtml } from '@/components/reports/reportHtml';
import MonthPickerModal from '@/components/reports/MonthPickerModal';
import {
  RequestsFilter, RequestsPeriod, RequestsReport, FILTER_LABEL,
  buildRequestsFileName, currentMonth, filterTickets, formatReportDate, getRequestsReportForPeriod,
  monthLabel, reportErrorMessage, resolvePhotos, shareCsv, shareHtmlAsPdf, shiftMonth, ticketKpis,
  ticketsReportCsv, todayIso,
} from '@/services/reportsService';
import type { SnagTicket } from '@/utils/api/mobileApi';

// Web shows 15 cards, then "Load More" adds 30 (requests/page.tsx displayLimit)
const FIRST_PAGE = 15;
const PAGE_STEP = 30;

export default function RequestsReportScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const c = useReportColors(isDark);
  const insets = useSafeAreaInsets();

  // ── Period (R10): any month, or a custom date range ──────────────────────
  const [dateMode, setDateMode] = useState<'month' | 'custom'>('month');
  const [month, setMonth] = useState(currentMonth);
  const [customStart, setCustomStart] = useState(() => `${currentMonth()}-01`);
  const [customEnd, setCustomEnd] = useState(todayIso);
  const [pickerOpen, setPickerOpen] = useState(false);

  const customValid = !!customStart && !!customEnd && customStart <= customEnd;
  const period: RequestsPeriod = dateMode === 'custom'
    ? { mode: 'custom', startDate: customStart, endDate: customEnd }
    : { mode: 'month', month };
  const periodKey = period.mode === 'custom' ? `${period.startDate}_${period.endDate}` : period.month;

  const { data: report, isLoading, error, refetch } = useServerQuery<RequestsReport>(
    queryKeys.property.reportsRequests(propertyId, periodKey),
    () => getRequestsReportForPeriod(propertyId, period),
    { staleTime: 1000 * 60 * 5, enabled: !!propertyId && (dateMode === 'month' || customValid) },
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  // ── Filters (R11) with recomputed KPIs ───────────────────────────────────
  const [filter, setFilter] = useState<RequestsFilter>('all');
  const [displayLimit, setDisplayLimit] = useState(FIRST_PAGE);
  const [selected, setSelected] = useState<string[]>([]);

  const tickets = (report?.tickets || []) as SnagTicket[];
  const hasPendingValidation = tickets.some(t => t.status === 'pending_validation');
  const filtered = useMemo(() => filterTickets(tickets, filter), [tickets, filter]);
  const k = ticketKpis(filtered);
  const isValidationEnabled = !!report?.kpis?.isValidationEnabled;

  // Charts from the filtered tickets, like web initCharts
  const charts = useMemo(() => {
    const floor: Record<string, number> = {};
    const cat: Record<string, { open: number; closed: number }> = {};
    filtered.forEach(t => {
      const f = t.floorLabel || 'unspecified';
      floor[f] = (floor[f] || 0) + 1;
      const cn = t.category || 'Other';
      if (!cat[cn]) cat[cn] = { open: 0, closed: 0 };
      if (t.status === 'resolved' || t.status === 'closed') cat[cn].closed++; else cat[cn].open++;
    });
    const floorLabels = Object.keys(floor);
    const catLabels = Object.keys(cat);
    return {
      floorLabels, catLabels,
      // Stable chart data objects so the memoised charts skip re-rendering on ticket selection.
      floorChart: { labels: floorLabels, series: [{ label: 'Requests', data: Object.values(floor), color: R.brand }] },
      catChart: {
        labels: catLabels.map(l => (l.length > 10 ? l.slice(0, 9) + '…' : l)),
        series: [
          { label: 'Open', data: Object.values(cat).map(v => v.open), color: R.orange },
          { label: 'Closed', data: Object.values(cat).map(v => v.closed), color: R.green },
        ],
      },
    };
  }, [filtered]);

  // Flatten floors into one list; the floor label sits above the first ticket of each floor (web)
  const flattened = useMemo(() => {
    const byFloor: Record<string, SnagTicket[]> = {};
    filtered.forEach(t => { (byFloor[t.floorLabel] = byFloor[t.floorLabel] || []).push(t); });
    const out: { ticket: SnagTicket; floor: string; first: boolean }[] = [];
    Object.entries(byFloor).forEach(([floor, list]) => list.forEach((ticket, i) => out.push({ ticket, floor, first: i === 0 })));
    return out;
  }, [filtered]);

  const changeFilter = (f: RequestsFilter) => { setFilter(f); setDisplayLimit(FIRST_PAGE); };
  const changePeriod = (fn: () => void) => { fn(); setSelected([]); setDisplayLimit(FIRST_PAGE); };
  const toggle = (id: string) => setSelected(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  const allSelected = filtered.length > 0 && filtered.every(t => selected.includes(t.id));

  // ── Exports (R12) ────────────────────────────────────────────────────────
  const [busy, setBusy] = useState<null | 'csv' | 'pdf' | 'selected'>(null);
  const [progress, setProgress] = useState(0);
  const cancelRef = useRef(false);

  const propertyName = report?.property?.name || 'Property';
  const kpisFor = (list: SnagTicket[], first: string) => {
    const kk = ticketKpis(list);
    return [
      { label: first, value: kk.total, color: '#1E1E1E' },
      { label: 'Closed', value: kk.closed, color: '#22C55E' },
      { label: 'Open / WIP', value: kk.open, color: '#EAB308' },
      isValidationEnabled
        ? { label: 'Pending Validation', value: kk.pending, color: R.gold }
        : { label: 'Closure Rate', value: `${kk.rate}%`, color: '#1E1E1E' },
    ];
  };

  const exportCsv = async () => {
    if (!report) return;
    setBusy('csv');
    try {
      await shareCsv(buildRequestsFileName(propertyName, filter, period).replace('.pdf', '.csv'), ticketsReportCsv(filtered));
    } catch (e) {
      toast.fromError(e, "Couldn't create the CSV.");
    } finally {
      setBusy(null);
    }
  };

  const exportPdf = async (onlySelected: boolean) => {
    if (!report) return;
    const list = onlySelected ? filtered.filter(t => selected.includes(t.id)) : filtered;
    if (!list.length) return;
    setBusy(onlySelected ? 'selected' : 'pdf');
    setProgress(0);
    cancelRef.current = false;
    try {
      const photos = await resolvePhotos(list, setProgress, () => cancelRef.current);
      if (cancelRef.current) return;
      const generated = formatReportDate(new Date().toISOString());
      const html = ticketsReportHtml({
        title: onlySelected ? `${propertyName} — Selected Tickets` : `${propertyName} - ${FILTER_LABEL[filter]} report`,
        subtitle: `Period: ${report.month.label} | Generated: ${generated}${onlySelected ? ` | ${list.length} ticket(s) selected` : ''}`,
        kpis: kpisFor(list, onlySelected ? 'Selected' : 'Total Tickets'),
        tickets: list,
        photos,
        footer: `Generated by Autopilot | ${report.month.label} | ${generated}`,
      });
      const kind = await shareHtmlAsPdf(html, buildRequestsFileName(propertyName, filter, period, onlySelected ? 'Selected' : undefined));
      if (kind === 'html') toast.info('Saved as web page', 'PDF export is not available in this build; print the page to PDF.');
    } catch (e) {
      toast.fromError(e, "Couldn't create the PDF.");
    } finally {
      setBusy(null);
      setProgress(0);
    }
  };

  const maxMonth = currentMonth();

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
          <Text style={[styles.title, { color: c.text }]}>Requests Report</Text>
        </View>

        {/* Period */}
        <ChipRow>
          <Chip label="Month" active={dateMode === 'month'} onPress={() => changePeriod(() => setDateMode('month'))} isDark={isDark} />
          <Chip label="Custom range" active={dateMode === 'custom'} onPress={() => changePeriod(() => setDateMode('custom'))} isDark={isDark} />
        </ChipRow>
        {dateMode === 'month' ? (
          <View style={[styles.monthPicker, { backgroundColor: c.card }]}>
            <TouchableOpacity onPress={() => changePeriod(() => setMonth(m => shiftMonth(m, -1)))} hitSlop={10}>
              <ChevronLeft size={20} color={R.brand} strokeWidth={2} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setPickerOpen(true)}>
              <Text style={[styles.monthLabel, { color: c.text }]}>{monthLabel(month)}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => changePeriod(() => setMonth(m => shiftMonth(m, 1)))} disabled={month >= maxMonth} hitSlop={10}>
              <ChevronRight size={20} color={month >= maxMonth ? '#CBD5E1' : R.brand} strokeWidth={2} />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.rangeRow}>
            <ReportDateField value={customStart} maxDate={customEnd || todayIso()} onChange={v => changePeriod(() => setCustomStart(v))} isDark={isDark} placeholder="From" />
            <Text style={{ color: c.muted, fontFamily: 'Urbanist-Medium' }}>to</Text>
            <ReportDateField value={customEnd} minDate={customStart} maxDate={todayIso()} onChange={v => changePeriod(() => setCustomEnd(v))} isDark={isDark} placeholder="To" />
          </View>
        )}
        {dateMode === 'custom' && !customValid && (
          <Text style={styles.errorText}>Pick a start date on or before the end date.</Text>
        )}

        {/* Filters */}
        <View style={{ marginTop: 12 }}>
          <ChipRow>
            <Chip label="All Tickets" active={filter === 'all'} onPress={() => changeFilter('all')} isDark={isDark} />
            <Chip label="Open / In Progress" active={filter === 'open'} onPress={() => changeFilter('open')} color={R.red} isDark={isDark} />
            {hasPendingValidation && (
              <Chip label="Pending Validation" active={filter === 'pending_validation'} onPress={() => changeFilter('pending_validation')} color={R.purple} isDark={isDark} />
            )}
            <Chip label="Client / Tenant" active={filter === 'external'} onPress={() => changeFilter('external')} color={R.green} isDark={isDark} />
            <Chip label="Internal" active={filter === 'internal'} onPress={() => changeFilter('internal')} color={R.blue} isDark={isDark} />
          </ChipRow>
        </View>

        {isLoading && !report ? (
          <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />
        ) : error && !report ? (
          <ErrorState error={error} fallback="We couldn't load the report. Please try again." onRetry={() => refetch()} />
        ) : report ? (
          <>
            <Text style={[styles.propertyName, { color: c.sub }]}>
              {report.property?.name} · {report.property?.code} · {report.month?.label}
            </Text>

            {/* Exports */}
            <View style={styles.actions}>
              <ActionButton label="CSV" icon={<FileSpreadsheet size={14} color="#FFF" />} onPress={exportCsv} busy={busy === 'csv'} disabled={!!busy || filtered.length === 0} />
              <ActionButton label="Download PDF" icon={<FileDown size={14} color="#FFF" />} onPress={() => exportPdf(false)} busy={busy === 'pdf'} disabled={!!busy || filtered.length === 0} color={R.gold} />
              <ActionButton
                label={`Selected${selected.length ? ` (${selected.length})` : ''}`}
                icon={<FileCheck2 size={14} color={R.brand} />}
                onPress={() => exportPdf(true)}
                busy={busy === 'selected'}
                disabled={!!busy || filtered.filter(t => selected.includes(t.id)).length === 0}
                variant="outline"
                color={R.brand}
              />
            </View>
            {(busy === 'pdf' || busy === 'selected') && (
              <View style={[styles.progress, { backgroundColor: c.card }]}>
                <Text style={[styles.progressText, { color: c.text }]}>Preparing photos… {progress}%</Text>
                <TouchableOpacity onPress={() => { cancelRef.current = true; }} style={styles.cancelBtn}>
                  <X size={14} color={R.red} />
                  <Text style={{ color: R.red, fontFamily: 'Poppins-Medium', fontSize: 12 }}>Cancel</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* KPIs from the filtered tickets */}
            <View style={styles.kpiGrid}>
              <KPICard label={filter === 'all' ? 'Total' : FILTER_LABEL[filter]} value={k.total} sub="requests" color="#1A2332" />
              <KPICard label="Closed" value={k.closed} sub={`${k.rate}% closure`} color="#22C55E" />
            </View>
            <View style={styles.kpiGrid}>
              <KPICard label="Open / WIP" value={k.open} sub="in progress" color="#F97316" />
              {isValidationEnabled ? (
                <KPICard label="Pending Validation" value={k.pending} sub="awaiting client approval" color="#A855F7" />
              ) : (
                <KPICard label="Closure Rate" value={`${k.rate}%`} sub="completion" color="#22C55E" />
              )}
            </View>

            {charts.floorLabels.length > 0 && (
              <View style={[styles.card, { backgroundColor: c.card }]}>
                <Text style={[styles.cardTitle, { color: c.text }]}>By Floor</Text>
                <BarChart data={charts.floorChart} />
              </View>
            )}
            {charts.catLabels.length > 0 && (
              <View style={[styles.card, { backgroundColor: c.card }]}>
                <Text style={[styles.cardTitle, { color: c.text }]}>By Category</Text>
                <BarChart data={charts.catChart} />
              </View>
            )}

            {/* Selection toolbar */}
            <View style={[styles.selBar, { backgroundColor: c.card, borderColor: c.border }]}>
              <TouchableOpacity onPress={() => setSelected(allSelected ? [] : filtered.map(t => t.id))} disabled={!filtered.length}>
                <Text style={[styles.selBtn, { color: c.sub }]}>{allSelected ? 'Deselect All' : 'Select All'}</Text>
              </TouchableOpacity>
              <Text style={[styles.selText, { color: c.muted }]} numberOfLines={1}>
                {selected.length > 0 ? `${selected.length} of ${filtered.length} selected` : `${filtered.length} tickets — tap a header to select`}
              </Text>
              {selected.length > 0 && (
                <TouchableOpacity onPress={() => setSelected([])}>
                  <Text style={[styles.selBtn, { color: c.muted }]}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>

            {flattened.length === 0 ? (
              <Text style={[styles.emptyText, { color: c.muted }]}>No tickets found for this period.</Text>
            ) : (
              flattened.slice(0, displayLimit).map(({ ticket, floor, first }) => (
                <View key={ticket.id}>
                  {first && <Text style={[styles.floorHead, { color: c.sub }]}>{floor}</Text>}
                  <ReportTicketCard
                    ticket={ticket}
                    isDark={isDark}
                    selectable
                    selected={selected.includes(ticket.id)}
                    onToggle={() => toggle(ticket.id)}
                  />
                </View>
              ))
            )}
            {flattened.length > displayLimit && (
              <TouchableOpacity style={[styles.loadMore, { borderColor: R.brand }]} onPress={() => setDisplayLimit(n => n + PAGE_STEP)}>
                <Text style={[styles.loadMoreText, { color: c.sub }]}>Load More Tickets ({flattened.length - displayLimit} remaining)</Text>
              </TouchableOpacity>
            )}
            <Text style={[styles.footer, { color: c.muted }]}>
              Generated by Autopilot | {report.month?.label} | {formatReportDate(new Date().toISOString())}
            </Text>
          </>
        ) : null}
      </ScrollView>
      <MonthPickerModal
        key={month}
        visible={pickerOpen}
        value={month}
        onClose={() => setPickerOpen(false)}
        onPick={m => changePeriod(() => setMonth(m))}
        isDark={isDark}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, paddingBottom: 100 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  title: { fontSize: 22, fontFamily: 'Poppins-SemiBold' },
  monthPicker: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, marginTop: 10 },
  monthLabel: { fontFamily: 'Poppins-SemiBold', fontSize: 15 },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  loadingWrap: { justifyContent: 'center', alignItems: 'center', gap: 12, paddingTop: 40 },
  loadingText: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  errorText: { color: '#EF4444', fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 8 },
  propertyName: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 14, marginBottom: 10 },
  actions: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  progress: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 10, padding: 10, marginBottom: 12 },
  progressText: { fontFamily: 'Urbanist-Medium', fontSize: 12 },
  cancelBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  kpiGrid: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  card: { borderRadius: 14, padding: 16, marginBottom: 12 },
  cardTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 14, marginBottom: 12 },
  selBar: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12 },
  selBtn: { fontFamily: 'Poppins-Medium', fontSize: 12 },
  selText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 12 },
  floorHead: { fontFamily: 'Poppins-SemiBold', fontSize: 13, textTransform: 'capitalize', marginBottom: 8, marginTop: 4 },
  emptyText: { fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center', paddingVertical: 20 },
  loadMore: { borderWidth: 2, borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  loadMoreText: { color: R.brand, fontFamily: 'Poppins-SemiBold', fontSize: 13 },
  footer: { fontFamily: 'Urbanist-Regular', fontSize: 11, textAlign: 'center', marginTop: 20 },
});
