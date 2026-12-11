/**
 * PPM Reports tab — port of web PPMReports.tsx: date range, KPI cards,
 * monthly trend and system breakdown from GET /api/ppm/reports.
 *
 * "Export Excel": web builds the workbook in the browser with `xlsx`; here the
 * mobile server builds the same workbook (GET /api/ppm/reports/export, exceljs)
 * and it is saved to the cache and shared.
 */

import React, { useState } from 'react';
import { View, Text, ScrollView, RefreshControl, StyleSheet } from 'react-native';
import { BarChart2, AlertCircle, Download } from 'lucide-react-native';
import { downloadServerFile, XLSX_MIME } from '@/components/water/serverFile';
import { toast } from '@/lib/toast';
import { keepPreviousData } from '@tanstack/react-query';
import { ppmService, type PPMReportData } from '@/services/ppmService';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { DateField } from '@/components/ops/Select';
import {
  Card,
  SectionTitle,
  Kpi,
  KpiRow,
  Field,
  FieldLabel,
  Button,
  MonthlyBars,
  EmptyState,
  Loading,
  STATUS_PALETTE,
  complianceColor,
  isIsoDate,
  todayISTStr,
  panelStyles,
  type PPMColors,
} from './ui';

export default function PPMReportsPanel({ propertyId, colors }: { propertyId: string; colors: PPMColors }) {
  const today = todayISTStr();
  // Web defaults: 1 Jan of the current year -> today.
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`);
  const [toDate, setToDate] = useState(today);
  // The range the report was generated for. The fields above are typed freely and only
  // applied on "Generate Report" (web refetches on every range change; typing would thrash).
  const [range, setRange] = useState({ from: `${today.slice(0, 4)}-01-01`, to: today });
  const [validationError, setValidationError] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportingRef = React.useRef(false);

  // Web exportExcel: exports the report currently shown (the generated range).
  const exportExcel = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const qs = new URLSearchParams({ propertyId, from_date: range.from, to_date: range.to });
      await downloadServerFile(
        `/api/ppm/reports/export?${qs.toString()}`,
        `Maintenance_Report_${range.from}_to_${range.to}.xlsx`,
        XLSX_MIME,
      );
    } catch (e: any) {
      toast.fromError(e, "Couldn't export the report.");
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const reportQuery = useServerQuery<PPMReportData>(
    ['ppm', propertyId, 'reports', range.from, range.to],
    async () => {
      const res = await ppmService.fetchReport(propertyId, range.from, range.to);
      if (res.success && res.data) return res.data;
      throw new Error(String(res.error || 'Failed to load report'));
    },
    { placeholderData: keepPreviousData }
  );
  const report = reportQuery.data ?? null;
  const loading = reportQuery.isFetching;
  const error = validationError || (reportQuery.error ? reportQuery.error.message || 'Failed to load report' : '');
  const { refreshing, onRefresh } = usePullToRefresh(reportQuery.refetch);

  const generate = () => {
    if (!isIsoDate(fromDate) || !isIsoDate(toDate)) {
      setValidationError('Enter both dates as YYYY-MM-DD');
      return;
    }
    if (fromDate > toDate) {
      setValidationError('From date must be on or before To date');
      return;
    }
    setValidationError('');
    // Same range -> explicit regenerate; new range -> new key (previous report stays visible meanwhile).
    if (fromDate === range.from && toDate === range.to) reportQuery.refetch();
    else setRange({ from: fromDate, to: toDate });
  };

  const summary = report?.summary;

  return (
    <ScrollView
      contentContainerStyle={panelStyles.scroll}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
      keyboardShouldPersistTaps="handled"
    >
      <Card colors={colors}>
        <View style={st.row}>
          <View style={{ flex: 1 }}>
            <FieldLabel colors={colors}>From Date</FieldLabel>
            <DateField value={fromDate} onChange={setFromDate} style={{ marginBottom: 0 }} />
          </View>
          <View style={{ flex: 1 }}>
            <FieldLabel colors={colors}>To Date</FieldLabel>
            <DateField value={toDate} onChange={setToDate} style={{ marginBottom: 0 }} />
          </View>
        </View>
        {error ? <Text style={[st.error, { color: colors.error }]}>{error}</Text> : null}
        <Button
          colors={colors}
          label="Generate Report"
          onPress={generate}
          loading={loading}
          icon={<BarChart2 size={16} color="#FFFFFF" />}
          style={{ marginTop: 14 }}
        />
        {summary ? (
          <Button
            colors={colors}
            label="Export Excel"
            variant="outline"
            onPress={exportExcel}
            loading={exporting}
            disabled={loading}
            icon={<Download size={16} color={colors.primary} />}
            style={{ marginTop: 10 }}
          />
        ) : null}
      </Card>

      {reportQuery.isLoading ? <Loading colors={colors} /> : null}

      {summary ? (
        <>
          <KpiRow>
            <Kpi colors={colors} label="Total Tasks" value={summary.total} sub="In selected period" />
            <Kpi
              colors={colors}
              label="Done"
              value={summary.done}
              sub={`Compliance: ${summary.compliance_pct}%`}
              tint={STATUS_PALETTE.done}
            />
            <Kpi colors={colors} label="Pending" value={summary.pending} sub="Awaiting completion" tint={STATUS_PALETTE.pending} />
            <Kpi
              colors={colors}
              label="Skipped/Postponed"
              value={summary.skipped + summary.postponed}
              sub={`${summary.postponed} postponed · ${summary.skipped} skipped`}
            />
          </KpiRow>

          {report!.by_month.length > 0 ? (
            <Card colors={colors}>
              <SectionTitle colors={colors}>Monthly Trend</SectionTitle>
              <MonthlyBars
                colors={colors}
                rows={report!.by_month.map((m) => ({ label: m.month.replace(/ \d{4}$/, ''), done: m.done, pending: m.pending }))}
              />
            </Card>
          ) : null}

          {report!.by_system.length > 0 ? (
            <Card colors={colors}>
              <SectionTitle colors={colors}>System Breakdown</SectionTitle>
              {report!.by_system.map((row) => {
                const c = complianceColor(row.compliance_pct);
                return (
                  <View key={row.system_name} style={[st.sysRow, { borderBottomColor: colors.border }]}>
                    <View style={st.sysHead}>
                      <Text style={[st.sysName, { color: colors.text }]} numberOfLines={2}>
                        {row.system_name}
                      </Text>
                      <View style={[st.pctPill, { backgroundColor: c + '22' }]}>
                        <Text style={[st.pctText, { color: c }]}>{row.compliance_pct}%</Text>
                      </View>
                    </View>
                    <Text style={[st.sysCounts, { color: colors.textSecondary }]}>
                      Total {row.total} · <Text style={{ color: STATUS_PALETTE.done }}>Done {row.done}</Text> ·{' '}
                      <Text style={{ color: STATUS_PALETTE.pending }}>Pending {row.pending}</Text> ·{' '}
                      <Text style={{ color: STATUS_PALETTE.postponed }}>Postponed {row.postponed}</Text> · Skipped {row.skipped}
                    </Text>
                  </View>
                );
              })}
            </Card>
          ) : null}

          {summary.total === 0 ? (
            <EmptyState
              colors={colors}
              icon={<AlertCircle size={36} color={colors.textTertiary} />}
              title="No maintenance tasks found for this period"
            />
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  error: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 8 },
  sysRow: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  sysHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sysName: { flex: 1, fontSize: 14, fontFamily: 'Urbanist-Bold' },
  sysCounts: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 4 },
  pctPill: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  pctText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
});
