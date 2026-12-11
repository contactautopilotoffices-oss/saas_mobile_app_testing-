/**
 * App Usage report (web: Org Super Admin → Reports → App usage, AppUsageReport.tsx).
 * Org super admins / master admins only; the server enforces the same rule.
 * Every module is scored against its own rhythm, so adoption % compares fairly.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity } from 'react-native';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, UserCheck, AlertTriangle, Check } from 'lucide-react-native';
import { useTheme } from '@/context';
import { BarChart, KPICard } from '@/components/shared/ReportCharts';
import { ActionButton, Chip, ChipRow, R, ReportDateField, useReportColors } from '@/components/reports/ReportUi';
import DropdownPicker from '@/components/ui/DropdownPicker';
import {
  AppUsageReportData, Cadence, UsageCell, assignAppUsageSpoc, getAppUsageReport, getReportCapabilities,
  reportErrorMessage, shareCsv, toCsv,
} from '@/services/reportsService';

type Preset = 'today' | '7' | '30' | 'mtd' | 'custom';
const PRESETS: { id: Preset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7', label: 'Last 7 days' },
  { id: '30', label: 'Last 30 days' },
  { id: 'mtd', label: 'This month' },
  { id: 'custom', label: 'Custom' },
];
const CADENCE_LABEL: Record<Cadence, string> = { scheduled: 'Scheduled', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
const CADENCE_RULE: Record<Cadence, string> = {
  scheduled: 'Completed ÷ scheduled × 100',
  daily: 'Days with at least one entry ÷ days in range × 100',
  weekly: 'Weeks with at least one entry ÷ weeks in range × 100',
  monthly: 'Months submitted ÷ months in range × 100',
};
const CADENCE_UNIT: Record<Cadence, string> = { scheduled: 'done', daily: 'days', weekly: 'wks', monthly: 'mo' };
const ON_TRACK_PCT = 50;
const ORG_WIDE = 'org';

function istToday(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
}
function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function rangeFor(preset: Preset, custom: { from: string; to: string }) {
  const to = istToday();
  if (preset === 'today') return { from: to, to };
  if (preset === '7') return { from: shiftDay(to, -6), to };
  if (preset === 'mtd') return { from: `${to.slice(0, 8)}01`, to };
  if (preset === 'custom') return custom;
  return { from: shiftDay(to, -29), to };
}
function fmtDay(day: string | null, withYear = false) {
  if (!day) return '-';
  return new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}
function fmtWhen(at: string | null | undefined) {
  if (!at) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return fmtDay(at);
  const t = new Date(at);
  if (isNaN(t.getTime())) return '-';
  return t.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}
function fmtRole(role: string | null) {
  if (!role) return '';
  return role.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
}
const n = (v: number) => v.toLocaleString('en-IN');
const isUsed = (c: UsageCell | undefined) => !!c && (c.actions > 0 || (c.pct ?? 0) > 0);
function fraction(c: UsageCell | undefined, cadence: Cadence) {
  if (!c || c.done === null || c.done === undefined || c.expected === null || c.expected === undefined) return '';
  return `${n(c.done)} / ${n(c.expected)} ${CADENCE_UNIT[cadence]}`;
}
/** Same six blue steps as web's shade(). */
function shade(pct: number): { bg: string; fg: string } {
  if (pct >= 90) return { bg: '#1D4ED8', fg: '#FFF' };
  if (pct >= 75) return { bg: '#3B82F6', fg: '#FFF' };
  if (pct >= 60) return { bg: '#93C5FD', fg: '#0F172A' };
  if (pct >= 40) return { bg: '#BFDBFE', fg: '#0F172A' };
  if (pct >= 20) return { bg: '#DBEAFE', fg: '#0F172A' };
  return { bg: '#EFF6FF', fg: '#0F172A' };
}

