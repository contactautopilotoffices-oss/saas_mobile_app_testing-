/**
 * Diesel and DG — Figma "06 Diesel and DG" (owner file, design-workspace/figma/06 Diesel and DG), for every role:
 *   06-01 Diesel and DG Today → this screen (tank card, used / added / this month, "daily log not committed" banner,
 *                               generators list with Register)
 *   06-02 … 06-05             → components/diesel/DieselLogFlow.tsx (fields 1–4 with keypad, over-capacity warning,
 *                               check and commit)
 *   06-06 Committed toast     → NavyToast on this screen after a commit
 *
 * Web rules (saas_one frontend/components/diesel/DieselStaffDashboard.tsx, DieselLoggerCard.tsx; server /api/diesel/*):
 * consumed = max(0, opening + added − closing); alert_status 'warning' above 1.25 × the 30-day average; one log per DG per
 * day, committed directly by the logger (no approval); tariffs per generator (pickActiveTariffs).
 * Owner swaps (mobile-studio/engineering/figma-services-flow-check-2026-11-20.md):
 *   - tanks are per generator (tank_capacity_litres): the tank card shows one DG at a time with a DG switcher
 *   - status is active / inactive (no Running / Standby)
 *   - no "Refill in N days" projection → "Last logged"; no challan ("Refill DC-88") → "refill logged" / "no refill"
 *   - over capacity is an amber warning that never blocks
 *
 * Who can do what (unchanged): every member who opens the screen can commit a daily log, open the logbook, register,
 * spreadsheet and Scan tag; diesel manage roles (components/diesel/dieselRoles.ts: admins, staff, employee, mst,
 * maintenance, security) add / edit / delete generators, set fuel tariffs, edit / delete / import logs; admin roles
 * see analytics; org admins see All properties. The server re-checks every write.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useModuleBack } from '@/lib/useModuleBack';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl, Alert, StatusBar } from 'react-native';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  CalendarDays,
  MoreHorizontal,
  Fuel,
  ChevronRight,
  ClipboardPen,
  Pencil,
  Trash2,
  History,
  Grid3x3,
  QrCode,
  Building2,
  IndianRupee,
  Plus,
  LineChart,
  BookOpen,
} from 'lucide-react-native';
import { useAuth } from '@/context';
import { LightThemeScope } from '@/context/ThemeContext';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import {
  dieselService,
  istToday,
  addDaysYmd,
  monthStartYmd,
  computeDieselAlertStatus,
  pickActiveTariffs,
  type Generator,
  type DieselReading,
  type DGTariff,
  type LastClosing,
} from '@/services/dieselService';
import { canManageDiesel } from '@/components/diesel/dieselRoles';
import GeneratorConfigModal from '@/components/diesel/GeneratorConfigModal';
import DGTariffModal from '@/components/diesel/DGTariffModal';
import DieselHistoryModal from '@/components/diesel/DieselHistoryModal';
import DieselLogFlow, { type DieselLogPayload } from '@/components/diesel/DieselLogFlow';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { OpsSkeleton } from '@/components/ops/States';
import { FilterChip, EmptyState } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import { Appear } from '@/components/ops/Filters';
import { RoundBtn, PageHead, Eyebrow, NavyBanner, NavyToast, SheetAction, fmtFlex, fmtDay, LK } from '@/components/utilityLog/LogKit';

const ADMIN_ROLES = ['property_admin', 'org_super_admin', 'org_admin', 'master_admin', 'owner'];
const ORG_ADMIN_ROLES = ['org_super_admin', 'org_admin', 'admin', 'owner'];
const LIGHT = Colors.light;

interface DieselData {
  generators: Generator[];
  readings: DieselReading[];
  lastClosings: Record<string, LastClosing>;
  tariffs: DGTariff[];
  averages: Record<string, number>;
}
const EMPTY: DieselData = { generators: [], readings: [], lastClosings: {}, tariffs: [], averages: {} };

export default function DieselRoute() {
  useModuleBack(); // Android back from the module's main screen (owner 2026-11-20)
  return (
    <LightThemeScope>
      <DieselScreen />
    </LightThemeScope>
  );
}

function DieselScreen() {
  const { propertyId, mode } = useGlobalSearchParams<{ propertyId: string; mode?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { membership } = useAuth();
  const property = membership?.properties?.find((p: any) => p.id === propertyId);
  const role = String(property?.role || membership?.org_role || 'view_only');
  const canManage = canManageDiesel(membership, propertyId);
  const canViewAnalytics = ADMIN_ROLES.includes(role);
  const canViewOrgSummary = !!membership?.is_master_admin || ORG_ADMIN_ROLES.includes(String(membership?.org_role || '').toLowerCase());
  const today = istToday();

  const [focusId, setFocusId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [logFor, setLogFor] = useState<Generator | null>(null);
  const [menuFor, setMenuFor] = useState<Generator | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [editingGen, setEditingGen] = useState<Generator | undefined>(undefined);
  const [showTariff, setShowTariff] = useState(false);

  useEffect(() => {
    if (mode === 'history') setShowHistory(true);
  }, [mode]);

  const fetchData = useCallback(async (): Promise<DieselData> => {
    if (!propertyId) return EMPTY;
    try {
      const result = await dieselService.fetchAll(propertyId);
      if (!result.success) throw new Error(String(result.error ?? 'Failed to fetch diesel data'));
      return { ...result.data, tariffs: result.data.tariffs || [], averages: result.data.averages || {} };
    } catch (e) {
      console.error('Diesel fetch error:', e);
      return EMPTY;
    }
  }, [propertyId]);

  const { data, isLoading, refetch } = useServerQuery(queryKeys.property.diesel(propertyId), fetchData, { staleTime: 1000 * 60 * 5, refetchOnMount: true });
  const { refreshing, onRefresh } = usePullToRefresh(refetch);
  const d = data ?? EMPTY;
  const gens = d.generators;
  const isActive = (g: Generator) => String(g.status || 'active').toLowerCase() !== 'inactive';

  const latest = useMemo(() => {
    const m: Record<string, DieselReading> = {};
    d.readings.forEach((r) => {
      const cur = m[r.generator_id];
      if (!cur || (r.reading_date || '') > (cur.reading_date || '') || ((r.reading_date || '') === (cur.reading_date || '') && (r.created_at || '') > (cur.created_at || ''))) m[r.generator_id] = r;
    });
    return m;
  }, [d.readings]);
  const loggedToday = (id: string) => d.readings.some((r) => r.generator_id === id && r.reading_date === today);
  const levelOf = (g: Generator) => Number(latest[g.id]?.closing_diesel_level ?? d.lastClosings[g.id]?.diesel ?? g.initial_diesel_level ?? 0) || 0;
  const hoursOf = (g: Generator) => Number(latest[g.id]?.closing_hours ?? d.lastClosings[g.id]?.hours ?? g.initial_run_hours ?? 0) || 0;

  const focus = gens.find((g) => g.id === focusId) ?? gens.find(isActive) ?? gens[0] ?? null;
  const cap = Number(focus?.tank_capacity_litres) || 0;
  const level = focus ? levelOf(focus) : 0;
  const pct = cap > 0 ? Math.max(0, Math.min(100, (level / cap) * 100)) : 0;
  const last = focus ? latest[focus.id] : undefined;
  const lastRun = last ? Math.max(0, Number(last.closing_hours) - Number(last.opening_hours)) : 0;
  const lastUsed = last ? Number(last.computed_consumed_litres ?? 0) : 0;
  const burn = lastRun > 0 ? lastUsed / lastRun : null;

  // Property totals (all DGs)
  const sum = (rows: DieselReading[], f: (r: DieselReading) => number) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
  const todayRows = d.readings.filter((r) => r.reading_date === today);
  const usedToday = sum(todayRows, (r) => r.computed_consumed_litres ?? 0);
  const hoursToday = sum(todayRows, (r) => Math.max(0, r.closing_hours - r.opening_hours));
  const addedToday = sum(todayRows, (r) => r.diesel_added_litres ?? 0);
  const mStart = monthStartYmd(today);
  const thisMonth = sum(d.readings.filter((r) => r.reading_date >= mStart && r.reading_date <= today), (r) => r.computed_consumed_litres ?? 0);
  // Month-to-date vs the same days of last month.
  const lmStart = monthStartYmd(today, -1);
  const lmSameDay = addDaysYmd(lmStart, Number(today.slice(8, 10)) - 1);
  const lastMonthToDate = sum(d.readings.filter((r) => r.reading_date >= lmStart && r.reading_date <= lmSameDay && r.reading_date < mStart), (r) => r.computed_consumed_litres ?? 0);
  const monthDelta = lastMonthToDate > 0 ? Math.round(((thisMonth - lastMonthToDate) / lastMonthToDate) * 100) : null;

  const due = gens.filter((g) => isActive(g) && !loggedToday(g.id));
  const activeTariffs = useMemo(() => pickActiveTariffs(d.tariffs, today), [d.tariffs, today]);

  const saveLog = async (payload: DieselLogPayload, consumed: number) => {
    const res = await dieselService.submitReading({ ...payload, alert_status: computeDieselAlertStatus(consumed, d.averages[payload.generator_id]) });
    if (!res.success) throw new Error(String(res.error || 'Failed to save reading'));
    await refetch();
  };

  const deleteGen = (g: Generator) => {
    Alert.alert('Delete generator', `Delete ${g.name}? It will be hidden from the list. Past readings may still be kept.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await dieselService.deleteGenerator(g.id);
          if (!res.success) toast.fromError(res.error, "Couldn't delete the DG.");
          else {
            await refetch();
            setToastMsg(`${g.name} deleted`);
          }
        },
      },
    ]);
  };

  const later = (fn: () => void) => setTimeout(fn, 260);
  const go = (path: string) => router.push(`/property/${propertyId}/diesel/${path}` as any);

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
          eyebrow={`${String(property?.name || 'Property').replace(/[\s,]+$/, '')} · Today`}
          title="Diesel and DG"
          right={
            <>
              <RoundBtn icon={CalendarDays} label="Logbook" onPress={() => setShowHistory(true)} />
              <RoundBtn icon={MoreHorizontal} label="More tools" onPress={() => setToolsOpen(true)} />
            </>
          }
        />

        {isLoading && !data ? (
          <OpsSkeleton variant="cards" count={3} style={{ marginTop: 12 }} />
        ) : gens.length === 0 ? (
          <View style={s.card}>
            <EmptyState icon={Fuel} title="No generators configured" sub={canManage ? 'Add the first DG to start the daily log.' : 'Ask your property admin to add a DG.'} />
            {canManage ? (
              <Pressable style={s.cta} onPress={() => { setEditingGen(undefined); setShowConfig(true); }} accessibilityRole="button">
                <Plus size={18} color="#fff" />
                <Text style={s.ctaText}>Add generator</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <>
            {gens.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20, marginBottom: -4 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
                {gens.map((g) => (
                  <FilterChip key={g.id} label={g.name} active={focus?.id === g.id} onPress={() => setFocusId(g.id)} />
                ))}
              </ScrollView>
            ) : null}

            {/* Tank card (per generator) */}
            {focus ? (
              <View style={[s.card, { flexDirection: 'row', padding: 18 }]}>
                <View style={s.tank}>
                  <LinearGradient colors={['#8FA9AE', '#6F8D94']} style={[s.tankFill, { height: `${cap > 0 ? Math.max(3, pct) : 0}%` }]} />
                  {Array.from({ length: 9 }).map((_, i) => (
                    <View key={i} style={[s.tick, { top: `${8 + i * 10.5}%`, width: i % 2 === 0 ? 22 : 12 }]} />
                  ))}
                  <Text style={[s.tankPct, { top: `${Math.max(12, Math.min(70, 100 - pct - 14))}%` }]}>{cap > 0 ? `${Math.round(pct)}%` : '—'}</Text>
                </View>
                <View style={{ flex: 1, marginLeft: 18, justifyContent: 'center' }}>
                  <Text style={s.eyebrow}>Tank level · {focus.name}</Text>
                  <Text style={s.tankBig} numberOfLines={1} adjustsFontSizeToFit>
                    {fmtFlex(level, 1)} L
                  </Text>
                  <Text style={s.muted}>{cap > 0 ? `of ${fmtFlex(cap)} L capacity` : 'tank capacity not set'}</Text>
                  <View style={s.hr} />
                  <Text style={s.muted}>Last logged</Text>
                  <Text style={s.tankMid} numberOfLines={1} adjustsFontSizeToFit>
                    {last ? (last.reading_date === today ? 'Today' : last.reading_date === addDaysYmd(today, -1) ? 'Yesterday' : fmtDay(last.reading_date, { day: 'numeric', month: 'short' })) : 'Never'}
                  </Text>
                  <Text style={[s.muted, { marginTop: 10 }]}>Burn rate</Text>
                  <Text style={s.tankMid}>{burn != null ? `${fmtFlex(burn, 1)} L / hr` : '—'}</Text>
                </View>
              </View>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Tile label="Used today" value={`${fmtFlex(usedToday, 1)} L`} sub={`${fmtFlex(hoursToday, 1)} hrs run`} />
              <Tile label="Added today" value={`${addedToday > 0 ? '+' : ''}${fmtFlex(addedToday, 1)} L`} sub={addedToday > 0 ? 'refill logged' : 'no refill'} />
              <Tile label="This month" value={`${fmtFlex(thisMonth, 0)} L`} sub={monthDelta != null ? `${monthDelta > 0 ? '+' : ''}${monthDelta}% vs last` : 'no last month'} />
            </View>

            {due.length ? (
              <NavyBanner
                text={due.length === 1 ? `${due[0].name} daily log not committed` : `${due[0].name} and ${due.length - 1} more not committed`}
                action="Log"
                onAction={() => setLogFor(due[0])}
              />
            ) : null}

            <Eyebrow right="Register" onRight={() => go('register')}>
              Generators
            </Eyebrow>
            <View style={s.list}>
              {gens.map((g, i) => {
                const active = isActive(g);
                const logged = loggedToday(g.id);
                return (
                  <Appear key={g.id} index={i}>
                    <Pressable onPress={() => setMenuFor(g)} style={({ pressed }) => [s.genRow, i > 0 && s.sep, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel={`${g.name}, ${active ? 'active' : 'inactive'}`}>
                      <View style={s.genIcon}>
                        <Fuel size={24} color="#fff" />
                      </View>
                      <View style={{ flex: 1, marginLeft: 14 }}>
                        <Text style={s.genName} numberOfLines={1}>
                          {g.make ? `${g.name} · ${g.make}` : g.name}
                        </Text>
                        <Text style={s.genSub} numberOfLines={1}>
                          {[g.capacity_kva ? `${fmtFlex(g.capacity_kva)} KVA` : null, `run ${fmtFlex(hoursOf(g), 1)} h`, logged ? 'logged today' : null].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                        <View style={[s.ring, { borderColor: active ? OC.text : OC.textSoft }]} />
                        <Text style={[s.status, !active && { color: OC.textSoft }]}>{active ? 'Active' : 'Inactive'}</Text>
                      </View>
                      <ChevronRight size={18} color={OC.textSoft} style={{ marginLeft: 8 }} />
                    </Pressable>
                  </Appear>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      <NavyToast message={toastMsg} onDone={() => setToastMsg(null)} />

      {/* Generator actions */}
      <OpsSheet visible={!!menuFor} onClose={() => setMenuFor(null)} title={menuFor ? (menuFor.make ? `${menuFor.name} · ${menuFor.make}` : menuFor.name) : ''}>
        {menuFor ? (
          <View>
            <Text style={[s.genSub, { marginTop: -6, marginBottom: 8 }]}>
              {[menuFor.capacity_kva ? `${fmtFlex(menuFor.capacity_kva)} KVA` : null, menuFor.tank_capacity_litres ? `tank ${fmtFlex(menuFor.tank_capacity_litres)} L` : 'tank capacity not set', activeTariffs[menuFor.id] ? `₹${fmtFlex(activeTariffs[menuFor.id].cost_per_litre, 2)}/L` : 'no active tariff'].filter(Boolean).join(' · ')}
            </Text>
            <SheetAction icon={ClipboardPen} label={loggedToday(menuFor.id) ? "Edit today's daily log" : 'Daily log'} sub="Run hours, energy, closing level, added" onPress={() => { const g = menuFor; setMenuFor(null); later(() => setLogFor(g)); }} />
            <SheetAction icon={History} label="Logbook" sub="Month view, edit, export" onPress={() => { setMenuFor(null); later(() => setShowHistory(true)); }} />
            {canManage ? <SheetAction icon={Pencil} label="Edit generator" onPress={() => { const g = menuFor; setMenuFor(null); later(() => { setEditingGen(g); setShowConfig(true); }); }} /> : null}
            {canManage ? <SheetAction icon={Trash2} label="Delete generator" danger onPress={() => { const g = menuFor; setMenuFor(null); later(() => deleteGen(g)); }} /> : null}
          </View>
        ) : null}
      </OpsSheet>

      {/* More tools (old header buttons + quick actions) */}
      <OpsSheet visible={toolsOpen} onClose={() => setToolsOpen(false)} title="Diesel tools">
        <ScrollView>
          <SheetAction icon={BookOpen} label="Logbook" sub="History, edit, import, export" onPress={() => { setToolsOpen(false); later(() => setShowHistory(true)); }} />
          <SheetAction icon={Grid3x3} label="Register" onPress={() => { setToolsOpen(false); go('register'); }} />
          <SheetAction icon={Grid3x3} label="Spreadsheet" sub="Month grid per DG" onPress={() => { setToolsOpen(false); go('spreadsheet'); }} />
          <SheetAction icon={QrCode} label="Scan tag" sub="Quick log from the DG's QR tag" onPress={() => { setToolsOpen(false); go('scan'); }} />
          {canViewOrgSummary ? <SheetAction icon={Building2} label="All properties" onPress={() => { setToolsOpen(false); go('org-summary'); }} /> : null}
          {canManage ? <SheetAction icon={IndianRupee} label="Fuel costs" sub="Tariff per DG" onPress={() => { setToolsOpen(false); later(() => setShowTariff(true)); }} /> : null}
          {canManage ? <SheetAction icon={Plus} label="Add generator" onPress={() => { setToolsOpen(false); later(() => { setEditingGen(undefined); setShowConfig(true); }); }} /> : null}
          {canViewAnalytics ? <SheetAction icon={LineChart} label="Analytics" onPress={() => { setToolsOpen(false); go('analytics'); }} /> : null}
        </ScrollView>
      </OpsSheet>

      <DieselLogFlow
        visible={!!logFor}
        onClose={() => setLogFor(null)}
        generator={logFor}
        readings={d.readings}
        tariffs={d.tariffs}
        average={logFor ? d.averages[logFor.id] : null}
        onSave={saveLog}
        onCommitted={setToastMsg}
      />

      <DieselHistoryModal
        visible={showHistory}
        onClose={() => setShowHistory(false)}
        propertyId={propertyId as string}
        generators={gens as any}
        colors={LIGHT}
        canManage={canManage}
        averages={d.averages}
        onDataChange={() => {
          refetch();
        }}
      />
      <GeneratorConfigModal
        visible={showConfig}
        onClose={() => {
          setShowConfig(false);
          setEditingGen(undefined);
        }}
        onSuccess={async () => {
          await refetch();
        }}
        propertyId={propertyId as string}
        existingGenerator={editingGen as any}
      />
      <DGTariffModal visible={showTariff} onClose={() => setShowTariff(false)} propertyId={propertyId as string} generators={gens as any} />
    </View>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <View style={s.tile}>
      <Text style={s.muted} numberOfLines={1}>
        {label}
      </Text>
      <Text style={s.tileVal} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      <Text style={s.tileSub} numberOfLines={1}>
        {sub}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  eyebrow: { fontFamily: OF.display, fontSize: 12, letterSpacing: 1.3, color: LK.eyebrow, textTransform: 'uppercase' },
  card: { backgroundColor: '#fff', borderRadius: 26, ...shadowCard },
  cta: { flexDirection: 'row', gap: 8, alignSelf: 'center', alignItems: 'center', backgroundColor: LK.navy, borderRadius: 16, paddingHorizontal: 18, height: 48, marginBottom: 16 },
  ctaText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  tank: { width: 118, height: 230, borderRadius: 40, borderWidth: 3, borderColor: '#E3EAEC', backgroundColor: '#E6EEEF', overflow: 'hidden' },
  tankFill: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  tick: { position: 'absolute', right: 0, height: 2, backgroundColor: 'rgba(90,115,122,0.55)' },
  tankPct: { position: 'absolute', left: 0, right: 14, textAlign: 'center', fontFamily: OF.display, fontSize: 22, color: OC.text },
  tankBig: { fontFamily: OF.display, fontSize: 30, lineHeight: 38, color: OC.text, marginTop: 4 },
  tankMid: { fontFamily: OF.display, fontSize: 20, color: OC.text, marginTop: 2 },
  muted: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5' },
  hr: { height: 1, backgroundColor: OC.hairline, marginVertical: 12 },
  tile: { flex: 1, backgroundColor: '#fff', borderRadius: 22, padding: 14, ...shadowCard },
  tileVal: { fontFamily: OF.display, fontSize: 22, color: OC.text, marginTop: 6 },
  tileSub: { fontFamily: OF.body, fontSize: 12, color: '#8EA2B5', marginTop: 4 },
  list: { backgroundColor: '#fff', borderRadius: 24, overflow: 'hidden', ...shadowCard },
  genRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  sep: { borderTopWidth: 1, borderTopColor: OC.hairline },
  genIcon: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#6F8A90', alignItems: 'center', justifyContent: 'center' },
  genName: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  genSub: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5', marginTop: 2 },
  ring: { width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
  status: { fontFamily: OF.display, fontSize: 14, color: OC.text },
});
