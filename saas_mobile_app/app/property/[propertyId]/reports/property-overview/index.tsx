/**
 * Property report (web: Reports tab → "Property report", PropertyOverviewReport.tsx, #195).
 *
 * One property, or every active property of the organisation ("All properties"), across
 * every service and module: headline tiles, an operational health scorecard, for the
 * portfolio a module-usage view and a property comparison, then one card per module with
 * the same figures, charts and Analyse sentences as web. Reads GET
 * /api/reports/property-overview, which checks access itself (property: internal member
 * of the property or its organisation; all properties: internal member of the organisation).
 * Export: the report as a PDF through the share sheet, like the other mobile reports.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity } from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, RefreshCw, FileDown, Info, Building2, Gauge, ListChecks, Ticket, Zap, Fuel, Droplets, ClipboardCheck,
  Wrench, Users, DoorOpen, Package, Boxes, FileBadge, Wallet, ShoppingCart, QrCode, CalendarCheck, CalendarDays,
  ShieldCheck, UserCircle2, CheckCircle2, ChevronRight,
} from 'lucide-react-native';
import IconButton from '@/components/ui/IconButton';
import DropdownPicker from '@/components/ui/DropdownPicker';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth, useTheme } from '@/context';
import { ActionButton, Chip, ChipRow, R, ReportDateField, useReportColors } from '@/components/reports/ReportUi';
import { propertyOverviewHtml } from '@/components/reports/propertyOverviewHtml';
import {
  BandLegend, Card, ChartTitle, Empty, Heatmap, Mix, ModuleCard, RateBar, Ranking, Scorecard, StackedTrend,
  Stat, StatGrid, StatusPill, Trend, VizProvider, useViz, vizStyles,
} from '@/components/reports/PropertyOverviewViz';
import {
  ACTIVITY_COLUMNS, C, GOOD_AT, HOW_CALCULATED, MODULE_SCORES, OKAY_AT, PRESETS, S, USAGE_MODULES, WEEKDAYS,
  band, buildReportCards, buildScorecard, fmtHours, fmtMetric, fmtPct, fmtRange, inr, moduleAnalysis, moduleRows,
  moduleSentence, moduleTable, n0, n1, partsOf, presetRange, propertyAnalysis, propertyTable, rateOf, rateParts,
  reasonOf, titleCase, todayIst, usageModuleRanking, usageRows, type Preset, type ReportCard,
} from '@/components/reports/propertyOverviewLogic';
import {
  getPropertyOverviewReport, getReportCapabilities, reportErrorMessage, shareHtmlAsPdf, type PropertyOverviewReport,
} from '@/services/reportsService';

const ALL = 'all';
/** Web: the "All properties" choice lives in the org admin dashboard (web ORG_ADMIN_ROLES). Display only. */
const ORG_ADMIN_ROLES = ['org_super_admin', 'org_admin', 'super_admin', 'master_admin'];

export default function PropertyOverviewScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const c = useReportColors(isDark);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { membership } = useAuth();

  const caps = useQuery({
    queryKey: ['reports-capabilities', propertyId],
    queryFn: () => getReportCapabilities(propertyId),
    enabled: !!propertyId,
    staleTime: 1000 * 60 * 10,
  });
  const orgId = caps.data?.organizationId || membership?.org_id || null;
  const canPickAll = !!orgId && (!!membership?.is_master_admin || ORG_ADMIN_ROLES.includes(String(membership?.org_role || '').toLowerCase()));

  const [picked, setScope] = useState<string | null>(null);
  const scope = picked || propertyId;
  const [preset, setPreset] = useState<Preset>('mtd');
  const [custom, setCustom] = useState(() => presetRange('30'));
  const range = preset === 'custom' ? custom : presetRange(preset);
  const isAll = scope === ALL;
  const scopeParam = isAll ? (orgId ? { orgId } : null) : (scope ? { propertyId: scope } : null);
  const queryKey = ['reports-property-overview', isAll ? `o:${orgId}` : `p:${scope}`, range.from, range.to];

  const report = useQuery({
    queryKey,
    queryFn: () => getPropertyOverviewReport(scopeParam!, range.from, range.to),
    enabled: !!scopeParam && range.from <= range.to,
    // Web keeps the last report for a scope and range for 10 minutes and refreshes on demand.
    staleTime: 1000 * 60 * 10,
    placeholderData: (prev: PropertyOverviewReport | undefined) => prev,
  });
  const data = report.data as PropertyOverviewReport | undefined;

  // Web Refresh button: `fresh=1` skips the server's two-minute cache.
  const [freshLoading, setFreshLoading] = useState(false);
  const freshRef = useRef(false);
  const refreshFresh = useCallback(async () => {
    if (!scopeParam || freshRef.current) return;
    freshRef.current = true;
    setFreshLoading(true);
    try {
      const fresh = await getPropertyOverviewReport(scopeParam, range.from, range.to, true);
      queryClient.setQueryData(queryKey, fresh);
    } catch (e) {
      toast.fromError(e, "Couldn't refresh the report.");
    } finally {
      freshRef.current = false;
      setFreshLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(scopeParam), range.from, range.to, queryClient]);
  const { refreshing, onRefresh } = usePullToRefresh(refreshFresh);

  const [exporting, setExporting] = useState(false);
  const exportPdf = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const name = `Property_Report_${(data.property.name || 'Property').replace(/\s+/g, '_')}_${data.range.from}_${data.range.to}.pdf`;
      const kind = await shareHtmlAsPdf(propertyOverviewHtml(data), name);
      if (kind === 'html') toast.info('Saved as web page', 'PDF export is not available in this build; print the page to PDF.');
    } catch (e) {
      toast.fromError(e, "Couldn't create the PDF.");
    } finally {
      setExporting(false);
    }
  };

  const [showHow, setShowHow] = useState(false);
  const propertyOptions = useMemo(() => {
    const list = (membership?.properties || []).map(p => ({ id: p.id, name: p.name, icon: 'business-outline' as const }));
    if (propertyId && !list.some(p => p.id === propertyId)) list.unshift({ id: propertyId, name: 'This property', icon: 'business-outline' as const });
    return list;
  }, [membership?.properties, propertyId]);
  const scopeName = isAll ? 'all properties' : propertyOptions.find(p => p.id === scope)?.name || 'this property';

  const period = data ? `${data.property.name} · ${fmtRange(data.range.from, data.range.to)}` : '';

  return (
    <View style={[styles.container, { backgroundColor: c.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <VizProvider isDark={isDark} period={period}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={R.brand} />}
        >
          <View style={styles.headerRow}>
            <IconButton accessibilityLabel="Back" onPress={() => router.back()} style={{ marginLeft: -12 }}>
              <ArrowLeft size={20} color={c.text} strokeWidth={2} />
            </IconButton>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: c.text }]}>Property report</Text>
              <Text style={[styles.subtitle, { color: c.sub }]}>Every service and module, read like an analyst: scorecard, findings, charts</Text>
            </View>
          </View>

          <DropdownPicker
            label="Property"
            value={scope}
            options={propertyOptions}
            onSelect={setScope}
            {...(canPickAll ? { allOptionLabel: 'All properties', allOptionValue: ALL } : {})}
            placeholder="Choose property..."
            modalTitle="Report for"
            compact
            accentColor={R.brand}
            containerStyle={{ marginBottom: 10 }}
          />

          <ChipRow>
            {PRESETS.map(p => <Chip key={p.id} label={p.label} active={preset === p.id} onPress={() => setPreset(p.id)} isDark={isDark} />)}
          </ChipRow>
          {preset === 'custom' && (
            <View style={styles.rangeRow}>
              <ReportDateField value={custom.from} maxDate={custom.to} onChange={v => setCustom(x => ({ ...x, from: v }))} isDark={isDark} />
              <Text style={{ color: c.muted }}>to</Text>
              <ReportDateField value={custom.to} minDate={custom.from} maxDate={todayIst()} onChange={v => setCustom(x => ({ ...x, to: v }))} isDark={isDark} />
            </View>
          )}
          <View style={styles.actions}>
            <ActionButton label="Refresh" variant="outline" color={R.brand} icon={<RefreshCw size={14} color={R.brand} />} onPress={refreshFresh} busy={freshLoading} disabled={!scopeParam || report.isLoading} />
            <ActionButton label="Download PDF" icon={<FileDown size={14} color="#FFF" />} onPress={exportPdf} busy={exporting} disabled={!data || report.isLoading} />
          </View>

          <View style={[styles.howCard, { backgroundColor: c.card, borderColor: c.border }]}>
            <BandLegend />
            <TouchableOpacity onPress={() => setShowHow(v => !v)} style={styles.howToggle} accessibilityRole="button">
              <Info size={13} color={c.text} />
              <Text style={[styles.howToggleText, { color: c.text }]}>{showHow ? 'Hide how this report is calculated' : 'How this report is calculated'}</Text>
            </TouchableOpacity>
            {showHow && HOW_CALCULATED.map((h, i) => (
              <Text key={h.title} style={[styles.howLine, { color: c.text }]}>
                {i + 1}. <Text style={{ fontFamily: 'Poppins-SemiBold' }}>{h.title}</Text> {h.text}
              </Text>
            ))}
          </View>

          {isAll && !orgId ? (
            caps.isLoading ? <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
              : <EmptyState icon="business-outline" title="Organisation not found" message="We couldn't work out this property's organisation." />
          ) : report.isLoading && !data ? (
            <View>
              <Text style={[styles.loadingText, { color: c.muted }]}>Building the report for {scopeName}…</Text>
              <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />
            </View>
          ) : report.error && !data ? (
            <ErrorState error={report.error} fallback="We couldn't load the property report. Please try again." onRetry={() => report.refetch()} retrying={report.isFetching} />
          ) : data ? (
            <View style={{ opacity: report.isFetching || freshLoading ? 0.6 : 1 }}>
              {report.error ? <Text style={styles.errorText}>{reportErrorMessage(report.error)}</Text> : null}
              <ReportBody report={data} />
            </View>
          ) : null}
        </ScrollView>
      </VizProvider>
    </View>
  );
}

