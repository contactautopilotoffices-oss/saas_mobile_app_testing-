'use client';

import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePathname, useRouter, useGlobalSearchParams, useNavigationContainerRef } from 'expo-router';
import { LayoutGrid, Shield, Ticket, Package, ListChecks, Menu, House, ScanLine } from 'lucide-react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { OC, OF, shadowFloat } from '@/components/ops/theme';
import GlobalNavigationDrawer from '@/components/shared/GlobalNavigationDrawer';
import { useAuth } from '@/hooks/useAuth';
import { haptics } from '@/lib/haptics';
import { isRouteAllowedForRole } from '@/utils/roleNavFilter';
import { isOpsHomeRole, isPropertyAdminHome } from '@/hooks/useOpsDashboard';
import OpsBottomNav, { type OpsTab } from '@/components/ops/OpsBottomNav';
import { useOpsNav } from '@/components/ops/OpsPage';

/**
 * Tab-like navigation inside the property Stack, so history never grows from
 * tab taps:
 *  - target already in the stack  -> pop back to it (router.dismiss(n))
 *  - target not in the stack      -> push from a home screen (so Back returns
 *                                    home), otherwise replace the current screen
 *  - target is the current screen -> no-op
 * Route names are the property Stack's: 'index', 'dashboard/index', 'tickets/index', ...
 */
const HOME_ROUTE_NAMES = ['index', 'dashboard/index', 'security/index'];

function findPropertyStack(rootState: any, propertyId: string): { routes: { name: string }[]; index: number } | null {
  let state = rootState;
  // Walk the focused branch until we reach the property/[propertyId] route's nested stack.
  for (let depth = 0; state && depth < 6; depth++) {
    const focused = state.routes?.[state.index ?? state.routes.length - 1];
    if (!focused) return null;
    if (focused.name === 'property/[propertyId]') {
      if (focused.params?.propertyId && focused.params.propertyId !== propertyId) return null;
      const nested = focused.state;
      if (!nested?.routes?.length || nested.type !== 'stack') return null;
      return { routes: nested.routes, index: nested.index ?? nested.routes.length - 1 };
    }
    state = focused.state;
  }
  return null;
}

