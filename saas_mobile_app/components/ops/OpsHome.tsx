/**
 * Ops Super Admin home — Figma "2 · Roles" › "02 · Ops Super Admin" › Home dashboard (02_01–02_04)
 * plus header actions (02_05 Switch property, 02_06 Create new).
 */
import { perfMark } from '@/lib/perf';
import { isStartupDone, useStartupDone, markHomeReady } from '@/lib/startup';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View, ScrollView, RefreshControl, StyleSheet, StatusBar, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Building2, AlertCircle, RotateCw, Sparkles, X } from 'lucide-react-native';
import { useAuth } from '@/hooks/useAuth';
import { useUserProfile } from '@/hooks/useUserProfile';
import { OC, OF } from './theme';
import { FilterChip } from './primitives';
import OpsHeader from './OpsHeader';
import HeroCarousel, { HeroKey } from './HeroCarousel';
import { ChecklistsWidget, PettyCashWidget, PpmWidget, AttendanceWidget, MaterialWidget, VisitorsWidget, StockWidget, RoomsWidget, GrievancesWidget, WidgetGrid, PettyCashEmptyRow } from './Widgets';
import PropertyBar from './PropertyBar';
import { useServerQuery } from '@/hooks/useServerQuery';
import { hrService } from '@/services/hrService';
import { useHrOrg, isGrievance, isPendingStatus } from './hrDesk';
import { EMPTY_STOCK, EMPTY_ROOMS, EMPTY_VENDOR } from '@/hooks/useOpsDashboard';
import { SwitchPropertySheet, CreateSheet, CreateAction } from './Sheets';
import RaiseRequest from './RaiseRequest';
import { roleLabel, useOpsMe, useOpsScopeRole, type OpsDashboardState } from '@/hooks/useOpsDashboard';
import type { OpsProperty, Period } from './types';
import { OPS_NAV_HEIGHT } from './OpsBottomNav';
import Tap from '@/components/ui/Tap';
import { OpsSkeleton } from './States';