export default function AppUsageScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const c = useReportColors(isDark);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const caps = useQuery({
    queryKey: ['reports-capabilities', propertyId],
    queryFn: () => getReportCapabilities(propertyId),
    enabled: !!propertyId,
    staleTime: 1000 * 60 * 10,
  });
  const orgId = caps.data?.organizationId || '';

  const [preset, setPreset] = useState<Preset>('30');
  const [custom, setCustom] = useState(() => ({ from: shiftDay(istToday(), -29), to: istToday() }));
  const range = rangeFor(preset, custom);
  const reportKey = ['reports-app-usage', orgId, range.from, range.to];

  const report = useQuery({
    queryKey: reportKey,
    queryFn: () => getAppUsageReport(orgId, range.from, range.to),
    enabled: !!orgId && !!caps.data?.canViewAppUsage && !!range.from && !!range.to && range.from <= range.to,
    staleTime: 1000 * 60 * 5,
    placeholderData: (prev: AppUsageReportData | undefined) => prev,
  });
  const data = report.data as AppUsageReportData | undefined;

  const refreshAll = useCallback(() => Promise.all([caps.refetch(), report.refetch()]), [caps.refetch, report.refetch]);
  const { refreshing, onRefresh } = usePullToRefresh(refreshAll);
  const [view, setView] = useState<'pct' | 'count'>('pct');
  const [focusProp, setFocusProp] = useState('');
  const [userProp, setUserProp] = useState('all');
  const [userModule, setUserModule] = useState('all');
  const [spocEdit, setSpocEdit] = useState<{ pid: string; mod: string } | null>(null);
  const [spocChoice, setSpocChoice] = useState('');
  const [spocSaving, setSpocSaving] = useState(false);
  const spocSavingRef = useRef(false);
  const [exporting, setExporting] = useState(false);

  const focus = data && data.properties.some(p => p.id === focusProp) ? focusProp : data?.properties[0]?.id || '';

  const derived = useMemo(() => {
    if (!data) return null;
    const usedPcts: number[] = [];
    let notUsed = 0;
    let actions = 0;
    const readable = data.modules.filter(m => !data.unavailable.includes(m.key));
    data.properties.forEach(p => readable.forEach(m => {
      const cell = data.cells[p.id]?.[m.key];
      actions += cell?.actions || 0;
      if (isUsed(cell) && cell?.pct !== null && cell?.pct !== undefined) usedPcts.push(cell.pct);
      else if (!isUsed(cell)) notUsed++;
    }));
    data.orgWide.forEach(o => { actions += o.actions; });
    const avgAdoption = usedPcts.length ? Math.round(usedPcts.reduce((a, b) => a + b, 0) / usedPcts.length) : 0;
    const moduleAvg = data.modules.map(m => {
      const vals = data.properties.map(p => data.cells[p.id]?.[m.key]).filter(x => isUsed(x) && x?.pct !== null).map(x => x!.pct as number);
      return { m, avg: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null, props: vals.length };
    }).filter(x => x.avg !== null).sort((a, b) => (a.avg as number) - (b.avg as number));
    const activeUsers = new Set(data.users.filter(u => u.activeDays > 0).map(u => u.userId)).size;
    const colMax: Record<string, number> = {};
    data.modules.forEach(m => { colMax[m.key] = Math.max(1, ...data.properties.map(p => data.cells[p.id]?.[m.key]?.actions || 0)); });

    const alerts: { level: 'crit' | 'warn'; label: string; text: string; spoc: string | null; pct: number }[] = [];
    data.properties.forEach(p => data.modules.forEach(m => {
      const cell = data.cells[p.id]?.[m.key];
      if (isUsed(cell) && cell?.pct !== null && (cell?.pct as number) < 50) {
        alerts.push({
          level: (cell?.pct as number) < 35 ? 'crit' : 'warn',
          label: `${p.name} · ${m.label}`,
          text: `${cell?.pct}%. ${cell?.detail}.${cell?.lastEntry ? ` Last entry ${fmtWhen(cell.lastEntry.at)}.` : ''}`,
          spoc: cell?.spoc?.name || null,
          pct: cell?.pct as number,
        });
      }
    }));
    alerts.sort((a, b) => a.pct - b.pct);

    const lastActiveOf = (uid: string) => data.users.filter(u => u.userId === uid && u.lastActive).map(u => u.lastActive as string).sort().pop() || null;
    const bySpoc = new Map<string, { userId: string; name: string; boxes: { pct: number | null; used: boolean; active: boolean }[] }>();
    let unassigned = 0;
    data.properties.forEach(p => data.modules.forEach(m => {
      if (data.unavailable.includes(m.key)) return;
      const cell = data.cells[p.id]?.[m.key];
      if (!cell?.spoc) { unassigned++; return; }
      if (!bySpoc.has(cell.spoc.userId)) bySpoc.set(cell.spoc.userId, { userId: cell.spoc.userId, name: cell.spoc.name, boxes: [] });
      bySpoc.get(cell.spoc.userId)!.boxes.push({ pct: cell.pct, used: isUsed(cell), active: cell.spoc.active });
    }));
    const scorecard = Array.from(bySpoc.values()).map(r => {
      const onTrack = r.boxes.filter(b => b.used && b.pct !== null && b.pct >= ON_TRACK_PCT).length;
      const behind = r.boxes.filter(b => b.used && b.pct !== null && b.pct < ON_TRACK_PCT).length;
      const idle = r.boxes.filter(b => !b.used).length;
      return { ...r, onTrack, behind, notUsed: idle, lastActive: lastActiveOf(r.userId), leftTeam: r.boxes.some(b => !b.active) };
    }).sort((a, b) => (b.behind + b.notUsed) - (a.behind + a.notUsed) || a.name.localeCompare(b.name));
    const totalBoxes = data.properties.length * data.modules.filter(m => !data.unavailable.includes(m.key)).length;
    return { avgAdoption, notUsed, actions, weakest: moduleAvg[0] || null, activeUsers, colMax, alerts, scorecard, unassigned, totalBoxes };
  }, [data]);

  const propName = (id: string | null) => (!id ? 'Org-wide' : data?.properties.find(p => p.id === id)?.name || 'Property');
  const moduleLabel = (key: string) => data?.modules.find(m => m.key === key)?.label || data?.orgWide.find(o => o.key === key)?.label || key;
  const topUsers = (pid: string, mod: string, count: number) => (data?.users || [])
    .filter(u => u.propertyId === pid && (u.byModule[mod] || 0) > 0)
    .sort((a, b) => b.byModule[mod] - a.byModule[mod])
    .slice(0, count);

  const openSpoc = (pid: string, mod: string) => {
    setSpocChoice(data?.cells[pid]?.[mod]?.spoc?.userId || '');
    setSpocEdit({ pid, mod });
  };
  const saveSpoc = async () => {
    if (!spocEdit || !orgId || spocSavingRef.current) return;
    spocSavingRef.current = true;
    setSpocSaving(true);
    try {
      const res = await assignAppUsageSpoc(orgId, spocEdit.pid, spocEdit.mod, spocChoice || null);
      const { pid, mod } = spocEdit;
      // Keep every cached date range in step, not just the one on screen (web does the same)
      queryClient.setQueriesData({ queryKey: ['reports-app-usage', orgId] }, (prev: AppUsageReportData | undefined) => (prev && prev.cells[pid]?.[mod]
        ? { ...prev, cells: { ...prev.cells, [pid]: { ...prev.cells[pid], [mod]: { ...prev.cells[pid][mod], spoc: res.spoc } } } }
        : prev));
      setSpocEdit(null);
      toast.success('SPOC saved');
    } catch (e) {
      toast.fromError(e, "Couldn't save the SPOC.");
    } finally {
      spocSavingRef.current = false;
      setSpocSaving(false);
    }
  };

  // Web exports a multi-sheet Excel file; mobile exports the main grid as one CSV
  const exportCsv = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const rows = data.properties.flatMap(p => data.modules.map(m => {
        const cell = data.cells[p.id]?.[m.key];
        return [
          p.name, m.label, CADENCE_LABEL[m.cadence],
          isUsed(cell) && cell?.pct !== null && cell?.pct !== undefined ? cell.pct : 'Not used',
          isUsed(cell) && cell?.pct !== null ? `${cell?.pct}% = ${fraction(cell, m.cadence)}` : cell?.detail || '',
          cell?.actions || 0, cell?.spoc?.name || 'Not assigned', cell?.lastEntry?.name || '', cell?.lastEntry ? fmtWhen(cell.lastEntry.at) : '',
        ];
      }));
      data.orgWide.forEach(o => rows.push(['Org-wide', o.label, 'Count', '', o.available ? '' : 'Data not available', o.actions, '', '', '']));
      await shareCsv(
        `App_Usage_${data.range.from}_to_${data.range.to}.csv`,
        toCsv(['Property', 'Module', 'Cadence', 'Adoption %', 'Working', 'Actions', 'SPOC', 'Last entry by', 'Last entry at'], rows),
      );
    } catch (e) {
      toast.fromError(e, "Couldn't create the CSV.");
    } finally {
      setExporting(false);
    }
  };

  const header = (
    <>
      <View style={styles.headerRow}>
        <IconButton accessibilityLabel="Back" onPress={() => router.back()} style={{ marginLeft: -12 }}>
          <ArrowLeft size={20} color={c.text} strokeWidth={2} />
        </IconButton>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: c.text }]}>App usage</Text>
          <Text style={[styles.subtitle, { color: c.sub }]}>
            How each property uses each module, and who does the work
            {data ? ` · ${fmtDay(data.range.from, true)} to ${fmtDay(data.range.to, true)} (${data.range.days} days)` : ''}
          </Text>
        </View>
      </View>
      <ChipRow>
        {PRESETS.map(p => <Chip key={p.id} label={p.label} active={preset === p.id} onPress={() => setPreset(p.id)} isDark={isDark} />)}
      </ChipRow>
      {preset === 'custom' && (
        <View style={styles.rangeRow}>
          <ReportDateField value={custom.from} maxDate={custom.to} onChange={v => setCustom(x => ({ ...x, from: v }))} isDark={isDark} />
          <Text style={{ color: c.muted }}>to</Text>
          <ReportDateField value={custom.to} minDate={custom.from} maxDate={istToday()} onChange={v => setCustom(x => ({ ...x, to: v }))} isDark={isDark} />
        </View>
      )}
      <View style={styles.actions}>
        <ActionButton label="Export CSV" icon={<Download size={14} color="#FFF" />} onPress={exportCsv} busy={exporting} disabled={!data} />
      </View>
    </>
  );

  const body = () => {
    if (caps.isLoading && !caps.data) return <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />;
    if (caps.error && !caps.data) {
      return <ErrorState error={caps.error} fallback="We couldn't check your access. Please try again." onRetry={() => caps.refetch()} retrying={caps.isFetching} />;
    }
    if (!caps.data?.canViewAppUsage) {
      return <EmptyState icon="lock-closed-outline" title="Org super admins only" message="The App Usage Report is for org super admins." />;
    }
    if (report.isLoading && !data) return <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />;
    if (report.error && !data) {
      return <ErrorState error={report.error} fallback="We couldn't load the report. Please try again." onRetry={() => report.refetch()} retrying={report.isFetching} />;
    }
    if (!data || !derived) return null;

    const focusRows = data.modules
      .map(m => ({ m, cell: data.cells[focus]?.[m.key] }))
      .sort((a, b) => (isUsed(b.cell) ? (b.cell?.pct ?? -1) : -2) - (isUsed(a.cell) ? (a.cell?.pct ?? -1) : -2));
    const userList = data.users
      .filter(u => userProp === 'all' || (userProp === ORG_WIDE ? u.propertyId === null : u.propertyId === userProp))
      .map(u => ({ u, score: userModule === 'all' ? u.total : (u.byModule[userModule] || 0) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 15);
    const userMax = userList[0]?.score || 1;
    const chipModules = [...data.modules, ...data.orgWide.filter(o => o.available && o.users !== null)];
    const dailyTail = data.daily.slice(-31);

    return (
      <View style={{ opacity: report.isFetching ? 0.6 : 1 }}>
        {report.error && <Text style={styles.errorText}>{reportErrorMessage(report.error)}</Text>}
        {(data.capexHidden?.length || 0) > 0 && (
          <Text style={[styles.note, { color: c.muted }]}>
            {data.capexHidden!.length} CAPEX-only {data.capexHidden!.length === 1 ? 'property is' : 'properties are'} not shown.
          </Text>
        )}
        {(data.unavailable.length > 0 || data.truncated.length > 0) && (
          <Text style={[styles.note, { color: '#B45309' }]}>
            {data.unavailable.length > 0 ? `No data for: ${data.unavailable.map(moduleLabel).join(', ')}. ` : ''}
            {data.truncated.length > 0 ? `Very large ranges were cut short for: ${data.truncated.map(moduleLabel).join(', ')}.` : ''}
          </Text>
        )}

        <View style={styles.kpiGrid}>
          <KPICard label="Average adoption" value={`${derived.avgAdoption}%`} sub={`${n(derived.notUsed)} pairs not used`} color="#1D4ED8" />
          <KPICard label="Active users" value={n(derived.activeUsers)} sub={`In ${data.range.days} days`} color="#1A2332" />
        </View>
        <View style={styles.kpiGrid}>
          <KPICard label="Actions logged" value={n(derived.actions)} sub={`${data.properties.length} properties · ${data.modules.length + data.orgWide.length} modules`} color="#1A2332" />
          <KPICard label="Weakest module" value={derived.weakest?.m.label || '-'} sub={derived.weakest ? `${derived.weakest.avg}% avg · ${derived.weakest.props} properties` : 'Not enough data'} color="#F97316" />
        </View>

        {/* Inside one property (mobile stand-in for web's property x module grid) */}
        <View style={[styles.card, { backgroundColor: c.card }]}>
          <View style={styles.cardHead}>
            <Text style={[styles.cardTitle, { color: c.text }]}>Module adoption by property</Text>
          </View>
          <Text style={[styles.hint, { color: c.muted }]}>
            {view === 'pct'
              ? 'Each module is scored against its own rhythm, so every value is on the same 0 to 100% scale.'
              : 'Raw action counts. Daily modules always show bigger numbers than monthly ones.'}
          </Text>
          <ChipRow>
            <Chip label="Adoption %" active={view === 'pct'} onPress={() => setView('pct')} isDark={isDark} />
            <Chip label="Action count" active={view === 'count'} onPress={() => setView('count')} isDark={isDark} />
          </ChipRow>
          <DropdownPicker
            label="Selected Property"
            value={focus}
            options={data.properties.map((p) => ({ id: p.id, name: p.name, icon: 'business-outline' as const }))}
            onSelect={setFocusProp}
            placeholder="Choose Property..."
            modalTitle="Select Property for Module Adoption"
            compact
            accentColor={R.blue}
            containerStyle={{ marginVertical: 8 }}
          />
          {focusRows.map(({ m, cell }) => {
            const unavailable = data.unavailable.includes(m.key);
            const used = isUsed(cell) && !unavailable;
            const scale = view === 'pct' ? (cell?.pct ?? 0) : ((cell?.actions || 0) / derived.colMax[m.key]) * 100;
            const sh = shade(scale);
            const emptyLabel = unavailable ? 'No data' : cell?.pct === null && m.cadence === 'scheduled' ? 'None due' : 'Not used';
            const tops = topUsers(focus, m.key, 3);
            return (
              <View key={m.key} style={[styles.modRow, { borderBottomColor: c.border }]}>
                <View style={styles.modTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.modLabel, { color: c.text }]}>{m.label}</Text>
                    <Text style={[styles.modCadence, { color: c.muted }]}>{CADENCE_LABEL[m.cadence]} · {CADENCE_RULE[m.cadence]}</Text>
                  </View>
                  <View style={[styles.pctBox, { backgroundColor: used ? sh.bg : c.chipBg }]}>
                    <Text style={[styles.pctText, { color: used ? sh.fg : c.muted }]}>
                      {used ? (view === 'pct' ? (cell?.pct !== null && cell?.pct !== undefined ? `${cell.pct}%` : n(cell?.actions || 0)) : n(cell?.actions || 0)) : emptyLabel}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.modDetail, { color: c.muted }]}>
                  {unavailable ? 'Data not available' : `${cell?.detail || ''}${fraction(cell, m.cadence) ? ` · ${fraction(cell, m.cadence)}` : ''} · ${n(cell?.actions || 0)} actions`}
                </Text>
                {cell?.lastEntry && (
                  <Text style={[styles.modDetail, { color: c.muted }]}>Last entry {fmtWhen(cell.lastEntry.at)}{cell.lastEntry.name ? ` by ${cell.lastEntry.name}` : ''}</Text>
                )}
                {tops.length > 0 && (
                  <Text style={[styles.modDetail, { color: c.muted }]}>Top: {tops.map(u => `${u.name} (${u.byModule[m.key]})`).join(', ')}</Text>
                )}
                {data.spocsAvailable !== false && !unavailable && (
                  <View style={styles.spocRow}>
                    <Text style={[styles.modDetail, { color: c.text, flex: 1 }]}>
                      <Text style={{ color: c.muted }}>SPOC: </Text>
                      {cell?.spoc ? `${cell.spoc.name}${cell.spoc.active ? '' : ' (left the team)'}` : 'Not assigned'}
                    </Text>
                    {caps.data?.canAssignSpoc && (
                      <TouchableOpacity onPress={() => openSpoc(focus, m.key)} style={styles.spocBtn}>
                        <UserCheck size={13} color={R.blue} />
                        <Text style={styles.spocBtnText}>{cell?.spoc ? 'Change' : 'Assign SPOC'}</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </View>

        {/* Daily active users */}
        {dailyTail.length > 0 && (
          <View style={[styles.card, { backgroundColor: c.card }]}>
            <Text style={[styles.cardTitle, { color: c.text }]}>Daily active users</Text>
            {data.daily.length > dailyTail.length && <Text style={[styles.hint, { color: c.muted }]}>Last {dailyTail.length} days of the range</Text>}
            <BarChart data={{
              labels: dailyTail.map((d, i) => (i % Math.max(1, Math.ceil(dailyTail.length / 6)) === 0 ? fmtDay(d.date) : '')),
              series: [{ label: 'Active users', data: dailyTail.map(d => d.activeUsers), color: R.blue }],
            }} />
          </View>
        )}

        {/* Needs attention */}
        <View style={[styles.card, { backgroundColor: c.card }]}>
          <Text style={[styles.cardTitle, { color: c.text }]}>Needs attention</Text>
          <Text style={[styles.hint, { color: c.muted }]}>In use, but below 50%</Text>
          {derived.alerts.length === 0 ? (
            <Text style={[styles.hint, { color: c.muted }]}>Nothing below 50%.</Text>
          ) : derived.alerts.slice(0, 12).map(a => (
            <View key={a.label} style={styles.alertRow}>
              <AlertTriangle size={14} color={a.level === 'crit' ? '#DC2626' : '#D97706'} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.alertLabel, { color: c.text }]}>{a.label}</Text>
                <Text style={[styles.modDetail, { color: c.muted }]}>{a.text} {a.spoc ? `SPOC: ${a.spoc}` : 'No SPOC'}</Text>
              </View>
            </View>
          ))}
        </View>

        {/* SPOC scorecard */}
        <View style={[styles.card, { backgroundColor: c.card }]}>
          <Text style={[styles.cardTitle, { color: c.text }]}>SPOC scorecard</Text>
          <Text style={[styles.hint, { color: c.muted }]}>
            On track means {ON_TRACK_PCT}% adoption or more. {derived.unassigned ? `${derived.unassigned} of ${derived.totalBoxes} boxes have no SPOC` : 'Every box has a SPOC'}
          </Text>
          {data.spocsAvailable === false ? (
            <Text style={[styles.hint, { color: c.muted }]}>SPOCs need a one-time database update (migration 20261016000002_module_spocs.sql) before they can be assigned.</Text>
          ) : derived.scorecard.length === 0 ? (
            <Text style={[styles.hint, { color: c.muted }]}>No SPOCs yet. Assign one from the module list above.</Text>
          ) : derived.scorecard.map(s => (
            <View key={s.userId} style={[styles.scoreRow, { borderBottomColor: c.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.alertLabel, { color: c.text }]}>{s.name}{s.leftTeam ? ' (left a team)' : ''}</Text>
                <Text style={[styles.modDetail, { color: c.muted }]}>Last active {fmtDay(s.lastActive)}</Text>
              </View>
              <Text style={[styles.scoreNum, { color: c.text }]}>{s.boxes.length}</Text>
              <Text style={[styles.scoreNum, { color: '#16A34A' }]}>{s.onTrack}</Text>
              <Text style={[styles.scoreNum, { color: '#D97706' }]}>{s.behind}</Text>
              <Text style={[styles.scoreNum, { color: c.muted }]}>{s.notUsed}</Text>
            </View>
          ))}
          {derived.scorecard.length > 0 && (
            <Text style={[styles.hint, { color: c.muted, marginTop: 6 }]}>Columns: boxes · on track · behind · not used</Text>
          )}
        </View>

        {/* Most active users */}
        <View style={[styles.card, { backgroundColor: c.card }]}>
          <Text style={[styles.cardTitle, { color: c.text }]}>Most active users</Text>
          <DropdownPicker
            label="Filter by Property"
            value={userProp}
            options={[
              ...data.properties.map((p) => ({ id: p.id, name: p.name, icon: 'business-outline' as const })),
              { id: ORG_WIDE, name: 'Org-wide', icon: 'globe-outline' as const },
            ]}
            onSelect={setUserProp}
            allOptionLabel="All Properties"
            allOptionValue="all"
            placeholder="Select Property..."
            modalTitle="Filter Users by Property"
            compact
            accentColor={R.blue}
            containerStyle={{ marginVertical: 8 }}
          />
          <ChipRow>
            <Chip label="All modules" active={userModule === 'all'} onPress={() => setUserModule('all')} color={R.blue} isDark={isDark} />
            {chipModules.map(m => <Chip key={m.key} label={m.label} active={userModule === m.key} onPress={() => setUserModule(m.key)} color={R.blue} isDark={isDark} />)}
          </ChipRow>
          {userList.length === 0 ? (
            <Text style={[styles.hint, { color: c.muted, marginTop: 8 }]}>No activity for this selection.</Text>
          ) : userList.map(({ u, score }) => {
            const topMod = (Object.entries(u.byModule) as [string, number][]).sort((a, b) => b[1] - a[1])[0];
            return (
              <View key={`${u.userId}|${u.propertyId}`} style={styles.userRow}>
                <View style={styles.userTop}>
                  <Text style={[styles.alertLabel, { color: c.text, flex: 1 }]} numberOfLines={1}>{u.name}</Text>
                  <Text style={[styles.scoreNum, { color: c.text }]}>{n(score)}</Text>
                </View>
                <Text style={[styles.modDetail, { color: c.muted }]} numberOfLines={1}>
                  {[fmtRole(u.role), propName(u.propertyId), topMod ? `Top: ${moduleLabel(topMod[0])}` : '', `${u.activeDays} active days`, `last ${fmtDay(u.lastActive)}`].filter(Boolean).join(' · ')}
                </Text>
                <View style={[styles.track, { backgroundColor: c.chipBg }]}>
                  <View style={[styles.fill, { width: `${(score / userMax) * 100}%` }]} />
                </View>
              </View>
            );
          })}
        </View>

        {/* Org-wide modules */}
        <View style={[styles.card, { backgroundColor: c.card }]}>
          <Text style={[styles.cardTitle, { color: c.text }]}>Org-wide modules</Text>
          <Text style={[styles.hint, { color: c.muted }]}>These modules are not tied to a property, so they show counts instead of adoption.</Text>
          {data.orgWide.map(o => (
            <View key={o.key} style={[styles.scoreRow, { borderBottomColor: c.border }]}>
              <Text style={[styles.alertLabel, { color: c.text, flex: 1 }]}>{o.label}</Text>
              <Text style={[styles.modDetail, { color: c.muted }]}>
                {o.available ? `${n(o.actions)} actions${o.users !== null ? ` · ${n(o.users)} users` : ''}` : 'Data not available'}
              </Text>
            </View>
          ))}
        </View>
        <Text style={[styles.note, { color: c.muted, textAlign: 'center' }]}>Generated {fmtWhen(data.generatedAt)}</Text>
      </View>
    );
  };

  const spocMembers = spocEdit ? data?.members?.[spocEdit.pid] || [] : [];

  return (
    <View style={[styles.container, { backgroundColor: c.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={R.brand} />}
      >
        {header}
        {body()}
      </ScrollView>

      <AppSheet
        visible={!!spocEdit}
        onClose={() => setSpocEdit(null)}
        title={`SPOC · ${spocEdit ? `${propName(spocEdit.pid)} · ${moduleLabel(spocEdit.mod)}` : ''}`}
        subtitle="Pick someone on this property's team."
        dismissible={!spocSaving}
        maxHeight="80%"
        footer={
          <View style={styles.actions}>
            <ActionButton label="Cancel" onPress={() => setSpocEdit(null)} variant="outline" color={R.brand} disabled={spocSaving} />
            <ActionButton label="Save SPOC" onPress={saveSpoc} busy={spocSaving} disabled={spocSaving} color={R.blue} />
          </View>
        }
      >
        {[{ userId: '', name: 'No SPOC', role: '' }, ...spocMembers].map(m => (
          <TouchableOpacity key={m.userId || 'none'} style={[styles.memberRow, { borderBottomColor: c.border }]} onPress={() => setSpocChoice(m.userId)}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.alertLabel, { color: c.text }]}>{m.name}</Text>
              {m.role ? <Text style={[styles.modDetail, { color: c.muted }]}>{fmtRole(m.role)}</Text> : null}
            </View>
            {spocChoice === m.userId && <Check size={16} color={R.blue} />}
          </TouchableOpacity>
        ))}
        {spocMembers.length === 0 && <Text style={[styles.hint, { color: c.muted }]}>No team members found for this property.</Text>}
      </AppSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, paddingBottom: 100 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 14 },
  title: { fontSize: 22, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 12, fontFamily: 'Urbanist-Regular' },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  actions: { flexDirection: 'row', gap: 8, marginVertical: 12 },
  errorText: { color: '#EF4444', fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 16 },
  note: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 8 },
  kpiGrid: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  card: { borderRadius: 14, padding: 16, marginBottom: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 14, marginBottom: 6 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 8 },
  modRow: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  modTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  modLabel: { fontFamily: 'Poppins-Medium', fontSize: 13 },
  modCadence: { fontFamily: 'Urbanist-Regular', fontSize: 10 },
  modDetail: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 },
  pctBox: { minWidth: 64, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, alignItems: 'center' },
  pctText: { fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  spocRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  spocBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: '#DBEAFE' },
  spocBtnText: { color: R.blue, fontFamily: 'Poppins-Medium', fontSize: 11 },
  alertRow: { flexDirection: 'row', gap: 8, paddingVertical: 6 },
  alertLabel: { fontFamily: 'Poppins-Medium', fontSize: 12 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  scoreNum: { fontFamily: 'Poppins-SemiBold', fontSize: 12, minWidth: 22, textAlign: 'right' },
  userRow: { paddingVertical: 8 },
  userTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', marginTop: 4 },
  fill: { height: '100%', borderRadius: 3, backgroundColor: R.blue },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 20, paddingBottom: 32 },
  memberRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