export default function GlobalBottomNav() {
  const router = useRouter();
  const pathname = usePathname();
  const { propertyId: localPropId } = useGlobalSearchParams<{ propertyId: string }>();
  const insets = useSafeAreaInsets();
  const { membership } = useAuth();
  const navigationRef = useNavigationContainerRef();
  const [showDrawer, setShowDrawer] = useState(false);
  const opsNav = useOpsNav();

  // Safely extract propertyId from pathname to prevent stale layout bugs in Expo Router
  const propertyId = useMemo(() => {
    if (!pathname) return localPropId;
    const parts = pathname.split('/');
    const propIdx = parts.indexOf('property');
    if (propIdx !== -1 && parts.length > propIdx + 1) {
      return parts[propIdx + 1];
    }
    return localPropId;
  }, [pathname, localPropId]);

  const propRole = useMemo(() => {
    const prop = membership?.properties?.find((p: any) => p.id === propertyId);
    return (prop?.role || membership?.org_role || 'staff').toLowerCase().replace(/\s+/g, '_');
  }, [membership, propertyId]);

  const isManager = propRole.includes('manager') || propRole.includes('supervisor') || propRole.includes('admin');
  const isSoftServicesStaff = (propRole.includes('soft_service') || propRole.includes('housekeeping')) && !isManager;
  const isSecurity = propRole.includes('security');
  // Figma 04 MST bar: Home · Tickets · Scan · (Roster: not built yet, Stock meanwhile) · More.
  const isMst = propRole === 'mst';
  // Third slot: soft services get Checklists; others get Stock if their role may open it (utils/roleNavFilter),
  // else Checklists if allowed, else nothing — so the bar never shows a tab that bounces.
  const thirdTab: 'checklist' | 'stock' | null = isSoftServicesStaff
    ? 'checklist'
    : isRouteAllowedForRole('stock', propRole)
      ? 'stock'
      : isRouteAllowedForRole('checklist', propRole)
        ? 'checklist'
        : null;

  // Detect active tab from current pathname
  const activeTab = useMemo(() => {
    if (!pathname) return 'more';
    const p = pathname.toLowerCase();
    if (p.endsWith('/dashboard') || p.endsWith('/security') || p.endsWith('/property/' + propertyId?.toLowerCase()) || p.match(/\/property\/[^\/]+$/)) return 'dashboard';
    if (p.includes('/tickets')) return 'tickets';
    if (p.includes('/checklist/scan')) return 'scan';
    if (p.includes('/checklist')) return 'checklist';
    if (p.includes('/stock')) return 'stock';
    return 'more';
  }, [pathname, propertyId]);

  const navigate = (route: string) => {
    const validPropId = (propertyId && propertyId !== 'undefined' && propertyId !== 'null')
      ? propertyId
      : (membership?.properties?.[0]?.id ?? 'all');
    const href = `/property/${validPropId}/${route}`;
    haptics.select();

    try {
      const stack = findPropertyStack(navigationRef?.getRootState?.(), validPropId);
      if (stack) {
        const names = stack.routes.map((r) => r.name);
        const isHomeTarget = route === 'dashboard' || route === 'security';
        const matches = (n: string) =>
          n === `${route}/index` || n === route || (isHomeTarget && n === 'index');
        const top = stack.routes.length - 1;
        let idx = -1;
        for (let i = top; i >= 0; i--) {
          if (matches(names[i])) { idx = i; break; }
        }
        if (idx === top) return; // already there
        if (idx !== -1) {
          router.dismiss(top - idx); // pop back to the existing tab screen
          return;
        }
        if (HOME_ROUTE_NAMES.includes(names[top])) {
          router.push(href as any); // from home: Back returns home
        } else {
          router.replace(href as any); // sibling tab: swap, don't stack
        }
        return;
      }
    } catch {
      // fall through to a plain navigate
    }
    router.navigate(href as any);
  };

  // Full-screen forms (assets/new, rooms/add-room, rooms/:id/edit…) own the bottom of the screen for
  // their Save button, and ticket detail routes own their bottom bar / chat composer.
  if (/\/(new|create|edit|add-[a-z-]+)\/?$/.test(pathname ?? '')) return null;
  if (/\/tickets\/(?!index\/?$)[^/]+\/?$/.test(pathname ?? '')) return null;

  // Owner 2026-11-20: ops / property-admin users see the SAME bar on every page as on their home
  // (Home · Tickets · Scan · Properties · More). "More" opens the shell's More screen, never the old drawer.
  if (!isSecurity && (isOpsHomeRole(membership) || isPropertyAdminHome(membership))) {
    const pid = propertyId && propertyId !== 'undefined' && propertyId !== 'null' ? propertyId : membership?.properties?.[0]?.id;
    const opsActive: OpsTab = activeTab === 'tickets' ? 'tickets' : /\/checklist/.test(pathname ?? '') ? 'checklists' : 'more';
    const onOps = (t: OpsTab) => {
      haptics.select();
      if (t === 'tickets') return activeTab === 'tickets' && /\/tickets\/?$/.test(pathname ?? '') ? undefined : navigate('tickets');
      if (t === 'scan') return pid ? router.push(`/property/${pid}/checklist/scan` as any) : undefined;
      if (t === 'approvals') return router.push((isPropertyAdminHome(membership) && pid ? `/ops/approvals?propertyId=${pid}` : '/ops/approvals') as any);
      if (t === 'checklists') return router.push((pid ? `/ops/checklists?propertyId=${pid}` : '/ops/checklists') as any);
      opsNav(t);
    };
    return <OpsBottomNav active={opsActive} onPress={onOps} />;
  }

  // Figma 00_05 floating bar (same look as the Ops shell): white pill, active tab in a navy box.
  const items: { key: string; label: string; Icon: any; onPress: () => void; role: 'tab' | 'button' }[] = [
    {
      key: 'dashboard',
      label: isSecurity ? 'Overview' : isMst ? 'Home' : 'Dashboard',
      Icon: isSecurity ? Shield : isMst ? House : LayoutGrid,
      // Ops / property admins have the new home (components/ops/OpsShell at /super-admin); others keep the property dashboard.
      onPress: () => {
        if (!isSecurity && (isOpsHomeRole(membership) || isPropertyAdminHome(membership))) {
          haptics.select();
          if (router.canDismiss()) router.dismissTo('/super-admin' as any);
          else router.replace('/super-admin' as any);
          return;
        }
        navigate(isSecurity ? 'security' : 'dashboard');
      },
      role: 'tab',
    },
    { key: 'tickets', label: 'Tickets', Icon: Ticket, onPress: () => navigate('tickets'), role: 'tab' },
    ...(isMst
      ? [{ key: 'scan', label: 'Scan', Icon: ScanLine, onPress: () => { haptics.select(); router.push(`/property/${propertyId && propertyId !== 'undefined' ? propertyId : membership?.properties?.[0]?.id}/checklist/scan` as any); }, role: 'tab' as const }]
      : []),
    ...(thirdTab === 'checklist'
      ? [{ key: 'checklist', label: 'Checklists', Icon: ListChecks, onPress: () => navigate('checklist'), role: 'tab' as const }]
      : thirdTab === 'stock'
        ? [{ key: 'stock', label: 'Stock', Icon: Package, onPress: () => navigate('stock'), role: 'tab' as const }]
        : []),
    { key: 'more', label: 'More', Icon: Menu, onPress: () => { haptics.tap(); setShowDrawer(true); }, role: 'button' },
  ];

  return (
    <>
      {/* 2026-11-24: the phone's own button strip showed list rows scrolling behind it; a page-coloured
          backdrop under the floating bar keeps that strip clean. */}
      <View pointerEvents="none" style={[styles.backdrop, { height: insets.bottom + 26 }]} />
      <View pointerEvents="box-none" style={[styles.container, { bottom: Math.max(insets.bottom, 10) + 6 }]}>
        <View style={styles.bar}>
          {items.map(({ key, label, Icon, onPress, role }) => {
            const on = activeTab === key;
            return (
              <TouchableOpacity
                key={key}
                style={styles.item}
                accessibilityRole={role}
                accessibilityState={role === 'tab' ? { selected: on } : undefined}
                accessibilityLabel={label}
                onPress={onPress}
                activeOpacity={0.75}
              >
                <Animated.View layout={LinearTransition.springify().damping(18)} style={[styles.iconBox, on && styles.iconBoxOn]}>
                  <Icon size={20} color={on ? OC.navy : NAV_IDLE} strokeWidth={on ? 2.3 : 1.9} />
                </Animated.View>
                <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <GlobalNavigationDrawer
        visible={showDrawer}
        onClose={() => setShowDrawer(false)}
        propertyId={propertyId ?? ''}
      />
    </>
  );
}

/** Icons and labels of the tabs that are not selected, on the dark bar. */
const NAV_IDLE = 'rgba(255,255,255,0.82)';

const styles = StyleSheet.create({
  container: { position: 'absolute', left: 16, right: 16, zIndex: 100 },
  backdrop: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 99, backgroundColor: OC.bg },
  // Owner 2026-11-23: dark teal bar so it stands apart from the light page (same as components/ops/OpsBottomNav).
  bar: { flexDirection: 'row', backgroundColor: OC.navy, borderRadius: 30, paddingVertical: 8, paddingHorizontal: 6, ...shadowFloat },
  item: { flex: 1, alignItems: 'center', minHeight: 44 },
  // Always a background (transparent when idle): adding one on selection dropped the rounded corners on Android.
  iconBox: { width: 46, height: 32, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  iconBoxOn: { backgroundColor: '#FFFFFF' },
  label: { fontFamily: OF.body, fontSize: 11, color: NAV_IDLE, marginTop: 3 },
  labelOn: { color: '#FFFFFF', fontFamily: OF.display },
});