export default function OpsHome({
  selectedPropertyId,
  onSelectProperty,
  onOpenNotifications,
  unread,
  properties,
  dash,
  period,
  setPeriod,
  mode = 'org',
}: {
  /** 'property' = property admin (Figma 03_01): one property at a time, property bar + Switch, vendor revenue, stock, rooms, grievances. */
  mode?: 'org' | 'property';
  selectedPropertyId: string | null;
  onSelectProperty: (id: string | null) => void;
  onOpenNotifications: () => void;
  unread: number;
  properties: OpsProperty[];
  dash: OpsDashboardState;
  period: Period;
  setPeriod: (p: Period) => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, membership } = useAuth();
  const [switchOpen, setSwitchOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [ticketOpen, setTicketOpen] = useState(false);

  const { data, isLoading, isRefetching, refetch, error } = dash;
  // Tiles below the fold are drawn just after the home appears (speed work 2026-11-23).
  const belowFold = useStartupDone(200);
  perfMark('home first paint');
  if (!isLoading && !error) perfMark('home shows data', isRefetching ? '(from cache, refreshing)' : '');
  useEffect(() => {
    if (!isLoading || error) markHomeReady(); // the splash may go (an error shows its own banner)
  }, [isLoading, error]);
  const propertyMode = mode === 'property';

  // Grievances tile: open grievances the viewer can see, with the HR desk's own rules (server-scoped list).
  useHrOrg();
  const hr = useServerQuery(['hr', 'tickets'], () => hrService.getTickets(), { staleTime: 60_000, enabled: propertyMode });
  const openGrievances = hr.data ? hr.data.tickets.filter((t) => isGrievance(t) && isPendingStatus(t)).length : null;

  const selected = useMemo(() => properties.find((p) => p.id === selectedPropertyId) ?? null, [properties, selectedPropertyId]);
  // Module screens live under a property; "All" uses the selected one or the first.
  const targetPid = selected?.id ?? properties[0]?.id;

  // users.full_name / user_photo_url; designation = employee_profiles.designation via ops-home, auth metadata as fallback.
  const { profile } = useUserProfile() as any;
  const opsMe = useOpsMe();
  const scopeRole = useOpsScopeRole();
  const isOrgSuperAdmin = scopeRole === 'org_super_admin' || String(membership?.org_role || '').toLowerCase() === 'org_super_admin';
  const name = profile?.full_name || user?.full_name || user?.name || user?.email?.split('@')[0] || 'there';
  const photo = profile?.user_photo_url || user?.avatar || null;
  // Owner 2026-11-24: show the person's designation from their employee profile (employee_profiles.designation,
  // e.g. "Forward Deployment Engineer"); the app role (Ops Super Admin…) only when there is no profile.
  // (Supersedes 2026-11-20, which showed the app role.)
  const designation = String(opsMe.designation || '').trim() || roleLabel(membership);

  // Live status for the property strip (audit 2026-11-20): open + review tickets in the hero's period,
  // red when any is critical. Hidden until the numbers load so it never shows a wrong "All clear".
  // Petty cash with no wallets moves to a slim row at the bottom (only once loaded, so tiles do not jump while loading).
  const pcEmpty = !isLoading && !error && !data.pettyCash.available;

  // Owner 2026-11-22: "All clear" showed with 10 open tickets — it only counted tickets raised today.
  // Now it reads the live backlog and today's checklists, worst first, and opens the screen it names.
  const propertyStatus = useMemo(() => {
    if (!propertyMode || isLoading || error || !data?.tickets) return null;
    const t = data.tickets;
    const c = data.checklists;
    const waiting = (t.open ?? 0) + (t.review ?? 0);
    const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
    if ((t.pastSla ?? 0) > 0) return { label: `${t.pastSla} past SLA`, tone: 'bad' as const, screen: 'tickets' };
    if (t.critical > 0) return { label: `${t.critical} urgent open`, tone: 'bad' as const, screen: 'tickets' };
    if (waiting > 0) return { label: n(waiting, 'open ticket', 'open tickets'), tone: 'warn' as const, screen: 'tickets' };
    if (c?.available && c.missed > 0) return { label: n(c.missed, 'checklist missed', 'checklists missed'), tone: 'warn' as const, screen: 'checklists' };
    return { label: 'All clear', tone: 'good' as const, screen: 'tickets' };
  }, [propertyMode, isLoading, error, data?.tickets, data?.checklists]);

  // One-time hint under "+" (audit 2026-11-20: the button had no label, new users did not know what it opens).
  const [showPlusHint, setShowPlusHint] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(PLUS_HINT_KEY).then((v) => { if (!v) setShowPlusHint(true); }).catch(() => {});
  }, []);
  const dismissPlusHint = () => {
    setShowPlusHint(false);
    AsyncStorage.setItem(PLUS_HINT_KEY, '1').catch(() => {});
  };

  const go = (path: string) => {
    if (!targetPid && !path.startsWith('/')) return;
    router.push((path.startsWith('/') ? path : `/property/${targetPid}/${path}`) as any);
  };

  /** Org-wide drill-down (Figma 02_09 – 02_19), scoped to the chosen property when there is one. */
  const drill = (screen: string) =>
    router.push((selectedPropertyId ? `/ops/${screen}?propertyId=${selectedPropertyId}` : `/ops/${screen}`) as any);

  const openHero = (key: HeroKey) => drill(key);
  const refreshAll = () => {
    refetch();
    if (propertyMode) hr.refetch();
  };

  const onCreate = (a: CreateAction) => {
    switch (a) {
      case 'ticket':
        // Raise request in the Ops design (components/ops/RaiseRequest) with the web form's flow:
        // property, description + @mention, photo/video, Internal / Critical; the AI picks the category.
        return setTicketOpen(true);
      case 'visitor':
        return go('visitors');
      case 'petty_cash':
        return go('/petty-cash/new');
      case 'material':
        return go('procurement');
      case 'task':
        return go('/tasks');
      case 'room':
        return go('/book-room');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <StatusBar barStyle="dark-content" />
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: insets.bottom + OPS_NAV_HEIGHT + 70 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refreshAll} tintColor={OC.primary} />}
      >
        <View style={{ paddingHorizontal: 20 }}>
          <OpsHeader
            name={name}
            role={designation}
            photoUrl={photo}
            unread={unread}
            onBell={onOpenNotifications}
            onCreate={() => { dismissPlusHint(); setCreateOpen(true); }}
            onAvatar={() => go('profile')}
          />
          {showPlusHint ? (
            <Animated.View entering={FadeInDown.delay(600).springify().damping(16)} exiting={FadeOut.duration(150)} style={s.hint}>
              <View style={s.hintArrow} />
              <Tap onPress={dismissPlusHint} style={s.hintBody} accessibilityRole="button" accessibilityLabel="Dismiss tip">
                <Sparkles size={14} color="#fff" />
                <Text style={s.hintText}>Tap + to raise a ticket, add a visitor, petty cash and more</Text>
                <X size={14} color="rgba(255,255,255,0.7)" />
              </Tap>
            </Animated.View>
          ) : null}
        </View>

        {propertyMode ? (
          <View style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 14 }}>
            <PropertyBar
              name={selected?.name ?? 'Your property'}
              details={selected?.details}
              canSwitch={properties.length > 1}
              onSwitch={() => setSwitchOpen(true)}
              status={propertyStatus}
              onStatus={() => drill(propertyStatus?.screen ?? 'tickets')}
            />
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 16 }}>
            <FilterChip icon={Building2} label={`All · ${properties.length}`} active={!selectedPropertyId} onPress={() => onSelectProperty(null)} />
            {properties.map((p) => (
              <FilterChip key={p.id} label={p.shortName} active={p.id === selectedPropertyId} onPress={() => onSelectProperty(p.id)} />
            ))}
            {properties.length > 4 ? <FilterChip label="More" onPress={() => setSwitchOpen(true)} /> : null}
          </ScrollView>
        )}

        {error ? (
          <Tap onPress={() => refetch()} style={s.error}>
            <AlertCircle size={15} color={OC.warningText} />
            <Text style={[s.errorText, { flex: 1 }]} numberOfLines={1}>Some numbers didn't load</Text>
            <RotateCw size={13} color={OC.warningText} />
            <Text style={s.retry}>Retry</Text>
          </Tap>
        ) : null}

        <Animated.View entering={FadeInDown.duration(260).delay(40)}>
        <HeroCarousel
          propertyName={selected?.shortName ?? null}
          tickets={data.tickets}
          electricity={data.electricity}
          diesel={data.diesel}
          water={data.water}
          purchases={data.purchases}
          ticketPeriod={period}
          onTicketPeriod={setPeriod}
          onOpen={openHero}
          loading={isLoading}
          vendor={propertyMode ? data.vendor ?? EMPTY_VENDOR : undefined}
          showPurchases={isOrgSuperAdmin}
        />
        </Animated.View>

        <View style={{ paddingHorizontal: 20, marginTop: 18, gap: 12 }}>
          {/* First load (nothing cached yet): tile-shaped placeholders, never empty-state words like "No wallets yet". */}
          {isLoading ? <OpsSkeleton variant="tiles" /> : (
          <>
          <Rise i={0}>
            <ChecklistsWidget c={data.checklists} onPress={() => drill('checklists')} />
          </Rise>
          {pcEmpty ? (
            // No wallets: tiles with numbers move up, petty cash becomes a slim row at the bottom.
            <>
              <Rise i={1}>
                <WidgetGrid>
                  <PpmWidget p={data.ppm} onPress={() => drill('ppm')} />
                  <AttendanceWidget a={data.attendance} onPress={() => drill('attendance')} />
                </WidgetGrid>
              </Rise>
              <Rise i={2}>
                {propertyMode ? (
                  <StockWidget st={data.stock ?? EMPTY_STOCK} onPress={() => drill('stock')} />
                ) : (
                  <MaterialWidget m={data.material} onPress={() => drill('material')} />
                )}
              </Rise>
            </>
          ) : (
            <>
              <Rise i={1}>
                <WidgetGrid>
                  <PettyCashWidget p={data.pettyCash} onPress={() => drill('petty-cash')} />
                  <PpmWidget p={data.ppm} onPress={() => drill('ppm')} />
                </WidgetGrid>
              </Rise>
              <Rise i={2}>
                <WidgetGrid>
                  <AttendanceWidget a={data.attendance} onPress={() => drill('attendance')} />
                  {propertyMode ? (
                    <StockWidget st={data.stock ?? EMPTY_STOCK} onPress={() => drill('stock')} />
                  ) : (
                    <MaterialWidget m={data.material} onPress={() => drill('material')} />
                  )}
                </WidgetGrid>
              </Rise>
            </>
          )}
          {belowFold ? (
          <>
          <Rise i={3}>
            <VisitorsWidget v={data.visitors} onPress={() => drill('visitors')} />
          </Rise>
          {propertyMode ? (
            <Rise i={4}>
              <WidgetGrid>
                <RoomsWidget r={data.rooms ?? EMPTY_ROOMS} onPress={() => go('rooms')} />
                <GrievancesWidget open={openGrievances} loading={hr.isLoading} onPress={() => router.push('/ops/hr' as any)} />
              </WidgetGrid>
            </Rise>
          ) : null}
          {pcEmpty ? (
            <Rise i={5}>
              <PettyCashEmptyRow onPress={() => drill('petty-cash')} />
            </Rise>
          ) : null}
          </>
          ) : null}
          </>
          )}
        </View>
      </ScrollView>

      <SwitchPropertySheet
        visible={switchOpen}
        onClose={() => setSwitchOpen(false)}
        properties={properties}
        ticketsByProperty={data.tickets.byProperty}
        totalToday={data.tickets.raised}
        selectedId={selectedPropertyId}
        onSelect={onSelectProperty}
        allowAll={!propertyMode}
      />
      <CreateSheet visible={createOpen} onClose={() => setCreateOpen(false)} onPick={onCreate} />
      <RaiseRequest
        visible={ticketOpen}
        onClose={() => setTicketOpen(false)}
        organizationId={membership?.org_id ?? ''}
        properties={properties}
        initialPropertyId={selectedPropertyId}
        onCreated={() => refetch()}
      />
    </View>
  );
}

const PLUS_HINT_KEY = 'ops_home_plus_hint_v1';

/** Sections rise in one after another on first load — not under the splash, where nobody sees it. */
function Rise({ i, children }: { i: number; children: React.ReactNode }) {
  const animate = useRef(isStartupDone()).current;
  return <Animated.View entering={animate ? FadeInDown.duration(240).delay(60 + i * 40) : undefined}>{children}</Animated.View>;
}

const s = StyleSheet.create({
  hint: { position: 'absolute', top: 54, right: 20, zIndex: 20, alignItems: 'flex-end' },
  hintArrow: { width: 12, height: 12, backgroundColor: OC.navy, transform: [{ rotate: '45deg' }], marginRight: 16, marginBottom: -6 },
  hintBody: { flexDirection: 'row', alignItems: 'center', gap: 8, width: 250, backgroundColor: OC.navy, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  hintText: { flexShrink: 1, fontFamily: OF.body, fontSize: 13, color: '#fff', lineHeight: 17 },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 20, marginBottom: 12, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 18, backgroundColor: '#FEF6E4' },
  errorText: { fontFamily: OF.body, fontSize: 13, color: OC.warningText },
  retry: { fontFamily: OF.display, fontSize: 13, color: OC.warningText },
});
