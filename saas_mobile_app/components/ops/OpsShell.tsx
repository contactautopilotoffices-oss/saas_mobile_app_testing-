/** Ops Super Admin app shell: Home · Tickets · Scan · Properties · More (Figma 00_05 / 02_01). */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { useStartupDone } from '@/lib/startup';
import { useOpsDetail } from '@/hooks/useOpsDetail';
import { getUnreadCount } from '@/services/notificationService';
import { toast } from '@/lib/toast';
import OpsHome from './OpsHome';
import OpsBottomNav, { OpsTab } from './OpsBottomNav';
import { OpsPropertiesTab, OpsMoreTab } from './OpsTabs';
import OpsTicketsScreen from '@/app/ops/tickets';
import { EmbeddedTicketsList } from '@/app/property/[propertyId]/tickets';
import { OC } from './theme';
import { useOpsProperties, useOpsDashboard, useOpsScopeKind, isPropertyAdminHome } from '@/hooks/useOpsDashboard';
import type { Period } from './types';

const TABS: OpsTab[] = ['home', 'tickets', 'properties', 'more'];

export default function OpsShell() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; at?: string; property?: string }>();
  const { user, membership } = useAuth();
  const startupReady = useStartupDone(1000);
  // The property admin's ticket list is built in the background a little after start-up.
  const ticketsWarm = useStartupDone(2500);
  const [tab, setTab] = useState<OpsTab>('home');
  // Tabs opened at least once stay mounted (see the render below).
  const [seen, setSeen] = useState<Set<OpsTab>>(() => new Set<OpsTab>(['home']));
  useEffect(() => {
    setSeen((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
  }, [tab]);
  const insets = useSafeAreaInsets();
  const [period, setPeriod] = useState<Period>('today');

  const properties = useOpsProperties();
  // Property admin (Figma 03): the server's scope decides; the membership is the fallback while it loads.
  const scopeKind = useOpsScopeKind();
  const propertyMode = scopeKind ? scopeKind === 'property' : isPropertyAdminHome(membership);
  // Pick the property on the first render (the list is already in the start-up cache), so the home
  // reads its cached numbers at once instead of after an extra full render (start-up audit 2026-11-22).
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(() =>
    propertyMode && properties.length ? properties[0].id : null,
  );
  // A property admin always works on one property (never "All").
  useEffect(() => {
    if (!propertyMode || !properties.length) return;
    if (!selectedPropertyId || !properties.some((p) => p.id === selectedPropertyId)) setSelectedPropertyId(properties[0].id);
  }, [propertyMode, properties, selectedPropertyId]);
  const dash = useOpsDashboard({ propertyId: selectedPropertyId, period, properties, waitForProperty: propertyMode });
  // The Approvals count on the bar: same data as the Approvals page, loaded a little after start-up.
  const approvals = useOpsDetail('approvals', { propertyId: propertyMode ? selectedPropertyId : null, enabled: ticketsWarm && (!propertyMode || !!selectedPropertyId) });
  const targetPid = selectedPropertyId ?? properties[0]?.id;
  const isOrgSuperAdmin = String(membership?.org_role || '').toLowerCase().includes('org_super_admin');

  // Drill-down screens switch tabs by returning here with ?tab=<tab> (components/ops/OpsPage useOpsNav).
  useEffect(() => {
    const t = params.tab as OpsTab | undefined;
    if (t === 'scan') openScan();
    else if (t && TABS.includes(t)) setTab(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.tab, params.at]);

  // /property/<id>/dashboard sends admins here with ?property=<id> (owner 2026-11-22: the old
  // "Property Overview" screen is replaced by this home), so open Home on that property.
  const appliedPropertyParam = useRef<string | null>(null);
  useEffect(() => {
    const pid = params.property;
    const key = `${pid}|${params.at ?? ''}`;
    if (!pid || appliedPropertyParam.current === key || !properties.some((p) => p.id === pid)) return;
    appliedPropertyParam.current = key; // once per link, so it never pins the user to Home
    setSelectedPropertyId(pid);
    setTab('home');
  }, [params.property, params.at, properties]);

  const openProperty = (pid: string) => {
    setSelectedPropertyId(pid);
    setTab('home');
  };

  const { data: unread = 0 } = useQuery({
    queryKey: ['ops', 'unread', user?.id],
    // The bell count can wait until the home is showing (speed work 2026-11-23); a cached count shows meanwhile.
    enabled: !!user?.id && startupReady,
    staleTime: 60_000,
    queryFn: async () => (await getUnreadCount(user!.id)).count ?? 0,
  });

  function openScan() {
    // The app's scan flow (checklist QR → run the checklist) lives under a property.
    if (!targetPid) return toast.warning('No property', 'You need a property to scan a checklist.');
    router.push(`/property/${targetPid}/checklist/scan` as any);
  }

  // Android back on Tickets / Properties / More returns to Home first (it used to leave the app).
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (tab !== 'home') {
          setTab('home');
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [tab]),
  );

  const onTab = (t: OpsTab) => {
    if (t === 'scan') return openScan();
    // Owner 2026-11-20: a property admin's Tickets tab opens the ticket list itself
    // (the analytics overview stays one tap away from the home Tickets card → View all).
    // (2026-11-23: it is now a kept-alive tab of this shell, so Home <-> Tickets switches at once.)
    if (t === 'tickets') (globalThis as any).__tabTapAt = Date.now(); // dev timing: tap -> tickets shown
    // Approvals and Checklists are pages of their own (the bar shows them for the right roles).
    if (t === 'approvals') return router.push((propertyMode && targetPid ? `/ops/approvals?propertyId=${targetPid}` : '/ops/approvals') as any);
    if (t === 'checklists') return router.push((targetPid ? `/ops/checklists?propertyId=${targetPid}` : '/ops/checklists') as any);
    setTab(t);
  };

  // Switching tabs must not re-render the tab pages: the same elements are reused unless their own data
  // changes (a tab switch used to rebuild the home and the ticket list, ~0.4 s each on a dev build).
  const openNotifications = useCallback(() => router.push('/ops/notifications' as any), [router]);
  const backToHome = useCallback(() => setTab('home'), []);
  const homeEl = useMemo(
    () => (
      <OpsHome
        selectedPropertyId={selectedPropertyId}
        onSelectProperty={setSelectedPropertyId}
        onOpenNotifications={openNotifications}
        unread={unread}
        properties={properties}
        dash={dash}
        period={period}
        setPeriod={setPeriod}
        mode={propertyMode ? 'property' : 'org'}
      />
    ),
    // dash is a new object each render; its parts are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedPropertyId, openNotifications, unread, properties, dash.data, dash.isLoading, dash.isRefetching, dash.error, period, propertyMode],
  );
  const ticketsEl = useMemo(
    () => (selectedPropertyId ? <EmbeddedTicketsList key={selectedPropertyId} propertyId={selectedPropertyId} onBack={backToHome} /> : null),
    [selectedPropertyId, backToHome],
  );

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      {/* Home stays alive behind the other tabs (coming back used to rebuild the whole home). */}
      <TabLayer active={tab === 'home'}>{homeEl}</TabLayer>
      {/* Property admins: the ticket list itself, built shortly after start-up and kept alive. */}
      {propertyMode && selectedPropertyId && (ticketsWarm || tab === 'tickets') ? (
        <TabLayer active={tab === 'tickets'}>{ticketsEl}</TabLayer>
      ) : null}
      {/* Speed pass 2026-11-24: these tabs were rebuilt (and refetched) on every switch (~2 s on a busy phone). Once
          opened they now stay alive behind the others, like Home. None of them handles the hardware back button. */}
      {!propertyMode && (seen.has('tickets') || tab === 'tickets') ? (
        <TabLayer active={tab === 'tickets'}><OpsTicketsScreen embedded propertyIdOverride={null} /></TabLayer>
      ) : null}
      {seen.has('properties') || tab === 'properties' ? (
        <TabLayer active={tab === 'properties'}>
          <OpsPropertiesTab tickets={dash.data.tickets} properties={properties} onRefresh={dash.refetch} refreshing={dash.isRefetching} onOpenProperty={openProperty} />
        </TabLayer>
      ) : null}
      {seen.has('more') || tab === 'more' ? (
        <TabLayer active={tab === 'more'}><OpsMoreTab
            propertyId={targetPid}
            isOrgSuperAdmin={isOrgSuperAdmin}
            propertyMode={propertyMode}
            // On "All": ask which property before a property module (it silently opened the first one, 2026-11-24).
            chooseFrom={!propertyMode && !selectedPropertyId ? properties : undefined}
            openCounts={dash.data?.tickets?.byProperty}
          /></TabLayer>
      ) : null}

      {/* Page-coloured strip behind the phone's status bar: scrolled content no longer runs under the clock (2026-11-24). */}
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: OC.bg, zIndex: 50, elevation: 20 }} />
      <OpsBottomNav active={tab} onPress={onTab} approvalsCount={approvals.data?.items?.length} />
    </View>
  );
}

/** A tab page that stays mounted: hidden tabs are invisible and untouchable but keep their state and layout. */
function TabLayer({ active, children }: { active: boolean; children: React.ReactNode }) {
  return (
    <View
      style={[StyleSheet.absoluteFill, !active && { opacity: 0 }]}
      pointerEvents={active ? 'auto' : 'none'}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!active}
    >
      {children}
    </View>
  );
}
