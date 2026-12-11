/**
 * Electricity — Figma "05 Electricity" (owner file, design-workspace/figma/05 Electricity), for every role:
 *   05-01 Electricity Today   → this screen (used-today odometer, vs 7-day avg, projected bill, last 14 days,
 *                               "not logged today" banner, meters "n of m logged")
 *   05-02 / 05-03 / 05-04     → components/electricity/MeterLogFlow.tsx (camera → review → save / "Fix reading")
 *   05-05 Meter history       → components/electricity/MeterHistoryModal.tsx
 *
 * Web rules (saas_one frontend/components/electricity/ElectricityStaffDashboard.tsx, ElectricityLoggerCard.tsx,
 * ElectricityReadingHistory.tsx; server /api/electricity/*):
 *   - units = final_units ?? computed_units; cost = computed_cost, tariff fallback when 0 (as before)
 *   - alert_status 'warning' when units > 1.25 × the meter's 30-day average (computeAlertStatus)
 *   - staff retake tasks = readings an admin set to ocr_status 'retake' (one per meter, date + opening locked)
 *   - facility sheets (spreadsheet layout) filter the meter list; import / batch log / export / bills / tariffs kept
 * Owner swaps (mobile-studio/engineering/figma-services-flow-check-2026-11-20.md): closing < opening shows "Fix reading",
 * not "Retake required". "Projected bill" = this month's cost so far run-rated to month end; "last" = last month's cost.
 *
 * Who can do what (unchanged from the old screen): any member who opens the screen can log a reading, take the photo,
 * change the multiplier settings and export; manage roles (property_admin, staff, mst, org_super_admin, org_admin,
 * master_admin, owner) also add / edit / delete meters, set tariffs, edit / delete readings; admin roles see analytics;
 * bills follow canSeeElectricityBills. The server re-checks every write.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useModuleBack } from '@/lib/useModuleBack';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, Alert, StatusBar } from 'react-native';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  LineChart,
  CalendarDays,
  MoreHorizontal,
  Zap,
  Camera,
  Keyboard,
  History,
  SlidersHorizontal,
  Pencil,
  Trash2,
  ListChecks,
  Grid3x3,
  Receipt,
  UploadCloud,
  Download,
  IndianRupee,
  Plus,
} from 'lucide-react-native';
import { useAuth } from '@/context';
import { LightThemeScope } from '@/context/ThemeContext';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import {
  electricityService,
  istToday,
  addDaysYmd,
  monthStartYmd,
  monthEndYmd,
  computeAlertStatus,
  type ElectricityMeter,
  type ElectricityReading,
  type MeterMultiplier,
} from '@/services/electricityService';
import { OC, OF, shadowCard, formatINR } from '@/components/ops/theme';
import { OpsSkeleton } from '@/components/ops/States';
import { FilterChip, EmptyState } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import { Appear } from '@/components/ops/Filters';
import { RoundBtn, PageHead, Eyebrow, NavyBanner, NavyToast, SheetAction, fmtNum, fmtFlex, fmtDay, fmtTime, shortName, LK } from '@/components/utilityLog/LogKit';
import MeterLogFlow, { type MeterLogPayload } from '@/components/electricity/MeterLogFlow';
import MeterHistoryModal from '@/components/electricity/MeterHistoryModal';
import MultiplierSheet from '@/components/electricity/MultiplierSheet';
import { MeterEditModal } from '@/components/electricity/MeterEditModal';
import ElectricityImportModal from '@/components/electricity/ElectricityImportModal';
import ElectricityBatchLogModal from '@/components/electricity/ElectricityBatchLogModal';
import { TariffModal, MeterConfigModal } from '@/components/electricity/ElectricityConfigModals';
import { canSeeElectricityBills } from '@/components/electricity/billAccess';
import { downloadServerFile } from '@/components/water/serverFile';

const MANAGE_ROLES = ['property_admin', 'staff', 'mst', 'org_super_admin', 'org_admin', 'master_admin', 'owner'];
const ADMIN_ROLES = ['property_admin', 'org_super_admin', 'org_admin', 'master_admin', 'owner'];
const LIGHT = Colors.light;

type Reading = ElectricityReading & { user?: { full_name?: string | null } | null };
const unitsOf = (r: ElectricityReading) => Number(r.final_units ?? r.computed_units ?? 0) || 0;

interface ElectricityData {
  meters: ElectricityMeter[];
  readings: Reading[];
  activeTariff: { rate_per_unit: number } | null;
  multipliers: Record<string, MeterMultiplier[]>;
  spreadsheets: { id: string; name: string }[];
  meterIdsBySpreadsheet: Record<string, string[]>;
  meterLocations: Record<string, string>;
  meterSheets: Record<string, string>;
  averages: Record<string, number>;
}

const EMPTY: ElectricityData = {
  meters: [],
  readings: [],
  activeTariff: null,
  multipliers: {},
  spreadsheets: [],
  meterIdsBySpreadsheet: {},
  meterLocations: {},
  meterSheets: {},
  averages: {},
};

export default function ElectricityRoute() {
  useModuleBack(); // Android back from the module's main screen (owner 2026-11-20)
  return (
    <LightThemeScope>
      <ElectricityScreen />
    </LightThemeScope>
  );
}

function ElectricityScreen() {
  const { propertyId, mode } = useGlobalSearchParams<{ propertyId: string; mode?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { membership } = useAuth();
  const property = membership?.properties?.find((p: any) => p.id === propertyId);
  const role = String(property?.role || membership?.org_role || 'view_only');
  const canManage = MANAGE_ROLES.includes(role);
  const canViewAnalytics = ADMIN_ROLES.includes(role);
  const canBills = canSeeElectricityBills(membership);
  const today = istToday();

  const [sheetId, setSheetId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [logFor, setLogFor] = useState<{ meter: ElectricityMeter; startWith: 'camera' | 'type' } | null>(null);
  const [historyFor, setHistoryFor] = useState<{ meterId: string | null } | null>(null);
  const [meterMenu, setMeterMenu] = useState<ElectricityMeter | null>(null);
  const [multFor, setMultFor] = useState<ElectricityMeter | null>(null);
  const [editMeter, setEditMeter] = useState<ElectricityMeter | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showTariff, setShowTariff] = useState(false);
  const [showAddMeter, setShowAddMeter] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const [exporting, setExporting] = useState(false);

  // ── Data (same sources as the old screen) ──────────────────────────────────
  const fetchData = useCallback(async (): Promise<ElectricityData> => {
    if (!propertyId) return EMPTY;
    try {
      const [metersRes, readingsRes, tariffsRes, layoutRes, multipliersRes] = await Promise.all([
        electricityService.fetchMeters(propertyId),
        electricityService.fetchReadings(propertyId),
        electricityService.fetchTariffs(propertyId),
        electricityService.fetchFacilityLayout(propertyId),
        electricityService.fetchPropertyMultipliers(propertyId),
      ]);
      const meters = (metersRes.success ? metersRes.data : []) ?? [];
      const readings = ((readingsRes.success ? readingsRes.data : []) ?? []) as Reading[];
      const tariffs = (tariffsRes.success ? tariffsRes.data : []) ?? [];
      const sheets: any[] = layoutRes.data?.categories || [];
      const groups: any[] = layoutRes.data?.groups || [];
      const sheetMeters: any[] = layoutRes.data?.meters || [];

      const meterIdsBySpreadsheet: Record<string, string[]> = {};
      sheets.forEach((sheet) => {
        const groupIds = groups.filter((g) => g.category_id === sheet.id).map((g) => g.id);
        meterIdsBySpreadsheet[sheet.id] = sheetMeters.filter((m) => groupIds.includes(m.group_id)).map((m) => m.id);
      });
      const meterLocations: Record<string, string> = {};
      const meterSheets: Record<string, string> = {};
      sheetMeters.forEach((m) => {
        const group = groups.find((g) => g.id === m.group_id);
        if (!group) return;
        const eId = m.meter_id || m.id;
        meterLocations[eId] = group.name;
        const sheet = sheets.find((x) => x.id === group.category_id);
        if (sheet) meterSheets[eId] = sheet.name;
      });

      const allMultipliers: MeterMultiplier[] = multipliersRes.success ? multipliersRes.data : [];
      const multipliers: Record<string, MeterMultiplier[]> = {};
      meters.forEach((m) => {
        multipliers[m.id] = allMultipliers.filter((x) => x.meter_id === m.id);
      });

      // 30-day average units per meter (web ElectricityStaffDashboard) for alert_status
      const t = istToday();
      const monthAgo = addDaysYmd(t, -30);
      const byMeter: Record<string, number[]> = {};
      readings.forEach((r) => {
        if ((r.reading_date || '') < monthAgo) return;
        const u = r.final_units ?? r.computed_units;
        if (u) (byMeter[r.meter_id] = byMeter[r.meter_id] || []).push(Number(u));
      });
      const averages: Record<string, number> = {};
      Object.entries(byMeter).forEach(([id, vals]) => {
        if (vals.length) averages[id] = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
      });

      const activeTariff =
        (tariffs as any[]).find((x) => x.effective_from <= t && (!x.effective_to || x.effective_to >= t)) || (tariffs as any[])[0] || null;

      return { meters, readings, activeTariff, multipliers, spreadsheets: sheets, meterIdsBySpreadsheet, meterLocations, meterSheets, averages };
    } catch (e) {
      console.error('Electricity fetch error:', e);
      return EMPTY;
    }
  }, [propertyId]);

  const { data, isLoading, refetch } = useServerQuery(queryKeys.property.electricity(propertyId), fetchData, {
    staleTime: 1000 * 60 * 5,
    refetchOnMount: true,
  });
  const { refreshing, onRefresh } = usePullToRefresh(refetch);
  const d = data ?? EMPTY;

  useEffect(() => {
    if (mode === 'history') setHistoryFor({ meterId: null });
    if (mode === 'tariffs') setShowTariff(true);
  }, [mode]);

  const meters = useMemo(() => {
    if (!sheetId) return d.meters;
    const allowed = d.meterIdsBySpreadsheet[sheetId] || [];
    return d.meters.filter((m) => allowed.includes(m.id));
  }, [d.meters, d.meterIdsBySpreadsheet, sheetId]);
  const meterIds = useMemo(() => new Set(meters.map((m) => m.id)), [meters]);
  const shown = useMemo(() => d.readings.filter((r) => meterIds.has(r.meter_id)), [d.readings, meterIds]);

  // Retake tasks (web): readings flagged ocr_status 'retake', one per meter.
  const retakeTasks = useMemo(() => {
    const map: Record<string, Reading> = {};
    d.readings.forEach((r) => {
      if (r.ocr_status === 'retake' && !map[r.meter_id]) map[r.meter_id] = r;
    });
    return map;
  }, [d.readings]);

  // ── Numbers for 05-01 ──────────────────────────────────────────────────────
  const daily = useMemo(() => {
    const m: Record<string, number> = {};
    shown.forEach((r) => {
      const k = (r.reading_date || '').slice(0, 10);
      m[k] = (m[k] || 0) + unitsOf(r);
    });
    return m;
  }, [shown]);
  const usedToday = daily[today] || 0;
  const prev7 = Array.from({ length: 7 }, (_, i) => daily[addDaysYmd(today, -(i + 1))]).filter((v) => v != null) as number[];
  const avg7 = prev7.length ? prev7.reduce((a, b) => a + b, 0) / prev7.length : 0;
  const deltaPct = avg7 > 0 && usedToday > 0 ? Math.round(((usedToday - avg7) / avg7) * 100) : null;

  const rate = Number(d.activeTariff?.rate_per_unit) || 0;
  const costOf = (r: ElectricityReading) => {
    const c = Number(r.computed_cost) || 0;
    return c === 0 && rate > 0 ? unitsOf(r) * rate : c;
  };
  const mStart = monthStartYmd(today);
  const lastStart = monthStartYmd(today, -1);
  const lastEnd = monthEndYmd(today, -1);
  const monthCost = shown.filter((r) => r.reading_date >= mStart && r.reading_date <= today).reduce((s, r) => s + costOf(r), 0);
  const lastCost = shown.filter((r) => r.reading_date >= lastStart && r.reading_date <= lastEnd).reduce((s, r) => s + costOf(r), 0);
  const dayOfMonth = Number(today.slice(8, 10)) || 1;
  const daysInMonth = Number(monthEndYmd(today).slice(8, 10)) || 30;
  const projected = monthCost > 0 ? (monthCost / dayOfMonth) * daysInMonth : 0;

  const bars = Array.from({ length: 14 }, (_, i) => {
    const day = addDaysYmd(today, i - 13);
    return { day, v: daily[day] || 0 };
  });
  const barMax = Math.max(1, ...bars.map((b) => b.v));
  const daysWithData = bars.filter((b) => b.v > 0);
  const avg14 = daysWithData.length ? daysWithData.reduce((s, b) => s + b.v, 0) / daysWithData.length : 0;

  const latest = useMemo(() => {
    const m: Record<string, Reading> = {};
    d.readings.forEach((r) => {
      const cur = m[r.meter_id];
      if (!cur || (r.reading_date || '') > (cur.reading_date || '') || ((r.reading_date || '') === (cur.reading_date || '') && (r.created_at || '') > (cur.created_at || ''))) m[r.meter_id] = r;
    });
    return m;
  }, [d.readings]);
  const todayReading = (id: string) => d.readings.find((r) => r.meter_id === id && r.reading_date === today) ?? null;
  const activeMeters = meters.filter((m) => String(m.status || 'active').toLowerCase() !== 'inactive');
  const loggedCount = activeMeters.filter((m) => todayReading(m.id)).length;
  const due = activeMeters.filter((m) => !todayReading(m.id));
  const firstRetake = meters.map((m) => retakeTasks[m.id] && { m, r: retakeTasks[m.id] }).find(Boolean) as { m: ElectricityMeter; r: Reading } | undefined;

  // ── Actions ────────────────────────────────────────────────────────────────
  const saveReading = async (meter: ElectricityMeter, payload: MeterLogPayload, units: number) => {
    const res = await electricityService.submitReading(propertyId as string, { ...payload, alert_status: computeAlertStatus(units, d.averages[meter.id]) });
    if (!res.success) throw new Error(String((res.error as any)?.message || res.error || 'Failed to save reading'));
    await refetch();
  };

  const deleteMeter = (m: ElectricityMeter) => {
    Alert.alert('Delete meter', `Delete ${m.name}? This action cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await electricityService.deleteMeter(m.id);
          if (!res.success) toast.fromError(res.error, "Couldn't delete the meter.");
          else {
            await refetch();
            setToastMsg(`${m.name} deleted`);
          }
        },
      },
    ]);
  };

  // Web staff dashboard "Export": last 30 days.
  const exportRecent = async () => {
    if (!propertyId || exporting) return;
    setExporting(true);
    try {
      const start = addDaysYmd(today, -30);
      const p = new URLSearchParams({ propertyId: String(propertyId), startDate: start, endDate: today });
      await downloadServerFile(`/api/electricity/export?${p.toString()}`, `electricity_${start}_to_${today}.csv`, 'text/csv');
    } catch (e) {
      toast.fromError(e, "Couldn't export the data.");
    } finally {
      setExporting(false);
    }
  };

  const later = (fn: () => void) => setTimeout(fn, 260);
  const propName = String(property?.name || 'Property').replace(/[\s,]+$/, '');
  const digits = String(Math.round(usedToday)).padStart(6, '0');
  const lead = digits.length - String(Math.round(usedToday)).length;

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle="dark-content" />
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 14, paddingHorizontal: 20, paddingBottom: insets.bottom + 140, gap: 16 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={OC.primary} />}
      >
        <PageHead
          eyebrow={`${propName} · Today`}
          title="Electricity"
          right={
            <>
              {canViewAnalytics ? <RoundBtn icon={LineChart} label="Analytics" onPress={() => router.push(`/property/${propertyId}/electricity/analytics` as any)} /> : null}
              <RoundBtn icon={CalendarDays} label="Reading history" onPress={() => setHistoryFor({ meterId: null })} />
              <RoundBtn icon={MoreHorizontal} label="More tools" onPress={() => setToolsOpen(true)} />
            </>
          }
        />

        {isLoading && !data ? (
          <OpsSkeleton variant="cards" count={3} style={{ marginTop: 12 }} />
        ) : d.meters.length === 0 ? (
          <View style={s.card}>
            <EmptyState icon={Zap} title="No meters set up yet" sub={canManage ? 'Add the first meter to start logging readings.' : 'Ask your property admin to add a meter.'} />
            {canManage ? (
              <Pressable style={s.cta} onPress={() => setShowAddMeter(true)} accessibilityRole="button">
                <Plus size={18} color="#fff" />
                <Text style={s.ctaText}>Add meter</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <>
            {/* Used today · kWh */}
            <View style={s.dark}>
              <View style={s.darkTop}>
                <Text style={s.darkLabel}>Used today · kWh</Text>
                <Text style={s.darkDate}>{fmtDay(today, { day: 'numeric', month: 'short' })}</Text>
              </View>
              <View style={s.odo}>
                {digits.split('').map((ch, i) => (
                  <View key={i} style={s.odoCell}>
                    <Text style={[s.odoText, i < lead && { color: 'rgba(255,255,255,0.28)' }]}>{ch}</Text>
                  </View>
                ))}
              </View>
              <View style={s.darkLine} />
              <View style={{ flexDirection: 'row' }}>
                <View style={{ flex: 1 }}>
                  <Text style={s.darkSmall}>vs 7-day avg</Text>
                  <Text style={s.darkStat}>
                    {deltaPct != null ? `${deltaPct > 0 ? '+' : ''}${deltaPct}%` : '—'}
                    <Text style={s.darkStatSub}> {avg7 ? fmtNum(Math.round(avg7)) : ''}</Text>
                  </Text>
                </View>
                <View style={s.darkDivider} />
                <View style={{ flex: 1, paddingLeft: 22 }}>
                  <Text style={s.darkSmall}>Projected bill</Text>
                  <Text style={s.darkStat}>
                    {projected ? formatINR(projected) : '—'}
                    <Text style={s.darkStatSub}> {lastCost ? `last ${formatINR(lastCost)}` : ''}</Text>
                  </Text>
                </View>
              </View>
            </View>

            {/* Last 14 days */}
            <View style={s.card}>
              <View style={s.rowBetween}>
                <Text style={s.eyebrow}>Last 14 days</Text>
                <Text style={s.cardMeta}>{avg14 ? `avg ${fmtNum(Math.round(avg14))} kWh` : 'no readings yet'}</Text>
              </View>
              <View style={s.bars}>
                {bars.map((b, i) => (
                  <View key={b.day} style={{ flex: 1, justifyContent: 'flex-end', height: '100%' }}>
                    <View style={{ height: `${Math.max(4, (b.v / barMax) * 100)}%`, borderRadius: 7, backgroundColor: i === bars.length - 1 ? LK.navy : b.v ? LK.barIdle : '#E9EEF1' }} />
                  </View>
                ))}
              </View>
              <View style={[s.rowBetween, { marginTop: 10 }]}>
                <Text style={s.cardMeta}>{fmtDay(bars[0].day, { day: 'numeric', month: 'short' })}</Text>
                <Text style={s.cardMeta}>Today</Text>
              </View>
            </View>

            {firstRetake ? (
              <NavyBanner
                text={`Retake photo: ${firstRetake.m.name} (${fmtDay(firstRetake.r.reading_date, { day: 'numeric', month: 'short' })})`}
                action="Retake"
                onAction={() => setLogFor({ meter: firstRetake.m, startWith: 'camera' })}
              />
            ) : due.length ? (
              <NavyBanner
                text={due.length === 1 ? `${due[0].name} not logged today` : `${due[0].name} and ${due.length - 1} more not logged today`}
                action="Log now"
                onAction={() => setLogFor({ meter: due[0], startWith: 'camera' })}
              />
            ) : null}

            {d.spreadsheets.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
                <FilterChip label={`All meters · ${d.meters.length}`} active={!sheetId} onPress={() => setSheetId(null)} />
                {d.spreadsheets.map((sh) => (
                  <FilterChip key={sh.id} label={`${sh.name} · ${(d.meterIdsBySpreadsheet[sh.id] || []).length}`} active={sheetId === sh.id} onPress={() => setSheetId(sh.id)} />
                ))}
              </ScrollView>
            ) : null}

            <Eyebrow right="History" onRight={() => setHistoryFor({ meterId: null })}>
              Meters · {loggedCount} of {activeMeters.length} logged
            </Eyebrow>

            {meters.length === 0 ? <EmptyState icon={Zap} title="No meters in this sheet" /> : null}
            {meters.map((m, i) => {
              const tr = todayReading(m.id);
              const last = latest[m.id];
              const inactive = String(m.status || 'active').toLowerCase() === 'inactive';
              const retake = retakeTasks[m.id];
              const mult = Number(d.multipliers[m.id]?.[0]?.multiplier_value) || 1;
              const loc = d.meterLocations[m.id];
              const sub = tr
                ? `Logged ${fmtTime(tr.created_at)}${tr.user?.full_name ? ` by ${shortName(tr.user.full_name)}` : ''}`
                : last
                  ? `Last logged ${last.reading_date === addDaysYmd(today, -1) ? 'yesterday' : fmtDay(last.reading_date, { day: 'numeric', month: 'short' })}${last.created_at ? ` ${fmtTime(last.created_at)}` : ''}`
                  : 'No readings yet';
              return (
                <Appear key={m.id} index={i}>
                  <Pressable onPress={() => setMeterMenu(m)} style={({ pressed }) => [s.meter, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={`${m.name}, ${tr ? 'logged' : 'due'}`}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <View style={[s.mIcon, !tr && !inactive && { backgroundColor: LK.navy }]}>
                        <Zap size={22} color={!tr && !inactive ? '#fff' : OC.text} />
                      </View>
                      <View style={{ flex: 1, marginLeft: 14 }}>
                        <Text style={s.mName} numberOfLines={1}>
                          {loc ? `${loc} · ${m.name}` : m.name}
                        </Text>
                        <Text style={s.mSub} numberOfLines={1}>
                          {sub}
                        </Text>
                      </View>
                      {inactive ? (
                        <Text style={[s.status, { color: OC.textSoft }]}>Inactive</Text>
                      ) : tr ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: OC.primary }} />
                          <Text style={[s.status, { color: OC.primaryDark }]}>Logged</Text>
                        </View>
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                          <View style={s.dueDot}>
                            <Text style={{ fontFamily: OF.display, fontSize: 11, color: '#fff' }}>!</Text>
                          </View>
                          <Text style={s.status}>Due</Text>
                        </View>
                      )}
                    </View>
                    {retake ? (
                      <View style={s.retake}>
                        <Text style={s.retakeText}>Retake requested for {fmtDay(retake.reading_date, { day: 'numeric', month: 'short' })} · photo mismatch or blur</Text>
                      </View>
                    ) : null}
                    <View style={s.mLine} />
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
                      <View style={{ flex: 1.15 }}>
                        <Text style={s.colLabel}>Last reading</Text>
                        <Text style={s.colVal} numberOfLines={1} adjustsFontSizeToFit>
                          {last ? `${fmtFlex(last.closing_reading, 1)} kWh` : m.last_reading != null ? `${fmtFlex(m.last_reading, 1)} kWh` : '—'}
                        </Text>
                      </View>
                      <View style={{ flex: 0.8 }}>
                        <Text style={s.colLabel}>Multiplier</Text>
                        <Text style={s.colVal}>× {fmtFlex(mult, 2)}</Text>
                      </View>
                      <View style={{ flex: 1, alignItems: 'flex-end' }}>
                        <Text style={s.colLabel}>Today</Text>
                        <Text style={s.colVal} numberOfLines={1} adjustsFontSizeToFit>
                          {tr ? fmtNum(Math.round(unitsOf(tr))) : 'Not logged'}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                </Appear>
              );
            })}
          </>
        )}
      </ScrollView>

      <NavyToast message={toastMsg} onDone={() => setToastMsg(null)} />

      {/* Meter actions */}
      <OpsSheet visible={!!meterMenu} onClose={() => setMeterMenu(null)} title={meterMenu?.name ?? ''}>
        {meterMenu ? (
          <View>
            <Text style={[s.mSub, { marginBottom: 8, marginTop: -6 }]}>
              {[d.meterSheets[meterMenu.id], meterMenu.meter_type === 'main' ? 'Main grid' : meterMenu.meter_type, meterMenu.meter_number || 'No meter #'].filter(Boolean).join(' · ')}
            </Text>
            <SheetAction icon={Camera} label={retakeTasks[meterMenu.id] ? 'Retake photo' : 'Log reading with camera'} sub="AI reads the meter, you check and save" onPress={() => { const m = meterMenu; setMeterMenu(null); later(() => setLogFor({ meter: m, startWith: 'camera' })); }} />
            <SheetAction icon={Keyboard} label="Type the reading" sub="Photo is optional" onPress={() => { const m = meterMenu; setMeterMenu(null); later(() => setLogFor({ meter: m, startWith: 'type' })); }} />
            <SheetAction icon={History} label="Meter history" onPress={() => { const m = meterMenu; setMeterMenu(null); later(() => setHistoryFor({ meterId: m.id })); }} />
            <SheetAction icon={SlidersHorizontal} label="Multiplier settings" sub={`CT / PT ratios · now × ${fmtFlex(Number(d.multipliers[meterMenu.id]?.[0]?.multiplier_value) || 1, 2)}`} onPress={() => { const m = meterMenu; setMeterMenu(null); later(() => setMultFor(m)); }} />
            {canManage ? <SheetAction icon={Pencil} label="Edit meter" onPress={() => { const m = meterMenu; setMeterMenu(null); later(() => setEditMeter(m)); }} /> : null}
            {canManage ? <SheetAction icon={Trash2} label="Delete meter" danger onPress={() => { const m = meterMenu; setMeterMenu(null); later(() => deleteMeter(m)); }} /> : null}
          </View>
        ) : null}
      </OpsSheet>

      {/* More tools (old header + tool chips) */}
      <OpsSheet visible={toolsOpen} onClose={() => setToolsOpen(false)} title="Electricity tools">
        <ScrollView>
          {d.meters.length > 0 ? <SheetAction icon={ListChecks} label="Log all meters" sub="One screen for every meter" onPress={() => { setToolsOpen(false); later(() => setShowBatch(true)); }} /> : null}
          <SheetAction icon={Grid3x3} label="Spreadsheet" sub="Facility sheets, month view" onPress={() => { setToolsOpen(false); router.push(`/property/${propertyId}/electricity/spreadsheet` as any); }} />
          {canBills ? <SheetAction icon={Receipt} label="Bills" onPress={() => { setToolsOpen(false); router.push(`/property/${propertyId}/electricity/bills` as any); }} /> : null}
          <SheetAction icon={UploadCloud} label="Import readings" sub="CSV or Excel" onPress={() => { setToolsOpen(false); later(() => setShowImport(true)); }} />
          <SheetAction icon={Download} label={exporting ? 'Exporting…' : 'Export CSV'} sub="Last 30 days" onPress={() => { setToolsOpen(false); exportRecent(); }} />
          {canManage ? <SheetAction icon={IndianRupee} label="Grid tariffs" sub={rate ? `Now ₹${fmtFlex(rate, 2)} per unit` : 'No active tariff'} onPress={() => { setToolsOpen(false); later(() => setShowTariff(true)); }} /> : null}
          {canManage ? <SheetAction icon={Plus} label="Add meter" onPress={() => { setToolsOpen(false); later(() => setShowAddMeter(true)); }} /> : null}
          {canViewAnalytics ? <SheetAction icon={LineChart} label="Analytics" onPress={() => { setToolsOpen(false); router.push(`/property/${propertyId}/electricity/analytics` as any); }} /> : null}
        </ScrollView>
      </OpsSheet>

      <MeterLogFlow
        visible={!!logFor}
        onClose={() => setLogFor(null)}
        propertyId={propertyId as string}
        meter={logFor?.meter ?? null}
        readings={d.readings}
        multipliers={logFor ? d.multipliers[logFor.meter.id] || [] : []}
        retakeTask={logFor ? retakeTasks[logFor.meter.id] ?? null : null}
        average={logFor ? d.averages[logFor.meter.id] : null}
        startWith={logFor?.startWith}
        onSave={(payload, units) => saveReading(logFor!.meter, payload, units)}
        onSaved={setToastMsg}
      />

      <MeterHistoryModal
        visible={!!historyFor}
        onClose={() => setHistoryFor(null)}
        propertyId={propertyId as string}
        meters={d.meters}
        multipliers={d.multipliers}
        initialMeterId={historyFor?.meterId ?? null}
        canManage={canManage}
        onChanged={() => refetch()}
      />

      {multFor ? (
        <MultiplierSheet
          visible={!!multFor}
          onClose={() => setMultFor(null)}
          meterId={multFor.id}
          meterName={multFor.name}
          current={d.multipliers[multFor.id]?.[0] ?? null}
          onSave={async (payload) => {
            const res = await electricityService.createMultiplier({ ...(payload as any), property_id: propertyId as string });
            if (!res.success) throw new Error(String(res.error || 'Failed to save multiplier'));
            await refetch();
            setToastMsg('Multiplier saved');
          }}
        />
      ) : null}

      <MeterEditModal
        visible={!!editMeter}
        onClose={() => setEditMeter(null)}
        meter={editMeter as any}
        colors={LIGHT}
        onSave={async (meterId, updates) => {
          const res = await electricityService.updateMeter(meterId, updates);
          if (!res.success) throw new Error(String(res.error || 'Failed to update meter'));
          await refetch();
        }}
      />
      <ElectricityImportModal
        visible={showImport}
        onClose={() => setShowImport(false)}
        propertyId={propertyId as string}
        meters={d.meters as any}
        meterLayoutMap={Object.fromEntries(Object.keys(d.meterLocations).map((id) => [id, { sheetName: d.meterSheets[id], locationName: d.meterLocations[id] }]))}
        canConfigure={canManage}
        colors={LIGHT}
        onSuccess={async (message) => {
          await refetch();
          setToastMsg(message);
        }}
      />
      <ElectricityBatchLogModal
        visible={showBatch}
        onClose={() => setShowBatch(false)}
        propertyId={propertyId as string}
        meters={meters as any}
        readings={d.readings as any}
        multipliers={d.multipliers as any}
        averages={d.averages}
        meterLocations={d.meterLocations}
        colors={LIGHT}
        onSubmitted={async (count) => {
          await refetch();
          setToastMsg(`${count} reading${count === 1 ? '' : 's'} submitted`);
        }}
      />
      <TariffModal visible={showTariff} onClose={() => setShowTariff(false)} propertyId={propertyId as string} colors={LIGHT} onTariffChange={async () => { await refetch(); }} />
      <MeterConfigModal
        visible={showAddMeter}
        onClose={() => setShowAddMeter(false)}
        propertyId={propertyId as string}
        colors={LIGHT}
        onSuccess={async () => {
          setShowAddMeter(false);
          await refetch();
          setToastMsg('Meter added');
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  eyebrow: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: LK.eyebrow, textTransform: 'uppercase' },
  card: { backgroundColor: '#fff', borderRadius: 26, padding: 18, ...shadowCard },
  cardMeta: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cta: { flexDirection: 'row', gap: 8, alignSelf: 'center', alignItems: 'center', backgroundColor: LK.navy, borderRadius: 16, paddingHorizontal: 18, height: 48, marginBottom: 6 },
  ctaText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  dark: { backgroundColor: LK.navy, borderRadius: 28, padding: 18 },
  darkTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  darkLabel: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: 'rgba(255,255,255,0.78)', textTransform: 'uppercase' },
  darkDate: { fontFamily: OF.display, fontSize: 14, color: 'rgba(255,255,255,0.85)' },
  odo: { flexDirection: 'row', gap: 6, marginTop: 16 },
  odoCell: { flex: 1, maxWidth: 46, height: 58, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  odoText: { fontFamily: OF.display, fontSize: 30, color: '#fff' },
  darkLine: { height: 1, backgroundColor: 'rgba(255,255,255,0.12)', marginVertical: 16 },
  darkDivider: { width: 1, backgroundColor: 'rgba(255,255,255,0.14)' },
  darkSmall: { fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.75)' },
  darkStat: { fontFamily: OF.display, fontSize: 20, color: '#fff', marginTop: 4 },
  darkStatSub: { fontFamily: OF.display, fontSize: 13, color: 'rgba(255,255,255,0.8)' },
  bars: { flexDirection: 'row', gap: 5, height: 70, alignItems: 'flex-end', marginTop: 16 },
  meter: { backgroundColor: '#fff', borderRadius: 24, padding: 16, ...shadowCard },
  mIcon: { width: 48, height: 48, borderRadius: 15, backgroundColor: '#EFF2F4', alignItems: 'center', justifyContent: 'center' },
  mName: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  mSub: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5', marginTop: 2 },
  status: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  dueDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: LK.navy, alignItems: 'center', justifyContent: 'center' },
  retake: { marginTop: 12, backgroundColor: '#FFF1F2', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  retakeText: { fontFamily: OF.body, fontSize: 13, color: '#BE123C' },
  mLine: { height: 1, backgroundColor: OC.hairline, marginVertical: 14 },
  colLabel: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5' },
  colVal: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginTop: 3 },
});