// ── body ─────────────────────────────────────────────────────────────────────

function ReportBody({ report }: { report: PropertyOverviewReport }) {
  const { c } = useViz();
  const s = report.sections;
  const scorecard = useMemo(() => buildScorecard(report), [report]);
  const icon = (I: React.ComponentType<{ size?: number; color?: string }>) => <I size={15} color={c.text} />;

  const tiles: { label: string; value: string; sub?: string }[] = [
    { label: 'requests raised', value: s.tickets.available ? n0.format(s.tickets.total) : 'no data' },
    { label: 'open requests now', value: s.tickets.available ? n0.format(s.tickets.open_now) : 'no data' },
    { label: 'checklist completion', value: s.sop.available ? fmtPct(rateOf(s.sop.completed, s.sop.scheduled)) : 'no data', sub: s.sop.available ? rateParts(s.sop.completed, s.sop.scheduled) : undefined },
    { label: 'ppm compliance', value: s.ppm.available ? fmtPct(rateOf(s.ppm.done, s.ppm.total)) : 'no data', sub: s.ppm.available ? rateParts(s.ppm.done, s.ppm.total) : undefined },
    { label: `electricity ${s.electricity.available ? s.electricity.unit_label : ''}`.trim(), value: s.electricity.available ? n0.format(s.electricity.units) : 'no data' },
    { label: 'diesel litres', value: s.diesel.available ? n0.format(s.diesel.litres) : 'no data' },
    { label: 'visitors', value: s.visitors.available ? n0.format(s.visitors.total) : 'no data' },
    { label: 'petty cash paid', value: s.petty_cash.available ? inr.format(s.petty_cash.paid_amount) : 'no data' },
  ];

  return (
    <View>
      {/* Title banner */}
      <View style={styles.banner}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
          <View style={styles.bannerIcon}><Building2 size={18} color="#FFFFFF" /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.bannerTitle}>{report.property.name}</Text>
            <Text style={styles.bannerSub}>
              {report.scope === 'organization'
                ? `All properties · cumulative across ${report.properties.length} ${report.properties.length === 1 ? 'property' : 'properties'}`
                : [report.property.code, report.property.city, report.property.address].filter(Boolean).join(' · ')}
            </Text>
          </View>
        </View>
        <View style={styles.bannerRange}>
          <Text style={styles.bannerKicker}>{report.scope === 'organization' ? 'PORTFOLIO REPORT' : 'PROPERTY REPORT'}</Text>
          <Text style={styles.bannerDates}>{fmtRange(report.range.from, report.range.to)}</Text>
          <Text style={styles.bannerSub}>
            {report.range.days} days · generated {new Date(report.generated_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
          </Text>
        </View>
      </View>

      {/* Headline tiles */}
      <View style={styles.tiles}>
        {tiles.map(t => (
          <View key={t.label} style={[styles.tile, { backgroundColor: c.card, borderColor: c.border }]}>
            <Text style={[styles.tileValue, { color: c.text }]} numberOfLines={1} adjustsFontSizeToFit>{t.value}</Text>
            {t.sub ? <Text style={[vizStyles.tiny, { color: c.muted }]}>{t.sub}</Text> : null}
            <Text style={[styles.tileLabel, { color: c.muted }]}>{t.label}</Text>
          </View>
        ))}
      </View>

      {/* Scorecard */}
      <Card>
        <View style={vizStyles.cardHead}>
          <View style={[vizStyles.iconChip, { backgroundColor: c.chipBg }]}>{icon(Gauge)}</View>
          <Text style={[vizStyles.cardTitle, { color: c.text }]}>Operational health scorecard</Text>
        </View>
        <Text style={[vizStyles.small, { color: c.muted, marginBottom: 6 }]}>Every rate for the period against one target of {GOOD_AT}%. Each row shows the two numbers it was worked out from.</Text>
        <BandLegend compact />
        <View style={{ height: 8 }} />
        <Scorecard rows={scorecard} />
      </Card>

      {report.comparative && report.properties.length > 1 && (
        <>
          <UsageAcrossProperties properties={report.properties} values={report.comparative.values} days={report.range.days} />
          <PropertyComparison properties={report.properties} values={report.comparative.values} />
        </>
      )}

      {/* Requests */}
      <ModuleCard icon={icon(Ticket)} title="Requests & tickets" section={s.tickets}>
        {s.tickets.available && (() => {
          const t = s.tickets;
          return (
            <>
              <StatGrid>
                <Stat label="raised" value={n0.format(t.total)} />
                <Stat label="closed" value={n0.format(t.closed)} tone="good" />
                <Stat label="still open" value={n0.format(t.open)} tone={t.open > 0 ? 'warn' : 'default'} />
                <Stat label="pending validation" value={n0.format(t.pending_validation)} />
                <Stat label="closure rate" value={fmtPct(rateOf(t.closed, t.total))} parts={rateParts(t.closed, t.total)} tone={toneOf(rateOf(t.closed, t.total))} />
                <Stat label="avg time to close" value={fmtHours(t.avg_resolution_hours)} />
                <Stat label="sla breached" value={n0.format(t.sla_breached)} tone={t.sla_breached > 0 ? 'bad' : 'good'} />
                <Stat label="internal" value={n0.format(t.internal)} />
                <Stat label="open now (all time)" value={n0.format(t.open_now)} />
              </StatGrid>
              <Trend title="Raised vs closed per day" note="Blue = tickets created that day. Amber = tickets resolved that day. Counted separately, so closed can exceed raised." data={t.daily} series={[{ key: 'raised', name: 'Raised', color: C.blue }, { key: 'closed', name: 'Closed', color: C.amber }]} />
              <Ranking title="How long requests take to close" note="Closed tickets, grouped by hours from created to resolved" rows={t.resolution_buckets} color={C.cyan} xLabel="Closed tickets" yLabel="Time to close" />
              <Ranking title="By category" note="Tickets raised in the period, per category" rows={t.by_category} xLabel="Tickets raised" />
              <Ranking title={report.scope === 'organization' ? 'By property' : 'By floor'} note="Tickets raised in the period, per floor or per property" rows={t.by_floor} color={C.violet} xLabel="Tickets raised" />
              <Mix title="Priority mix" note="Tickets raised in the period, split by priority" parts={['urgent', 'high', 'medium', 'low'].map((p, i) => ({ name: p, value: t.by_priority.find(x => x.name === p)?.count || 0, color: [C.red, C.amber, C.blue, C.cyan][i] }))} total={t.total} />
              <Mix title="Status mix" note="Tickets raised in the period, split by current status" parts={t.by_status.slice(0, 6).map((x, i) => ({ name: x.name.replace(/_/g, ' '), value: x.count, color: [C.blue, C.amber, C.cyan, C.violet, C.magenta, C.red][i] }))} total={t.total} />
              <Heatmap title="When requests come in (weekday by hour)" note="Tickets created per weekday and hour (IST). Darker = more." grid={t.heatmap} />
            </>
          );
        })()}
      </ModuleCard>

      {/* Utilities */}
      <Card>
        <View style={vizStyles.cardHead}>
          <View style={[vizStyles.iconChip, { backgroundColor: c.chipBg }]}>{icon(Zap)}</View>
          <Text style={[vizStyles.cardTitle, { color: c.text }]}>Utilities</Text>
        </View>
        <SubHead icon={icon(Zap)} label="Electricity" />
        {s.electricity.available ? (() => {
          const e = s.electricity;
          return (
            <>
              <StatGrid>
                <Stat label={e.unit_label} value={n0.format(e.units)} />
                <Stat label="cost" value={inr.format(e.cost)} />
                <Stat label="days logged" value={`${e.days_logged}/${e.days_in_range}`} tone={toneOf(rateOf(e.days_logged, e.days_in_range))} />
              </StatGrid>
              <Trend title="Units per day (main meters)" note="Main-meter units summed per reading date. A zero day means no reading was entered." data={e.daily} series={[{ key: 'units', name: 'Units', color: C.blue }]} unit={e.unit_label} />
              <Ranking title="By main meter" note="Units per main meter in the period" rows={e.by_meter.map(m => ({ name: m.name, count: m.units }))} xLabel={e.unit_label} />
            </>
          );
        })() : <Unavailable reason={reasonOf(s.electricity)} />}
        <SubHead icon={icon(Fuel)} label="Diesel" />
        {s.diesel.available ? (() => {
          const d = s.diesel;
          return (
            <>
              <StatGrid>
                <Stat label="litres" value={n0.format(d.litres)} />
                <Stat label="cost" value={inr.format(d.cost)} />
                <Stat label="days logged" value={`${d.days_logged}/${d.days_in_range}`} tone={toneOf(rateOf(d.days_logged, d.days_in_range))} />
              </StatGrid>
              <Trend title="Litres per day" note="Litres consumed summed per reading date. A zero day means no reading was entered." data={d.daily} series={[{ key: 'litres', name: 'Litres', color: C.amber }]} unit="L" />
              <Ranking title="By generator" note="Litres per generator in the period" rows={d.by_generator.map(g => ({ name: g.name, count: g.litres }))} color={C.amber} xLabel="Litres" />
            </>
          );
        })() : <Unavailable reason={reasonOf(s.diesel)} />}
        <SubHead icon={icon(Droplets)} label="Water" />
        {s.water.available ? (() => {
          const w = s.water;
          return (
            <>
              <StatGrid>
                <Stat label="quantity" value={n0.format(w.quantity)} />
                <Stat label="cost" value={inr.format(w.cost)} />
                <Stat label="days logged" value={`${w.days_logged}/${w.days_in_range}`} tone={toneOf(rateOf(w.days_logged, w.days_in_range))} />
              </StatGrid>
              <Trend title="Quantity per day" note="Water quantity summed per reading date" data={w.daily} series={[{ key: 'quantity', name: 'Quantity', color: C.cyan }]} />
              <Ranking title="By source" note="Quantity per water source in the period" rows={w.by_source.map(x => ({ name: x.name, count: x.quantity }))} color={C.cyan} xLabel="Water quantity" />
            </>
          );
        })() : <Unavailable reason={reasonOf(s.water)} />}
        {(s.electricity.available || s.diesel.available || s.water.available) && (
          <Mix title="Utility spend split" note="Electricity cost + diesel cost + water cost for the period = 100%" parts={[
            { name: 'Electricity', value: s.electricity.available ? s.electricity.cost : 0, color: C.blue },
            { name: 'Diesel', value: s.diesel.available ? s.diesel.cost : 0, color: C.amber },
            { name: 'Water', value: s.water.available ? s.water.cost : 0, color: C.cyan },
          ]} />
        )}
      </Card>

      {/* SOP */}
      <ModuleCard icon={icon(ClipboardCheck)} title="SOP checklists" section={s.sop}>
        {s.sop.available && (
          <>
            <StatGrid>
              <Stat label="completion" value={fmtPct(rateOf(s.sop.completed, s.sop.scheduled))} parts={rateParts(s.sop.completed, s.sop.scheduled)} tone={toneOf(rateOf(s.sop.completed, s.sop.scheduled))} />
              <Stat label="scheduled" value={n0.format(s.sop.scheduled)} />
              <Stat label="completed" value={n0.format(s.sop.completed)} tone="good" />
              <Stat label="completed late" value={n0.format(s.sop.late)} tone={s.sop.late > 0 ? 'warn' : 'default'} />
              <Stat label="missed" value={n0.format(s.sop.missed)} tone={s.sop.missed > 0 ? 'bad' : 'default'} />
              <Stat label="active templates" value={n0.format(s.sop.templates)} />
            </StatGrid>
            <StackedTrend title="Checklist outcomes per day" note="Checklists due each day: completed on time, completed late, missed, or still pending" data={s.sop.daily} series={[
              { key: 'on_time', name: 'On time', color: C.blue }, { key: 'late', name: 'Late', color: C.amber },
              { key: 'missed', name: 'Missed', color: C.red }, { key: 'pending', name: 'Pending', color: S.neutral },
            ]} />
          </>
        )}
      </ModuleCard>

      {/* PPM */}
      <ModuleCard icon={icon(Wrench)} title="Planned maintenance (PPM)" section={s.ppm}>
        {s.ppm.available && (
          <>
            <StatGrid>
              <Stat label="compliance" value={fmtPct(rateOf(s.ppm.done, s.ppm.total))} parts={rateParts(s.ppm.done, s.ppm.total)} tone={toneOf(rateOf(s.ppm.done, s.ppm.total))} />
              <Stat label="overdue now" value={n0.format(s.ppm.overdue_now)} tone={s.ppm.overdue_now > 0 ? 'bad' : 'good'} />
            </StatGrid>
            <Mix title="Planned work by status" note="Maintenance jobs planned in the period, by status" parts={[
              { name: 'Done', value: s.ppm.done, color: C.blue }, { name: 'Pending', value: s.ppm.pending, color: C.amber },
              { name: 'Postponed', value: s.ppm.postponed, color: C.violet }, { name: 'Skipped', value: s.ppm.skipped, color: S.neutral },
            ]} total={s.ppm.total} />
            <PpmBySystem rows={s.ppm.by_system} />
          </>
        )}
      </ModuleCard>

      {/* Visitors */}
      <ModuleCard icon={icon(Users)} title="Visitors" section={s.visitors}>
        {s.visitors.available && (
          <>
            <StatGrid>
              <Stat label="visitors" value={n0.format(s.visitors.total)} />
              <Stat label="per day" value={n1.format(s.visitors.per_day)} />
              <Stat label="checked out" value={n0.format(s.visitors.checked_out)} tone="good" />
              <Stat label="not checked out" value={n0.format(s.visitors.checked_in)} tone={s.visitors.checked_in > 0 ? 'warn' : 'default'} />
            </StatGrid>
            <Trend title="Visitors per day" note="Visitor check-ins per day" data={s.visitors.daily} series={[{ key: 'visitors', name: 'Visitors', color: C.violet }]} />
            <Ranking title="By weekday" note="Check-ins per weekday across the period" rows={[1, 2, 3, 4, 5, 6, 0].map(i => ({ name: WEEKDAYS[i], count: s.visitors.available ? s.visitors.by_weekday[i] : 0 }))} color={C.violet} xLabel="Visitors" yLabel="Weekday" />
          </>
        )}
      </ModuleCard>

      {/* Meeting rooms */}
      <ModuleCard icon={icon(DoorOpen)} title="Meeting rooms" section={s.meeting_rooms}>
        {s.meeting_rooms.available && (
          <>
            <StatGrid>
              <Stat label="bookings" value={n0.format(s.meeting_rooms.bookings)} />
              <Stat label="hours booked" value={n1.format(s.meeting_rooms.hours_booked)} />
              <Stat label="confirmed" value={n0.format(s.meeting_rooms.confirmed)} tone="good" />
              <Stat label="cancelled" value={n0.format(s.meeting_rooms.cancelled)} tone={s.meeting_rooms.cancelled > 0 ? 'warn' : 'default'} />
            </StatGrid>
            <Trend title="Hours booked per day" note="Confirmed bookings only: end time minus start time, summed per day" data={s.meeting_rooms.daily} series={[{ key: 'hours', name: 'Hours', color: C.magenta }]} unit="h" />
            <Ranking title="By room" note="Confirmed hours per room in the period" rows={s.meeting_rooms.by_room.map(r => ({ name: r.name, count: r.hours }))} color={C.magenta} valueFormatter={v => `${n1.format(v)} h`} xLabel="Hours booked" />
          </>
        )}
      </ModuleCard>

      {/* Stock */}
      <ModuleCard icon={icon(Package)} title="Stock & consumables" section={s.stock}>
        {s.stock.available && (
          <>
            <StatGrid>
              <Stat label="items tracked" value={n0.format(s.stock.items)} />
              <Stat label="below threshold" value={n0.format(s.stock.low_stock)} tone={s.stock.low_stock > 0 ? 'warn' : 'good'} />
              <Stat label="added" value={n0.format(s.stock.added)} />
              <Stat label="consumed" value={n0.format(s.stock.removed)} />
            </StatGrid>
            <Trend title="Added vs consumed per day" note="Stock added vs stock removed, per day" data={s.stock.daily} series={[{ key: 'added', name: 'Added', color: C.blue }, { key: 'removed', name: 'Consumed', color: C.amber }]} />
            <ChartTitle title="Low stock items" note="Bar = current quantity against the item minimum (10 when none is set)" />
            {s.stock.low_stock_items.length ? s.stock.low_stock_items.map(i => (
              <View key={i.name} style={{ marginBottom: 8 }}>
                <View style={styles.lowRow}>
                  <Text style={[vizStyles.small, { color: c.text, flex: 1 }]} numberOfLines={1}>{i.name}</Text>
                  <Text style={[vizStyles.smallBold, { color: '#B91C1C' }]}>{i.quantity} <Text style={[vizStyles.small, { color: c.muted }]}>/ min {i.min}</Text></Text>
                </View>
                <View style={[styles.lowTrack, { backgroundColor: c.chipBg }]}>
                  <View style={{ width: `${Math.min(100, (i.quantity / Math.max(1, i.min)) * 100)}%`, height: '100%', borderRadius: 3, backgroundColor: S.bad }} />
                </View>
              </View>
            )) : <Empty text="every item is above its minimum" />}
          </>
        )}
      </ModuleCard>

      {/* Assets */}
      <ModuleCard icon={icon(Boxes)} title="Assets" section={s.assets}>
        {s.assets.available && (
          <>
            <StatGrid>
              <Stat label="registered" value={n0.format(s.assets.total)} />
              <Stat label="purchase value" value={inr.format(s.assets.purchase_value)} />
              <Stat label="warranty ends in 90d" value={n0.format(s.assets.warranty_expiring_90d)} tone={s.assets.warranty_expiring_90d > 0 ? 'warn' : 'default'} />
              <Stat label="events in range" value={n0.format(s.assets.events_in_range)} />
            </StatGrid>
            <Mix title="Status mix" note="All registered assets, split by status" parts={[
              { name: 'Active', value: s.assets.active, color: C.blue }, { name: 'Under repair', value: s.assets.under_repair, color: C.amber },
              { name: 'Inactive / disposed', value: s.assets.inactive, color: S.neutral },
            ]} total={s.assets.total} />
            <Ranking title="By category" note="Registered assets per category" rows={s.assets.by_category} xLabel="Assets" />
          </>
        )}
      </ModuleCard>

      {/* AMC */}
      <ModuleCard icon={icon(FileBadge)} title="AMC contracts" section={s.amc}>
        {s.amc.available && (
          <>
            <StatGrid>
              <Stat label="contracts" value={n0.format(s.amc.total)} />
              <Stat label="contract value" value={inr.format(s.amc.total_value)} />
            </StatGrid>
            <Mix title="Contract status" note="All contracts by end date: active, ending within 60 days, or already ended" parts={[
              { name: 'Active', value: Math.max(0, s.amc.active - s.amc.expiring_60d), color: C.blue },
              { name: 'Expiring in 60d', value: s.amc.expiring_60d, color: C.amber }, { name: 'Expired', value: s.amc.expired, color: C.red },
            ]} total={s.amc.total} />
            {s.amc.expiring_list.length > 0 && (
              <>
                <ChartTitle title="Expiring soon" />
                {s.amc.expiring_list.map(x => (
                  <View key={`${x.system}-${x.ends}`} style={styles.lowRow}>
                    <Text style={[vizStyles.small, { color: c.text, flex: 1 }]} numberOfLines={1}>{x.system} · {x.vendor}</Text>
                    <Text style={[vizStyles.smallBold, { color: c.text }]}>{new Date(`${x.ends}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</Text>
                  </View>
                ))}
              </>
            )}
          </>
        )}
      </ModuleCard>

      {/* Petty cash */}
      <ModuleCard icon={icon(Wallet)} title="Petty cash" section={s.petty_cash}>
        {s.petty_cash.available && (
          <>
            <StatGrid>
              <Stat label="requests" value={n0.format(s.petty_cash.requests)} />
              <Stat label="awaiting approval" value={n0.format(s.petty_cash.pending_approval)} tone={s.petty_cash.pending_approval > 0 ? 'warn' : 'default'} />
            </StatGrid>
            <Ranking title="Requested to paid" note="Sum of amount requested, approved and paid on requests created in the period" rows={[
              { name: 'Requested', count: s.petty_cash.requested_amount }, { name: 'Approved', count: s.petty_cash.approved_amount }, { name: 'Paid', count: s.petty_cash.paid_amount },
            ]} color={C.blue} valueFormatter={v => inr.format(v)} xLabel="Rupees" />
            <Mix title="By status" note="Requests created in the period, by status" parts={s.petty_cash.by_status.slice(0, 6).map((x, i) => ({ name: x.name, value: x.count, color: [C.blue, C.cyan, C.amber, C.violet, C.red, C.magenta][i] }))} total={s.petty_cash.requests} />
          </>
        )}
      </ModuleCard>

      {/* Procurement */}
      <ModuleCard icon={icon(ShoppingCart)} title="Procurement (material requests)" section={s.procurement}>
        {s.procurement.available && (
          <>
            <StatGrid>
              <Stat label="requests" value={n0.format(s.procurement.requests)} />
              <Stat label="value" value={inr.format(s.procurement.total_amount)} />
            </StatGrid>
            <Ranking title="Pending, approved, delivered" note="Material requests created in the period, grouped by status" rows={[
              { name: 'Pending', count: s.procurement.pending }, { name: 'Approved / ordered', count: s.procurement.approved },
              { name: 'Delivered', count: s.procurement.delivered }, { name: 'Rejected', count: s.procurement.rejected },
            ]} color={C.cyan} xLabel="Material requests" />
          </>
        )}
      </ModuleCard>

      {/* Guest requests */}
      <ModuleCard icon={icon(QrCode)} title="Guest requests (QR)" section={s.guest_requests}>
        {s.guest_requests.available && (
          <>
            <StatGrid>
              <Stat label="received" value={n0.format(s.guest_requests.total)} />
              <Stat label="pending" value={n0.format(s.guest_requests.pending)} tone={s.guest_requests.pending > 0 ? 'warn' : 'default'} />
            </StatGrid>
            <Mix title="Status" note="Guest QR requests received in the period, by status" parts={[
              { name: 'Resolved', value: s.guest_requests.resolved, color: C.blue }, { name: 'In progress', value: s.guest_requests.in_progress, color: C.cyan }, { name: 'Pending', value: s.guest_requests.pending, color: C.amber },
            ]} total={s.guest_requests.total} />
            <Ranking title="By category" note="Guest requests received, per category" rows={s.guest_requests.by_category} xLabel="Guest requests" />
          </>
        )}
      </ModuleCard>

      {/* Tasks */}
      <ModuleCard icon={icon(ListChecks)} title="Task manager (property team)" section={s.tasks}>
        {s.tasks.available && (
          <>
            <StatGrid>
              <Stat label="tasks assigned" value={n0.format(s.tasks.total)} />
              <Stat label="completion" value={fmtPct(rateOf(s.tasks.completed, s.tasks.total))} parts={rateParts(s.tasks.completed, s.tasks.total)} tone={toneOf(rateOf(s.tasks.completed, s.tasks.total))} />
            </StatGrid>
            <Mix title="Status" note="Tasks assigned to the property team in the period, by status" parts={[
              { name: 'Completed', value: s.tasks.completed, color: C.blue }, { name: 'In progress', value: s.tasks.in_progress, color: C.cyan }, { name: 'Pending', value: s.tasks.pending, color: C.amber },
            ]} total={s.tasks.total} />
          </>
        )}
      </ModuleCard>

      {/* Requisitions */}
      <ModuleCard icon={icon(CalendarCheck)} title="Monthly requisitions" section={s.requisitions}>
        {s.requisitions.available && (
          <>
            <StatGrid>
              <Stat label="months in range" value={n0.format(s.requisitions.months_in_range)} />
              <Stat label="submitted" value={n0.format(s.requisitions.submitted)} tone={s.requisitions.submitted >= s.requisitions.months_in_range ? 'good' : 'warn'} />
            </StatGrid>
            <Mix title="Submission state" note="Months in the period: acknowledged, uploaded, or missing" parts={[
              { name: 'Acknowledged', value: s.requisitions.acknowledged, color: C.blue },
              { name: 'Uploaded', value: Math.max(0, s.requisitions.submitted - s.requisitions.acknowledged), color: C.cyan },
              { name: 'Missing', value: s.requisitions.missing_months.length, color: C.red },
            ]} total={s.requisitions.months_in_range} />
            {s.requisitions.missing_months.length > 0 && <Text style={[vizStyles.small, { color: c.muted }]}>Not submitted: {s.requisitions.missing_months.join(', ')}</Text>}
          </>
        )}
      </ModuleCard>

      {/* Roster */}
      <ModuleCard icon={icon(CalendarDays)} title="Staff roster" section={s.roster}>
        {s.roster.available && (
          <>
            <StatGrid>
              <Stat label="shifts rostered" value={n0.format(s.roster.shifts)} />
              <Stat label="staff rostered" value={n0.format(s.roster.staff_rostered)} />
              <Stat label="days covered" value={`${s.roster.days_covered} / ${s.roster.days_in_range}`} tone={toneOf(rateOf(s.roster.days_covered, s.roster.days_in_range))} />
              <Stat label="reliever shifts" value={n0.format(s.roster.reliever_shifts)} />
            </StatGrid>
            <Mix title="Regular vs reliever shifts" note="Roster entries in the period: regular vs reliever" parts={[{ name: 'Regular', value: s.roster.shifts - s.roster.reliever_shifts, color: C.blue }, { name: 'Reliever', value: s.roster.reliever_shifts, color: C.amber }]} total={s.roster.shifts} />
          </>
        )}
      </ModuleCard>

      {/* Audit */}
      <ModuleCard icon={icon(ShieldCheck)} title="Statutory audit (current)" section={s.audit}>
        {s.audit.available && (
          <>
            <StatGrid>
              <Stat label="compliance" value={fmtPct(rateOf(s.audit.compliant, s.audit.items - s.audit.not_applicable))} parts={rateParts(s.audit.compliant, s.audit.items - s.audit.not_applicable)} tone={toneOf(rateOf(s.audit.compliant, s.audit.items - s.audit.not_applicable))} />
              <Stat label="items" value={n0.format(s.audit.items)} />
            </StatGrid>
            <Mix title="Item status" note="All audit items, current state" parts={[
              { name: 'Compliant', value: s.audit.compliant, color: C.blue }, { name: 'Pending review', value: s.audit.pending_review, color: C.amber },
              { name: 'Missing', value: s.audit.missing, color: C.red }, { name: 'Not applicable', value: s.audit.not_applicable, color: S.neutral },
            ]} total={s.audit.items} />
          </>
        )}
      </ModuleCard>

      {/* Team */}
      <ModuleCard icon={icon(UserCircle2)} title="Property team" section={s.team}>
        {s.team.available && (
          <>
            <StatGrid><Stat label="active members" value={n0.format(s.team.members)} /></StatGrid>
            <Ranking title="By role" note="Active members, by role" rows={s.team.by_role} color={C.violet} xLabel="People" />
          </>
        )}
      </ModuleCard>

      <Text style={[vizStyles.tiny, { color: c.muted, paddingHorizontal: 4, marginBottom: 12 }]}>
        Range figures count records created or planned within the selected dates (IST). Assets, AMC, stock levels, audit and team show the current state. Modules shown as &ldquo;not set up&rdquo; have no data for this property. Tap Analyse on any chart for its exact values.
      </Text>
    </View>
  );
}

function toneOf(v: number | null): 'default' | 'good' | 'warn' | 'bad' {
  return band(v);
}

function SubHead({ icon, label }: { icon: React.ReactNode; label: string }) {
  const { c } = useViz();
  return (
    <View style={[styles.subHead, { borderTopColor: c.border }]}>
      {icon}
      <Text style={[vizStyles.smallBold, { color: c.text }]}>{label}</Text>
    </View>
  );
}
function Unavailable({ reason }: { reason: string }) {
  const { c } = useViz();
  return <Text style={[vizStyles.small, { color: c.muted, fontStyle: 'italic', marginBottom: 12 }]}>{reason}</Text>;
}

/** Web PPM "By system": jobs planned per system, done vs still open (stacked horizontal bars). */
function PpmBySystem({ rows }: { rows: { name: string; total: number; done: number }[] }) {
  const { c } = useViz();
  const max = Math.max(1, ...rows.map(r => r.total));
  const table = { columns: ['System', 'Done', 'Open', 'Planned'], rows: rows.map(r => [r.name, r.done, r.total - r.done, r.total] as (string | number)[]) };
  return (
    <View style={{ marginBottom: 6 }}>
      <ChartTitle title="By system" note="Jobs planned per system: done vs still open" spec={{ title: 'By system', note: 'Jobs planned per system: done vs still open', table }} />
      {!rows.length ? <Empty /> : rows.map(r => (
        <View key={r.name} style={styles.sysRow}>
          <Text style={[vizStyles.small, { color: c.text, width: 100 }]} numberOfLines={1}>{r.name}</Text>
          <View style={[styles.sysTrack, { backgroundColor: c.chipBg }]}>
            <View style={{ width: `${(r.done / max) * 100}%`, backgroundColor: C.blue }} />
            <View style={{ width: `${((r.total - r.done) / max) * 100}%`, backgroundColor: C.amber }} />
          </View>
          <Text style={[vizStyles.smallBold, { color: c.text, minWidth: 40, textAlign: 'right' }]}>{r.done}/{r.total}</Text>
        </View>
      ))}
      {rows.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 4 }}>
          <Text style={[vizStyles.tiny, { color: C.blue }]}>■ Done</Text>
          <Text style={[vizStyles.tiny, { color: C.amber }]}>■ Open</Text>
        </View>
      )}
    </View>
  );
}

// ── organisation scope ────────────────────────────────────────────────────────

type Values = Record<string, Record<string, number | null>>;

/** Web UsageAcrossProperties: which modules the properties are using. */
function UsageAcrossProperties({ properties, values, days }: { properties: { id: string; name: string }[]; values: Values; days: number }) {
  const { open, c } = useViz();
  const [showGrid, setShowGrid] = useState(false);
  const rows = usageRows(properties, values);
  const N = properties.length;
  const pctUsing = (k: number) => Math.round((k / Math.max(1, N)) * 100);
  const toneColor = (k: number) => { const b = band(pctUsing(k)); return b === 'good' ? S.good : b === 'warn' ? S.warn : S.bad; };
  const openModule = (m: { key: string; label: string; entry: string }) => {
    const ranking = usageModuleRanking(properties, values, m.key);
    open({
      title: `${m.label}: ${m.entry} per property`,
      note: `Entries recorded in the period (${days} days). A property with none is not using the module.`,
      kind: 'ranking',
      table: { columns: ['Property', titleCase(m.entry)], rows: ranking.map(r => [r.name, r.count]) },
      render: () => <Ranking rows={ranking} xLabel={titleCase(m.entry)} bare />,
    });
  };
  const grid = [...properties].map(p => {
    const counts = USAGE_MODULES.map(m => Number(values[p.id]?.[m.key] ?? 0));
    return { p, counts, inUse: counts.filter(x => x > 0).length };
  }).sort((a, b) => b.inUse - a.inUse);
  return (
    <Card>
      <View style={vizStyles.cardHead}>
        <View style={[vizStyles.iconChip, { backgroundColor: c.chipBg }]}><ListChecks size={15} color={c.text} /></View>
        <Text style={[vizStyles.cardTitle, { color: c.text }]}>Which modules the properties are using</Text>
      </View>
      <Text style={[vizStyles.small, { color: c.muted, marginBottom: 10 }]}>A property counts as using a module when it has at least one entry in the period ({days} days). The bar is properties using it ÷ {N} properties, coloured with the same bands.</Text>
      {rows.map(({ m, using, total }) => (
        <TouchableOpacity key={m.key} onPress={() => openModule(m)} activeOpacity={0.7} style={styles.usageRow}>
          <View style={styles.usageTop}>
            <ChevronRight size={12} color={c.muted} />
            <Text style={[vizStyles.smallBold, { color: c.text, flex: 1 }]}>{m.label}</Text>
            <Text style={[vizStyles.small, { color: c.muted }]}><Text style={{ fontFamily: 'Poppins-SemiBold', color: c.text }}>{using} of {N}</Text> · {n0.format(total)} {m.entry}</Text>
          </View>
          <View style={[styles.lowTrack, { backgroundColor: c.chipBg, height: 8 }]}>
            <View style={{ width: `${pctUsing(using)}%`, height: '100%', borderRadius: 4, backgroundColor: toneColor(using) }} />
          </View>
        </TouchableOpacity>
      ))}
      <TouchableOpacity onPress={() => setShowGrid(v => !v)} style={{ marginTop: 10 }}>
        <Text style={[styles.link, { color: c.text }]}>{showGrid ? 'Hide the property by module grid' : 'Show the property by module grid (entries in the period)'}</Text>
      </TouchableOpacity>
      {showGrid && (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator style={{ marginTop: 8 }}>
            <View>
              <View style={styles.gridRow}>
                <Text style={[styles.gridFirst, styles.gridHead, { color: c.muted }]}>Property</Text>
                {USAGE_MODULES.map(m => <Text key={m.key} style={[styles.gridCell, styles.gridHead, { color: c.muted }]}>{m.label}</Text>)}
                <Text style={[styles.gridCell, styles.gridHead, { color: c.text }]}>Modules in use</Text>
              </View>
              {grid.map(({ p, counts, inUse }, i) => (
                <View key={p.id} style={[styles.gridRow, i % 2 === 0 && { backgroundColor: c.chipBg }]}>
                  <Text style={[styles.gridFirst, { color: c.text }]} numberOfLines={1}>{p.name}</Text>
                  {counts.map((v, j) => <Text key={USAGE_MODULES[j].key} style={[styles.gridCell, { color: v > 0 ? c.text : c.muted }]}>{v > 0 ? n0.format(v) : '–'}</Text>)}
                  <Text style={[styles.gridCell, { color: c.text, fontFamily: 'Poppins-SemiBold' }]}>{inUse} of {USAGE_MODULES.length}</Text>
                </View>
              ))}
            </View>
          </ScrollView>
          <Text style={[vizStyles.tiny, { color: c.muted, marginTop: 4 }]}>A dash means no entry in the period. Assets and audit are counted as of today.</Text>
        </>
      )}
    </Card>
  );
}

/** Web PropertyComparison: how each property is doing. */
function PropertyComparison({ properties, values }: { properties: { id: string; name: string }[]; values: Values }) {
  const { open, c, isDark } = useViz();
  const [sortKey, setSortKey] = useState('overall');
  const [showActivity, setShowActivity] = useState(false);
  const cards = useMemo(() => buildReportCards(properties, values), [properties, values]);
  const sorted = useMemo(() => (sortKey === 'overall' ? cards : [...cards].sort((a, b) => (b.scores[sortKey] ?? -1) - (a.scores[sortKey] ?? -1))), [cards, sortKey]);
  const best = cards.filter(x => x.overall !== null).slice(0, 3);
  const modulesInUse = MODULE_SCORES.filter(m => cards.some(x => x.scores[m.key] !== null));

  const openProperty = (card: ReportCard) => open({
    title: card.name,
    note: `Overall ${card.overall === null ? 'no data' : `${card.overall} / 100`}: the average of ${card.scored} module scores. Good in ${card.good}, needs attention in ${card.attention}.`,
    analysis: propertyAnalysis(card, cards),
    table: propertyTable(card, values),
    render: () => (
      <View style={{ gap: 8 }}>
        {MODULE_SCORES.map(m => (
          <View key={m.key}>
            <View style={styles.usageTop}>
              <Text style={[vizStyles.small, { color: c.text, flex: 1 }]}>{m.module}</Text>
              <StatusPill value={card.scores[m.key]} />
              <Text style={[vizStyles.tiny, { color: c.muted, minWidth: 56, textAlign: 'right' }]}>{partsOf(values, card.id, m.key) || ''}</Text>
            </View>
            <RateBar value={card.scores[m.key]} height={8} />
          </View>
        ))}
        <Text style={[vizStyles.smallBold, { color: c.muted, marginTop: 6 }]}>ACTIVITY IN THE PERIOD</Text>
        <View style={styles.actGrid}>
          {ACTIVITY_COLUMNS.map(a => (
            <View key={a.key} style={styles.actItem}>
              <Text style={[vizStyles.smallBold, { color: c.text, fontSize: 14 }]}>{fmtMetric(values[card.id]?.[a.key] ?? null, a.unit)}</Text>
              <Text style={[vizStyles.tiny, { color: c.muted }]}>{a.label}</Text>
            </View>
          ))}
        </View>
      </View>
    ),
  });
  const openModule = (m: { key: string; module: string; question: string }) => {
    const rows = moduleRows(cards, m.key);
    open({
      title: `${m.module}: every property`,
      note: `Score = ${m.question}, out of 100. Sorted best to lowest.`,
      analysis: moduleAnalysis(m, rows, properties),
      table: moduleTable(rows, m.key, values),
      render: () => (
        <View style={{ gap: 8 }}>
          {rows.map(r => (
            <View key={r.id}>
              <View style={styles.usageTop}>
                <Text style={[vizStyles.small, { color: c.text, flex: 1 }]} numberOfLines={1}>{r.name}</Text>
                <StatusPill value={r.scores[m.key]} />
                <Text style={[vizStyles.tiny, { color: c.muted, minWidth: 56, textAlign: 'right' }]}>{partsOf(values, r.id, m.key) || ''}</Text>
              </View>
              <RateBar value={r.scores[m.key]} height={8} />
            </View>
          ))}
        </View>
      ),
    });
  };

  return (
    <Card>
      <View style={vizStyles.cardHead}>
        <View style={[vizStyles.iconChip, { backgroundColor: c.chipBg }]}><Building2 size={15} color={c.text} /></View>
        <Text style={[vizStyles.cardTitle, { color: c.text }]}>How each property is doing</Text>
      </View>
      <Text style={[vizStyles.small, { color: c.muted, marginBottom: 10 }]}>
        Each module gets a simple score out of 100 for every property, and the overall score is the average of the modules that property uses.
        {' '}<Text style={{ color: '#047857', fontFamily: 'Poppins-SemiBold' }}>Good</Text> is {GOOD_AT} or more, <Text style={{ color: '#B45309', fontFamily: 'Poppins-SemiBold' }}>Okay</Text> is {OKAY_AT} to {GOOD_AT - 1}, <Text style={{ color: '#B91C1C', fontFamily: 'Poppins-SemiBold' }}>Needs attention</Text> is below {OKAY_AT}.
      </Text>

      <View style={[styles.bestBox, { borderColor: '#D1FAE5', backgroundColor: c.card }]}>
        <View style={styles.usageTop}>
          <CheckCircle2 size={14} color="#047857" />
          <Text style={[vizStyles.smallBold, { color: '#047857' }]}>Doing best</Text>
        </View>
        {best.length ? best.map((card, i) => (
          <TouchableOpacity key={card.id} onPress={() => openProperty(card)} style={styles.bestRow}>
            <Text style={[vizStyles.small, { color: c.text, flex: 1 }]} numberOfLines={1}><Text style={{ color: c.muted }}>{i + 1}. </Text>{card.name}</Text>
            <Text style={[vizStyles.tiny, { color: c.muted }]}><Text style={[vizStyles.smallBold, { color: c.text }]}>{card.overall}</Text> / 100 · good in {card.good} of {card.scored}</Text>
          </TouchableOpacity>
        )) : <Text style={[vizStyles.small, { color: c.muted }]}>No property has enough data yet.</Text>}
      </View>
      <Text style={[vizStyles.tiny, { color: c.muted, marginVertical: 8 }]}>
        Each module score is one rate for the period, for example checklists completed ÷ checklists due. The overall score is the plain average of the modules the property has data for. Tap a property or module to see its numbers.
      </Text>

      <ChartTitle title="Module by module" note="One sentence per module: best property, lowest property, how many need attention" />
      {modulesInUse.length ? modulesInUse.map(m => (
        <Text key={m.key} style={[vizStyles.small, { color: c.text, marginBottom: 6, lineHeight: 18 }]}>
          <Text style={{ fontFamily: 'Poppins-SemiBold' }}>{m.module}</Text>
          <Text style={{ color: c.muted }}> ({m.question})</Text>: {moduleSentence(cards, m)}
        </Text>
      )) : <Text style={[vizStyles.small, { color: c.muted, fontStyle: 'italic' }]}>No module has data for more than one property yet.</Text>}

      <View style={{ height: 10 }} />
      <ChartTitle title="Report card" note="One score per module per property. Tap a property for its breakdown, or a module to rank every property on it." />
      <ChipRow>
        <Chip label="Overall score" active={sortKey === 'overall'} onPress={() => setSortKey('overall')} isDark={isDark} />
        {modulesInUse.map(m => <Chip key={m.key} label={m.module} active={sortKey === m.key} onPress={() => setSortKey(m.key)} isDark={isDark} />)}
      </ChipRow>
      <ScrollView horizontal showsHorizontalScrollIndicator style={{ marginTop: 8 }}>
        <View>
          <View style={styles.gridRow}>
            <Text style={[styles.gridFirst, styles.gridHead, { color: c.muted }]}>Property</Text>
            <Text style={[styles.gridCell, styles.gridHead, { color: c.text }]}>Overall</Text>
            {modulesInUse.map(m => (
              <TouchableOpacity key={m.key} onPress={() => openModule(m)} style={styles.gridCellBox}>
                <Text style={[styles.gridHead, { color: c.muted, textDecorationLine: 'underline' }]} numberOfLines={1}>{m.module}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {sorted.map(card => (
            <View key={card.id} style={styles.gridRow}>
              <TouchableOpacity onPress={() => openProperty(card)} style={styles.gridFirstBox}>
                <Text style={[vizStyles.small, { color: c.text, textDecorationLine: 'underline' }]} numberOfLines={1}>{card.name}</Text>
              </TouchableOpacity>
              <View style={styles.gridCellBox}><StatusPill value={card.overall} suffix=" / 100" /></View>
              {modulesInUse.map(m => <View key={m.key} style={styles.gridCellBox}><StatusPill value={card.scores[m.key]} compact /></View>)}
            </View>
          ))}
        </View>
      </ScrollView>
      <Text style={[vizStyles.tiny, { color: c.muted, marginTop: 4 }]}>A dash means the property does not use that module, so it is left out of the overall score rather than counted against it.</Text>

      <TouchableOpacity onPress={() => setShowActivity(v => !v)} style={{ marginTop: 10 }}>
        <Text style={[styles.link, { color: c.text }]}>{showActivity ? 'Hide activity figures' : 'Show activity figures (requests, visitors, spend and more)'}</Text>
      </TouchableOpacity>
      {showActivity && (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator style={{ marginTop: 8 }}>
            <View>
              <View style={styles.gridRow}>
                <Text style={[styles.gridFirst, styles.gridHead, { color: c.muted }]}>Property</Text>
                {ACTIVITY_COLUMNS.map(a => <Text key={a.key} style={[styles.gridCell, styles.gridHead, { color: c.muted }]}>{a.label}</Text>)}
              </View>
              {sorted.map((card, i) => (
                <View key={card.id} style={[styles.gridRow, i % 2 === 0 && { backgroundColor: c.chipBg }]}>
                  <Text style={[styles.gridFirst, { color: c.text }]} numberOfLines={1}>{card.name}</Text>
                  {ACTIVITY_COLUMNS.map(a => <Text key={a.key} style={[styles.gridCell, { color: c.text }]}>{fmtMetric(values[card.id]?.[a.key] ?? null, a.unit)}</Text>)}
                </View>
              ))}
            </View>
          </ScrollView>
          <Text style={[vizStyles.tiny, { color: c.muted, marginTop: 4 }]}>These are plain counts for the period. A high or low number is not good or bad on its own: a quiet site raises fewer requests and sees fewer visitors.</Text>
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, paddingBottom: 100 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 12 },
  title: { fontSize: 22, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 12, fontFamily: 'Urbanist-Regular' },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  actions: { flexDirection: 'row', gap: 8, marginVertical: 12 },
  howCard: { borderWidth: 1, borderRadius: 18, padding: 14, marginBottom: 12 },
  howToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
  howToggleText: { fontFamily: 'Poppins-SemiBold', fontSize: 12, textDecorationLine: 'underline' },
  howLine: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17, marginTop: 6 },
  loadingText: { fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 8 },
  errorText: { color: '#EF4444', fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 10 },
  banner: { borderRadius: 18, padding: 16, marginBottom: 12, backgroundColor: '#1D4E56', gap: 12 },
  bannerIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  bannerTitle: { color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  bannerSub: { color: '#CBD5E1', fontFamily: 'Urbanist-Regular', fontSize: 12 },
  bannerRange: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.2)', paddingTop: 10 },
  bannerKicker: { color: '#CBD5E1', fontFamily: 'Poppins-SemiBold', fontSize: 10, letterSpacing: 0.8 },
  bannerDates: { color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 14 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 },
  tile: { width: '48%', flexGrow: 1, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10 },
  tileValue: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  tileLabel: { fontFamily: 'Urbanist-Medium', fontSize: 12 },
  subHead: { flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, marginBottom: 10 },
  lowRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  lowTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  sysRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  sysTrack: { flex: 1, height: 12, borderRadius: 4, overflow: 'hidden', flexDirection: 'row' },
  usageRow: { paddingVertical: 6 },
  usageTop: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  link: { fontFamily: 'Poppins-SemiBold', fontSize: 12, textDecorationLine: 'underline' },
  gridRow: { flexDirection: 'row', alignItems: 'center', minHeight: 30 },
  gridHead: { fontFamily: 'Poppins-SemiBold', fontSize: 10 },
  gridFirst: { width: 140, fontFamily: 'Urbanist-Medium', fontSize: 12, paddingHorizontal: 6 },
  gridFirstBox: { width: 140, paddingHorizontal: 6 },
  gridCell: { width: 92, fontFamily: 'Urbanist-Regular', fontSize: 11, textAlign: 'right', paddingHorizontal: 6 },
  gridCellBox: { width: 92, paddingHorizontal: 6, alignItems: 'flex-start' },
  bestBox: { borderWidth: 1, borderRadius: 14, padding: 12 },
  bestRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  actGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  actItem: { width: '50%' },
});
