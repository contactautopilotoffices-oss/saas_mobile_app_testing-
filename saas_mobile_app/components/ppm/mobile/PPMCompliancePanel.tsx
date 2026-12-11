/**
 * PPM Compliance tab — port of web PPMCompliance.tsx: full-year overview for
 * the selected year (GET /api/ppm/reports for 1 Jan – 31 Dec): compliance
 * ring, KPIs, status distribution, 12-month trend, per-system compliance.
 */

import React, { useRef, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, TouchableOpacity, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { keepPreviousData } from '@tanstack/react-query';
import { ppmService, type PPMReportData } from '@/services/ppmService';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import {
  Card,
  SectionTitle,
  Kpi,
  KpiRow,
  MonthlyBars,
  ProgressBar,
  LegendDot,
  EmptyState,
  Loading,
  STATUS_PALETTE,
  complianceColor,
  todayISTStr,
  panelStyles,
  type PPMColors,
} from './ui';

const ALL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function PPMCompliancePanel({ propertyId, colors }: { propertyId: string; colors: PPMColors }) {
  const currentYear = Number(todayISTStr().slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  // Same key shape and fetcher as PPMReportsPanel, so an identical range shares one cache entry.
  const reportQuery = useServerQuery<PPMReportData>(
    ['ppm', propertyId, 'reports', from, to],
    async () => {
      const res = await ppmService.fetchReport(propertyId, from, to);
      if (res.success && res.data) return res.data;
      throw new Error(String(res.error || 'Failed to load compliance'));
    },
    { placeholderData: keepPreviousData }
  );
  const report = reportQuery.data ?? null;
  const loading = reportQuery.isLoading;
  const error = reportQuery.error ? reportQuery.error.message || 'Failed to load compliance' : '';
  const { refreshing, onRefresh } = usePullToRefresh(reportQuery.refetch);

  // While a new year loads, the previous year's report stays on screen; label it with
  // the year it belongs to, not the one being fetched.
  const shownYearRef = useRef(year);
  if (reportQuery.data && !reportQuery.isPlaceholderData) shownYearRef.current = year;
  const shownYear = reportQuery.isPlaceholderData ? shownYearRef.current : year;

  const summary = report?.summary;
  const pct = summary?.compliance_pct || 0;
  const ringColor = complianceColor(pct);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;

  const chartRows = ALL_MONTHS.map((m) => {
    const found = report?.by_month.find((r) => r.month === `${m} ${shownYear}`);
    return { label: m, done: found?.done || 0, pending: found?.pending || 0 };
  });

  const dist = summary
    ? [
        { label: 'Done', value: summary.done, color: STATUS_PALETTE.done },
        { label: 'Pending', value: summary.pending, color: STATUS_PALETTE.pending },
        { label: 'Postponed', value: summary.postponed, color: STATUS_PALETTE.postponed },
        { label: 'Skipped', value: summary.skipped, color: STATUS_PALETTE.skipped },
      ].filter((d) => d.value > 0)
    : [];
  const distTotal = dist.reduce((a, d) => a + d.value, 0);

  return (
    <ScrollView
      contentContainerStyle={panelStyles.scroll}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
    >
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Text style={[st.title, { color: colors.text }]}>PPM Compliance</Text>
          <Text style={[st.sub, { color: colors.textTertiary }]}>Full-year compliance overview</Text>
        </View>
        <TouchableOpacity onPress={() => setYear((y) => y - 1)} style={st.yearBtn}>
          <ChevronLeft size={18} color={colors.textSecondary} />
        </TouchableOpacity>
        <Text style={[st.year, { color: colors.text }]}>{year}</Text>
        <TouchableOpacity
          onPress={() => setYear((y) => y + 1)}
          disabled={year >= currentYear}
          style={[st.yearBtn, { opacity: year >= currentYear ? 0.3 : 1 }]}
        >
          <ChevronRight size={18} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>

      {error ? <Text style={{ color: colors.error, fontFamily: 'Urbanist-Medium' }}>{error}</Text> : null}
      {loading ? <Loading colors={colors} /> : null}

      {summary ? (
        <>
          <Card colors={colors} style={{ alignItems: 'center' }}>
            <View style={{ width: 130, height: 130, alignItems: 'center', justifyContent: 'center' }}>
              <Svg width={130} height={130} viewBox="0 0 130 130" style={StyleSheet.absoluteFill}>
                <Circle cx={65} cy={65} r={radius} fill="none" stroke={colors.border} strokeWidth={10} />
                <Circle
                  cx={65}
                  cy={65}
                  r={radius}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth={10}
                  strokeDasharray={`${circumference} ${circumference}`}
                  strokeDashoffset={circumference - (pct / 100) * circumference}
                  strokeLinecap="round"
                  transform="rotate(-90 65 65)"
                />
              </Svg>
              <Text style={[st.ringPct, { color: ringColor }]}>{pct}%</Text>
              <Text style={[st.ringLabel, { color: colors.textTertiary }]}>Compliance</Text>
            </View>
          </Card>

          <KpiRow>
            <Kpi colors={colors} label="Total Tasks" value={summary.total} />
            <Kpi colors={colors} label="Completed" value={summary.done} tint={STATUS_PALETTE.done} />
            <Kpi colors={colors} label="Pending" value={summary.pending} tint={STATUS_PALETTE.pending} />
            <Kpi
              colors={colors}
              label="Postponed + Skipped"
              value={summary.postponed + summary.skipped}
              tint={STATUS_PALETTE.postponed}
            />
          </KpiRow>

          {dist.length > 0 ? (
            <Card colors={colors}>
              <SectionTitle colors={colors}>Status Distribution</SectionTitle>
              <View style={st.stack}>
                {dist.map((d) => (
                  <View key={d.label} style={{ flex: d.value / distTotal, backgroundColor: d.color }} />
                ))}
              </View>
              <View style={st.legendRow}>
                {dist.map((d) => (
                  <LegendDot key={d.label} colors={colors} color={d.color} label={`${d.label} ${d.value}`} />
                ))}
              </View>
            </Card>
          ) : null}

          <Card colors={colors}>
            <SectionTitle colors={colors}>Monthly Trend {shownYear}</SectionTitle>
            <MonthlyBars colors={colors} rows={chartRows} />
          </Card>

          {report!.by_system.length > 0 ? (
            <Card colors={colors}>
              <SectionTitle colors={colors}>System Compliance</SectionTitle>
              {report!.by_system.map((row) => {
                const c = complianceColor(row.compliance_pct);
                return (
                  <View key={row.system_name} style={st.sysRow}>
                    <View style={st.sysHead}>
                      <Text style={[st.sysName, { color: colors.text }]} numberOfLines={1}>
                        {row.system_name}
                      </Text>
                      <Text style={[st.sysPct, { color: c }]}>{row.compliance_pct}%</Text>
                    </View>
                    <View style={st.sysBar}>
                      <ProgressBar colors={colors} pct={row.compliance_pct} color={c} />
                      <Text style={[st.sysCount, { color: colors.textTertiary }]}>
                        {row.done}/{row.total}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </Card>
          ) : null}

          {summary.total === 0 ? <EmptyState colors={colors} title={`No PPM tasks found for ${shownYear}`} /> : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  sub: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  yearBtn: { padding: 8 },
  year: { fontSize: 17, fontFamily: 'Poppins-SemiBold', minWidth: 52, textAlign: 'center' },
  ringPct: { fontSize: 22, fontFamily: 'Poppins-SemiBold' },
  ringLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
  stack: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden' },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 10 },
  sysRow: { paddingVertical: 8 },
  sysHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sysName: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-Bold' },
  sysPct: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  sysBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  sysCount: { fontSize: 11, fontFamily: 'Urbanist-Bold', width: 56, textAlign: 'right' },
});
