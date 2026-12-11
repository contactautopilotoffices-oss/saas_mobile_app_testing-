/**
 * HR Analytics (/hr/analytics) — port of web HRAnalyticsDashboard (H-T7).
 *
 * Web computes everything client-side from the loaded ticket list; mobile does the same from GET /api/hr/tickets,
 * which the server already scopes to what the caller may see (and masks anonymous submitters).
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import HRHeaderMenuButton, { hrBackOrHome } from '@/components/hr/HRHeaderMenuButton';
import { hrErrorMessage, hrStatusLabel, hrTypeLabel, type HRTicket } from '@/services/hrService';
import { hrDirectoryService } from '@/services/hrDirectoryService';
import { statusTone, typeTone } from '@/components/hr/hrUi';
import AnalyticsBars, { type AnalyticsBarRow } from '@/components/hr/admin-tabs/AnalyticsBars';

type Period = 'all' | '30' | '90';

const EMPTY: HRTicket[] = [];
const DONE = ['resolved', 'closed'];

function countBy(list: HRTicket[], key: (t: HRTicket) => string): [string, number][] {
  const m = new Map<string, number>();
  list.forEach((t) => {
    const k = key(t);
    m.set(k, (m.get(k) || 0) + 1);
  });
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export default function HRAnalyticsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>('all');

  const { data, isLoading, isError, error, refetch, isFetching } = useServerQuery(
    ['hr', 'admin', 'tickets'],
    () => hrDirectoryService.getVisibleTickets(),
    { staleTime: 60_000 }
  );
  const pull = usePullToRefresh(refetch);
  const all = data?.tickets ?? EMPTY;
  const viewer = data?.viewer ?? null;

  const stats = useMemo(() => {
    const now = Date.now();
    const since = period === 'all' ? 0 : now - Number(period) * 86400000;
    const tickets = since ? all.filter((t) => new Date(t.created_at).getTime() >= since) : all;

    const total = tickets.length;
    const grievances = tickets.filter((t) => t.ticket_type === 'grievance').length;
    const queries = tickets.filter((t) => t.ticket_type === 'hr_query').length;
    const confidential = tickets.filter((t) => t.is_confidential || t.is_anonymous).length;
    const resolved = tickets.filter((t) => DONE.includes(t.status)).length;
    const open = total - resolved;
    const breached = tickets.filter((t) => t.sla_due_at && new Date(t.sla_due_at).getTime() < now && !DONE.includes(t.status)).length;
    const compliance = total > 0 ? Math.round(((total - breached) / total) * 100) : 100;

    const categories: AnalyticsBarRow[] = countBy(tickets, (t) => t.category?.category_name || t.category_id || 'Uncategorized')
      .slice(0, 6)
      .map(([label, value]) => ({ label, value, tone: 'teal' }));
    const locations: AnalyticsBarRow[] = countBy(tickets, (t) => String(t.employee_snapshot?.location || 'Main Site'))
      .slice(0, 8)
      .map(([label, value]) => ({ label, value, tone: 'indigo' }));
    const types: AnalyticsBarRow[] = countBy(tickets, (t) => t.ticket_type).map(([type, value]) => ({
      label: hrTypeLabel(type),
      value,
      tone: typeTone(type),
    }));
    const statuses: AnalyticsBarRow[] = countBy(tickets, (t) => t.status).map(([status, value]) => ({
      label: hrStatusLabel(status),
      value,
      tone: statusTone(status),
    }));

    return { total, grievances, queries, confidential, resolved, open, breached, compliance, categories, locations, types, statuses };
  }, [all, period]);

  const kpi = (label: string, value: string | number, icon: keyof typeof Ionicons.glyphMap, tint: string) => (
    <View key={label} style={[styles.kpi, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Ionicons name={icon} size={16} color={tint} />
      <Text style={[styles.kpiValue, { color: colors.textPrimary }]}>{value}</Text>
      <Text style={[styles.kpiLabel, { color: colors.textSecondary }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );

  const restricted = Boolean(viewer && !viewer.can_view_org_wide);

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={() => hrBackOrHome(router)} color={colors.textPrimary} />
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>HR Analytics</Text>
        <HRHeaderMenuButton />
      </View>

      {isLoading && !data ? (
        <View style={{ padding: 16 }}>
          <LoadingState variant="cards" count={4} />
        </View>
      ) : isError && !data ? (
        <ErrorState message={hrErrorMessage(error, 'Could not load HR analytics.')} onRetry={() => refetch()} retrying={isFetching} />
      ) : restricted ? (
        <EmptyState
          icon="lock-closed-outline"
          title="HR & Org Super Admins only"
          message="Analytics is available to HR and Org Super Admins."
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          refreshControl={<ThemedRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {(
              [
                ['all', 'All time'],
                ['30', 'Last 30 days'],
                ['90', 'Last 90 days'],
              ] as [Period, string][]
            ).map(([id, label]) => {
              const active = period === id;
              return (
                <PressableScale
                  key={id}
                  haptic="select"
                  onPress={() => setPeriod(id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.chip,
                    { borderColor: active ? colors.primaryFill : colors.border, backgroundColor: active ? colors.primaryFill : 'transparent' },
                  ]}
                >
                  <Text style={[styles.chipText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>{label}</Text>
                </PressableScale>
              );
            })}
          </ScrollView>

          <View style={styles.kpis}>
            {kpi('Total tickets', stats.total, 'documents-outline', colors.primary)}
            {kpi('Open', stats.open, 'time-outline', colors.warning)}
            {kpi('Resolved', stats.resolved, 'checkmark-circle-outline', colors.success)}
            {kpi('SLA breached', stats.breached, 'alert-circle-outline', colors.error)}
            {kpi('Grievances', stats.grievances, 'people-outline', colors.warning)}
            {kpi('HR queries', stats.queries, 'help-circle-outline', colors.info)}
          </View>

          <View style={[styles.compliance, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.compTitle, { color: colors.textPrimary }]}>SLA compliance</Text>
              <Text style={[styles.compSub, { color: colors.textSecondary }]}>
                {stats.breached} of {stats.total} past due and still open · {stats.confidential} confidential / anonymous
              </Text>
              <View style={[styles.track, { backgroundColor: colors.surfaceElevated }]}>
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${stats.compliance}%`,
                      backgroundColor: stats.compliance >= 90 ? colors.success : stats.compliance >= 70 ? colors.warning : colors.error,
                    },
                  ]}
                />
              </View>
            </View>
            <Text style={[styles.compPct, { color: colors.textPrimary }]}>{stats.compliance}%</Text>
          </View>

          {stats.total === 0 ? (
            <EmptyState icon="bar-chart-outline" title="No tickets in this period" message="Analytics fill in as tickets are raised." compact />
          ) : (
            <>
              <AnalyticsBars title="By type" icon="layers-outline" rows={stats.types} total={stats.total} />
              <AnalyticsBars title="By status" icon="flag-outline" rows={stats.statuses} total={stats.total} />
              <AnalyticsBars title="Top categories" icon="pricetags-outline" rows={stats.categories} total={stats.total} />
              <AnalyticsBars title="By location" icon="location-outline" rows={stats.locations} total={stats.total} />
            </>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, flex: 1, marginLeft: 4 },
  body: { padding: 16, paddingBottom: 40, gap: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18, borderWidth: 1 },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpi: { width: '31.5%', borderWidth: 1, borderRadius: 12, padding: 10, gap: 2 },
  kpiValue: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  kpiLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  compliance: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 14 },
  compTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  compSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2, marginBottom: 8 },
  compPct: { fontFamily: 'Poppins-SemiBold', fontSize: 26 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
});
