// @ts-nocheck
'use client';
import React, { useState, useEffect, useMemo } from 'react';
import RouteLoading from '@/components/ui/RouteLoading';
import { useGlobalSearchParams, usePathname, useRouter, Stack } from 'expo-router';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  useWindowDimensions,
  Pressable,
  BackHandler,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
  interpolate,
} from 'react-native-reanimated';
import { haptics } from '@/lib/haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/hooks/useAuth';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/utils/queryKeys';
import { isAwaitingApproval } from '@/types/membership';
import { Colors } from '@/constants/Colors';
import { useTheme } from '@/context';
import {
  checkPropertyAccess,
  getRoleDefaultPath,
  isPropertyPathAllowedForRole,
} from '@/utils/api/mobileApi';
import { filterNavItemsByRole } from '@/utils/roleNavFilter';
import { toast } from '@/lib/toast';
import { CapabilityDomain } from '@/types/rbac';
import {
  LayoutDashboard,
  Ticket,
  Users,
  UserCheck,
  DoorOpen,
  Fuel,
  Zap,
  Droplets,
  Package,
  FileText,
  Settings,
  LogOut,
  ClipboardList,
  Wrench,
  Shield,
  ShoppingBag,
  UtensilsCrossed,
  GitBranch,
  ListChecks,
} from 'lucide-react-native';
import { useShowTasksEntry } from '@/components/tasks/TasksEntryButton';
import SkeletonLoader from '@/components/ui/SkeletonLoader';
import ContentSkeletonLoader from '@/components/dashboard/lovable/ContentSkeletonLoader';
import TicketListItemSkeleton from '@/components/tickets/TicketListItemSkeleton';
import ChecklistSkeleton from '@/components/checklist/ChecklistSkeleton';
import { MaterialIcons } from '@expo/vector-icons';
import { Ionicons } from '@expo/vector-icons';
import { TicketCreateModal } from '../../../components/tickets/TicketCreateModal';
import AnimatedLogo from '@/components/shared/AnimatedLogo';

import SafeBlurView from '@/components/ui/SafeBlurView';
import GlobalBottomNav from '@/components/shared/GlobalBottomNav';
import TenantBottomNav from '@/components/tenant/TenantBottomNav';
import { goToLogin } from '@/lib/goToLogin';

// ---- Layout Constants ----
const SIDEBAR_WIDTH = 288;

// ---- Mobile-only roles (full-screen, no sidebar) ----
// DEPRECATED: All roles now use the unified sidebar layout with capability-based filtering.
const MOBILE_ROLES: string[] = [];

// ---- Roles that render their own full-screen dashboard with internal sidebar ----
// DEPRECATED: All roles now use the unified sidebar layout with capability-based filtering.
const FULL_DASHBOARD_ROLES: string[] = [];

// ---- Full-screen routes for full-dashboard roles (no sidebar) ----
const FULL_SCREEN_ROUTES = [
  'staff', 'soft_service_manager',
  'property_admin', 'lovable-super-admin', 'settings', 'profile', 'tickets', 'index', 'stock',
  'tenant', 'rooms', 'visitors', 'requests', 'checklist', 'checklist/scan',
];

// Sidebar context so child screens can toggle the layout sidebar
export const SidebarToggleContext = React.createContext<(() => void) | null>(null);
export function useSidebarToggle() {
  return React.useContext(SidebarToggleContext);
}

// ---- Property Context ----
export const PropertyContext = React.createContext<{
  propertyName: string;
  propertyRole: string | null;
  propertyCode?: string;
} | null>(null);

export function usePropertyContext() {
  const ctx = React.useContext(PropertyContext);
  if (!ctx) throw new Error('usePropertyContext must be used within PropertyLayout');
  return ctx;
}

// ---- Nav Item Types ----
type NavItem = {
  label: string;
  route: string;
  icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
  /** Informational only — visibility comes from the role table in utils/roleNavFilter.ts. */
  domain?: CapabilityDomain;
};

// ---- Navigation Structure (matches web sidebar) ----
// Items are filtered by the same role → module table the screen guard uses
// (utils/roleNavFilter.ts), so the menu never offers a screen the guard blocks.
// Escalation is admin-only there (web: PropertyAdminDashboard / OrgAdminDashboard only).
const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard',         route: 'dashboard',    icon: LayoutDashboard, domain: 'dashboards' },
  { label: 'Tickets',           route: 'tickets',      icon: Ticket,          domain: 'tickets' },
  { label: 'User Directory',    route: 'users',        icon: Users,           domain: 'users' },
  { label: 'Visitors',          route: 'visitors',     icon: UserCheck,       domain: 'visitors' },
  { label: 'Security',          route: 'security',     icon: Shield,          domain: 'security' },
  { label: 'Meeting Rooms',     route: 'rooms',        icon: DoorOpen,        domain: 'properties' },
  { label: 'Diesel',           route: 'diesel',       icon: Fuel,            domain: 'assets' },
  { label: 'Electricity',       route: 'electricity',  icon: Zap,             domain: 'assets' },
  { label: 'Water',             route: 'water',        icon: Droplets,        domain: 'water' },
  { label: 'Cafeteria',         route: 'cafeteria',    icon: UtensilsCrossed, domain: 'cafeteria' },
  { label: 'Stock / Inventory', route: 'stock',        icon: Package,         domain: 'stock' },
  { label: 'Procurement',       route: 'procurement',  icon: ShoppingBag,     domain: 'procurement' },
  { label: 'SOPs & Checklists', route: 'checklist',    icon: ClipboardList,   domain: 'sop' },
  { label: 'PPM',               route: 'ppm',          icon: Wrench,          domain: 'reports' },
  { label: 'Escalation',        route: 'escalation',   icon: GitBranch },
  { label: 'Reports',           route: 'reports',      icon: FileText,        domain: 'reports' },
  { label: 'Settings',          route: 'settings',     icon: Settings },
];

const NAV_SECTIONS: { label: string; routes: string[] }[] = [
  { label: 'OPERATIONS', routes: ['dashboard', 'tickets', 'users', 'visitors', 'security', 'rooms'] },
  { label: 'UTILITIES',  routes: ['diesel', 'electricity', 'water', 'cafeteria', 'stock', 'procurement', 'checklist', 'ppm', 'escalation', 'reports'] },
];

// ---- Get User Initials ----
function getInitials(name: string): string {
  return (
    name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'U'
  );
}

// ---- Sidebar ----
function getFilteredNavItems(role: string): NavItem[] {
  return filterNavItemsByRole(NAV_ITEMS, role);
}

function Sidebar({
  currentRoute,
  onNewRequest,
  collapsed,
  onToggle,
  role,
  isMobile,
  onNavigate,
  mobileProgress,
}: {
  currentRoute: string;
  onNewRequest: () => void;
  collapsed: boolean;
  onToggle: () => void;
  role: string;
  isMobile: boolean;
  onNavigate: () => void;
  /** 0 = closed, 1 = open. Drives the mobile slide-in on the UI thread. */
  mobileProgress: { value: number };
}) {
  // On mobile the drawer always renders its full content and slides in/out;
  // the icon-only "collapsed" rail is a tablet/desktop-only state.
  const railCollapsed = !isMobile && collapsed;
  const { user, signOut } = useAuth();
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const pathname = usePathname();

  const { theme } = useTheme();
  const router = useRouter();

  const handleNavigate = (route: string) => {
    // Dynamically parse propertyId from the pathname to avoid stale closure issues
    let activePropertyId = propertyId;
    if (pathname) {
      const parts = pathname.split('/');
      const propIdx = parts.indexOf('property');
      if (propIdx !== -1 && parts.length > propIdx + 1) {
        activePropertyId = parts[propIdx + 1];
      }
    }
    
    console.log(`[VERIFICATION LOG] Sidebar Navigating | Route: ${route} | Layout PropertyId: ${propertyId} | Sidebar Parsed PropertyId: ${activePropertyId}`);
    
    if (route.startsWith('/')) {
      if (route === '/new-request') {
        onNewRequest();
      } else {
        if (onNavigate) onNavigate();
        router.push(route as never);
      }
    } else {
      if (onNavigate) onNavigate();
      router.push(`/property/${activePropertyId}/${route}` as never);
    }
  };

  const isDark = theme === 'dark';
  const borderColor = isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#1A2332';
  const textSecondary = isDark ? 'rgba(230,235,238,0.5)' : 'rgba(26,35,50,0.62)';
  const sidebarBg = isDark ? '#0B0B0F' : '#FFFFFF';
  const activeText = isDark ? '#FFFFFF' : '#5A737A';

  // Mobile: fixed width, slides with translateX. Tablet/desktop: width rail as before.
  const currentW = isMobile ? SIDEBAR_WIDTH : (collapsed ? 72 : SIDEBAR_WIDTH);

  const mobileSlideStyle = useAnimatedStyle(() => {
    if (!isMobile) return { transform: [{ translateX: 0 }] };
    return {
      transform: [{ translateX: interpolate(mobileProgress.value, [0, 1], [-SIDEBAR_WIDTH - 2, 0]) }],
    };
  });

  const filteredItems = getFilteredNavItems(role);
  // Task Manager (org-wide, top-level /tasks): shown when GET /api/task-manager/me finds an employee profile.
  const showTasks = useShowTasksEntry();
  const operationsItems = filteredItems.filter((i) => NAV_SECTIONS[0].routes.includes(i.route));
  if (showTasks) {
    const at = operationsItems.findIndex((i) => i.route === 'tickets');
    operationsItems.splice(at === -1 ? 1 : at + 1, 0, { label: 'Tasks', route: '/tasks', icon: ListChecks });
  }
  const hrAt = operationsItems.findIndex((i) => i.route === '/tasks' || i.route === 'tickets');
  operationsItems.splice(hrAt === -1 ? 1 : hrAt + 1, 0, { label: 'HR & Grievance', route: '/hr', icon: UserCheck });
  const utilitiesItems = filteredItems.filter((i) => NAV_SECTIONS[1].routes.includes(i.route));

  const renderNavItem = (item: NavItem) => {
    const isActive =
      currentRoute === item.route ||
      (item.route === 'dashboard' && (currentRoute === 'dashboard' || currentRoute === 'index'));
    const Icon = item.icon;

    if (railCollapsed) {
      return (
        <TouchableOpacity
          key={item.route}
          style={[styles.navItemCollapsed, isActive && styles.navItemCollapsedActive]}
          onPress={() => handleNavigate(item.route)}
          activeOpacity={0.7}
        >
          <View style={styles.navItemIconCentered}>
            <Icon
              size={18}
              color={isActive ? activeText : (isDark ? 'rgba(230,235,238,0.45)' : 'rgba(26,35,50,0.45)')}
              strokeWidth={1.5}
            />
          </View>
        </TouchableOpacity>
      );
    }

    return (
      <TouchableOpacity
        key={item.route}
        style={styles.navItem}
        onPress={() => handleNavigate(item.route)}
        activeOpacity={0.7}
      >
        <View style={styles.navItemInner}>
          <Icon
            size={18}
            color={isActive ? activeText : (isDark ? 'rgba(230,235,238,0.55)' : 'rgba(26,35,50,0.55)')}
            strokeWidth={1.5}
          />
          <Text
            style={[
              styles.navItemLabel,
              { color: isActive ? activeText : (isDark ? 'rgba(230,235,238,0.75)' : 'rgba(26,35,50,0.75)') },
            ]}
          >
            {item.label}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <Animated.View
      style={[styles.sidebar, {
        borderRightColor: borderColor,
        width: currentW,
        left: 0,
        backgroundColor: sidebarBg,
      }, mobileSlideStyle]}
    >
      {/* Header: Logo + close/collapse */}
      <View style={styles.sidebarHeader}>
        {!railCollapsed ? <AnimatedLogo size="lg" /> : <AnimatedLogo size="md" />}
        <TouchableOpacity
          style={[styles.collapseBtn, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)' }]}
          onPress={onToggle}
          activeOpacity={0.7}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={isMobile ? 'Close menu' : (collapsed ? 'Expand menu' : 'Collapse menu')}
        >
          <Ionicons
            name={isMobile ? 'close-outline' : (collapsed ? 'menu-outline' : 'chevron-back-outline')}
            size={isMobile ? 24 : (collapsed ? 20 : 16)}
            color={isDark ? 'rgba(255,255,255,0.5)' : 'rgba(26,35,50,0.55)'}
          />
        </TouchableOpacity>
      </View>

      {/* Navigation */}
      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingVertical: 4, paddingHorizontal: railCollapsed ? 10 : 12 }}
      >
        {/* OPERATIONS */}
        {operationsItems.length > 0 && !railCollapsed && (
          <Text style={[styles.sectionLabel, { color: textSecondary }]}>OPERATIONS</Text>
        )}
        {operationsItems.map(renderNavItem)}

        {/* UTILITIES */}
        {utilitiesItems.length > 0 && !railCollapsed && (
          <Text style={[styles.sectionLabel, { color: textSecondary }]}>UTILITIES</Text>
        )}
        {utilitiesItems.map(renderNavItem)}
      </ScrollView>

      {/* Bottom: Logout only */}
      <View style={[styles.sidebarBottom, { borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)' }]}>
        <TouchableOpacity
          style={styles.logoutRow}
          onPress={async () => {
            await signOut();
            goToLogin();
          }}
          activeOpacity={0.7}
        >
          <LogOut size={16} color="#EF4444" strokeWidth={1.5} />
          {!railCollapsed && <Text style={styles.logoutText}>Logout</Text>}
        </TouchableOpacity>
      </View>
    </Animated.View>
  );
}

// ---- UUID validation helper ----
function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

/** How long an "allowed" property-access decision is reused without re-checking. */
const ACCESS_CHECK_STALE_MS = 5 * 60 * 1000;

const PROPERTY_ADMIN_OR_HIGHER_ROLES = [
  'property_admin', 'admin', 'manager', 'property_manager', 'facility_manager', 'spoc', 'administrator',
  'org_super_admin', 'org_admin', 'owner',
];

/**
 * The layout's access decision from the server response + membership.
 * Unchanged rules from the previous effect, including the membership
 * defense-in-depth fallback when the server check fails (may be RLS).
 * `guardPath` says whether the role path guard applies (it did not for the
 * org-wide 'all' admin fallback).
 */
/** Org-level roles that can open every property in their organisation (web callerAccess ORG_ADMIN_ROLES). */
const ORG_WIDE_ADMIN_ROLES = new Set(['org_super_admin', 'ops_super_admin', 'org_admin', 'super_admin', 'master_admin']);

function decidePropertyAccess(
  data: { authorized: boolean; role?: string | null },
  membership: any,
  propertyId: string
): { authorized: boolean; role: string | null; guardPath: boolean } {
  if (data.authorized) {
    return { authorized: true, role: data.role ?? '', guardPath: true };
  }

  // ---- DEFENSE-IN-DEPTH: checkPropertyAccess failed (may be RLS)
  // Try membership data as the fallback before declaring unauthorized.
  // This is the core fix for the blank-screen bug: when membership loaded
  // after the initial render, propMembership was null, role was "",
  // and isMobileRole was false → admin sidebar with blank Slot.
  const propMembership = membership?.properties?.find((p: any) => p.id === propertyId);
  const membershipRole = propMembership?.role ?? null;

  if (propertyId === 'all') {
    const isPropAdminOrHigher = membership?.properties?.some((p: any) =>
      PROPERTY_ADMIN_OR_HIGHER_ROLES.includes((p.role || '').toLowerCase())
    );
    if (isPropAdminOrHigher) {
      return { authorized: true, role: 'property_admin', guardPath: false };
    }
  }

  if (membershipRole && MOBILE_ROLES.includes(membershipRole)) {
    return { authorized: true, role: membershipRole, guardPath: false };
  }
  if (membershipRole) {
    // Path guard for non-mobile roles
    return { authorized: true, role: membershipRole, guardPath: true };
  }

  return { authorized: false, role: null, guardPath: false };
}

// ---- Property Layout ----
export default function PropertyLayout() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const pathname = usePathname();

  React.useEffect(() => {
    console.log(`[VERIFICATION LOG] PropertyLayout Rendered | Current Route: ${pathname} | Current PropertyId: ${propertyId}`);
  }, [pathname, propertyId]);

  const { user, membership, isLoading: authLoading, signOut } = useAuth();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const { width: windowWidth } = useWindowDimensions();
  const isMobile = windowWidth < 768;

  const [ticketModalVisible, setTicketModalVisible] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(isMobile);

  // Auto-collapse/expand sidebar when screen size changes
  useEffect(() => {
    setSidebarCollapsed(isMobile);
  }, [isMobile]);

  // Mobile sidebar + backdrop animate on the UI thread (translateX + opacity)
  // instead of snapping in/out.
  const sidebarProgress = useSharedValue(sidebarCollapsed ? 0 : 1);
  useEffect(() => {
    sidebarProgress.value = withTiming(sidebarCollapsed ? 0 : 1, {
      duration: sidebarCollapsed ? 200 : 260,
      easing: sidebarCollapsed ? Easing.in(Easing.cubic) : Easing.out(Easing.cubic),
    });
  }, [sidebarCollapsed, sidebarProgress]);
  const backdropAnimStyle = useAnimatedStyle(() => ({ opacity: sidebarProgress.value }));
  const toggleSidebar = React.useCallback(() => setSidebarCollapsed((c) => !c), []);

  // Any navigation closes the mobile sidebar (so it never stays "open" behind a
  // full-screen route and swallows Android back).
  useEffect(() => {
    if (isMobile) setSidebarCollapsed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Android back closes the open mobile sidebar first.
  const mobileSidebarOpen = isMobile && !sidebarCollapsed;
  useEffect(() => {
    if (!mobileSidebarOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSidebarCollapsed(true);
      return true;
    });
    return () => sub.remove();
  }, [mobileSidebarOpen]);

  // Native stack for everything inside the property: push/pop animate and iOS
  // edge-swipe-back works (was <Slot/>: instant swaps, no swipe-back).
  // fullScreenGestureEnabled stays off: full-width back swipes would fight the
  // horizontal gestures inside screens (swipe cards, pagers).
  const stackScreenOptions = useMemo(
    () => ({
      headerShown: false,
      animation: 'slide_from_right' as const,
      gestureEnabled: true,
      fullScreenGestureEnabled: false,
      contentStyle: { backgroundColor: colors.background },
    }),
    [colors.background]
  );

  // ---- Access check via web API (mirrors GET /api/auth/property-access) ----
  // Previously an effect with `pathname` in its deps re-ran the network check on
  // EVERY navigation inside the property, and on every new membership object.
  // It is now a cached query keyed on user + property (+ the user's membership
  // role for it), so:
  //  - navigation inside a property costs no network call (the role path guard
  //    below re-runs on pathname, locally);
  //  - a cold start paints from the persisted "allowed" decision while the check
  //    revalidates in the background, and a background "denied" replaces it;
  //  - a denial is never trusted from cache (staleTime 0, never persisted).

  // Torn State Synchronization Guard: parse propertyId from pathname to detect
  // Expo Router transitions where the search param lags the path.
  const pathParts = pathname.split('/').filter(Boolean);
  const pathPropertyId = pathParts[0] === 'property' ? pathParts[1] : null;
  const isTornState =
    !!pathPropertyId && propertyId !== 'all' && pathPropertyId !== 'all' && pathPropertyId !== propertyId;

  const awaitingApproval = isAwaitingApproval(membership);
  const isValidPropertyId = !!propertyId && (isUuid(propertyId) || propertyId === 'all');

  const propMembershipForCheck = membership?.properties?.find((p) => p.id === propertyId);
  const membershipFingerprint = `${membership?.org_role ?? ''}|${propMembershipForCheck?.role ?? 'none'}`;

  const accessEnabled =
    !authLoading && !!user && !!membership && !awaitingApproval && isValidPropertyId;

  const accessQuery = useQuery({
    queryKey: queryKeys.property.access(user?.id ?? '', propertyId ?? '', membershipFingerprint),
    // Pass user from AuthContext so checkPropertyAccess doesn't need to re-hydrate
    // the session — the AuthContext client has it; the mobileApi singleton may not.
    queryFn: () => checkPropertyAccess(propertyId, user),
    enabled: accessEnabled,
    // Trust an "allowed" for 5 minutes; always re-check a "denied".
    staleTime: (query) => (query.state.data?.authorized ? ACCESS_CHECK_STALE_MS : 0),
    retry: 0, // checkPropertyAccess never throws; network failures come back as denied
    refetchOnMount: true,
  });

  const accessData = accessEnabled ? accessQuery.data : undefined;

  // Same decision rules as before, now derived instead of stored.
  const accessDecision = useMemo(() => {
    if (accessEnabled && accessQuery.isError) {
      return { authorized: false, role: null, guardPath: false };
    }
    if (!accessData) return null;
    return decidePropertyAccess(accessData, membership, propertyId);
  }, [accessEnabled, accessQuery.isError, accessData, membership, propertyId]);

  let accessState: { authorized: boolean | null; role: string | null; checking: boolean };
  if (!authLoading && user && !awaitingApproval && !isValidPropertyId) {
    accessState = { authorized: false, role: null, checking: false };
  } else if (accessDecision) {
    accessState = {
      authorized: accessDecision.authorized,
      role: accessDecision.role,
      // Keep the gate up while a cached/previous denial is being re-checked.
      checking: !accessDecision.authorized && accessQuery.isFetching,
    };
  } else if (accessEnabled && ORG_WIDE_ADMIN_ROLES.has(String(membership?.org_role ?? '').toLowerCase())) {
    // Speed pass 2026-11-24: an org-wide admin may open every property of the org, so the module mounts at once
    // and the access check runs in the background (it was one full round trip before every module screen).
    // Every API call is still checked on the server, and a denial from the check closes the gate as before.
    accessState = { authorized: true, role: null, checking: false };
  } else {
    accessState = { authorized: null, role: null, checking: true };
  }

  // ---- Redirects that do not need the access check ----
  useEffect(() => {
    if (isTornState || authLoading) return;
    if (!user) {
      goToLogin();
      return;
    }
    // USER APPROVAL GATE (web property layout 1.5): a non-master-admin who is not approved
    // goes to the waiting room instead of into the workspace.
    if (awaitingApproval) {
      router.replace('/waiting-approval');
    }
  }, [isTornState, authLoading, user, awaitingApproval, router]);

  // ---- Role path guard — local, no network ----
  // The property home matches exactly; any module screen must be in the role's
  // module list (utils/roleNavFilter.ts — same table as the sidebar). Unknown
  // modules and unmapped roles fail open. Blocked → role's home + toast.
  const decidedRole = accessDecision?.authorized ? accessDecision.role : null;
  const guardPath = !!accessDecision?.authorized && accessDecision.guardPath;
  const pathBlocked =
    !isTornState && guardPath && decidedRole !== null && !!propertyId &&
    !MOBILE_ROLES.includes(decidedRole) &&
    !isPropertyPathAllowedForRole(pathname, decidedRole, propertyId);
  useEffect(() => {
    if (!pathBlocked || decidedRole === null || !propertyId) return;
    const defaultPath = getRoleDefaultPath(decidedRole, propertyId);
    console.log(`[PropertyLayout] Path not allowed for role ${decidedRole} — redirecting to: ${defaultPath}`);
    toast.warning("You don't have access to that screen");
    router.replace(defaultPath as never);
    // pathname: re-run on blocked → blocked navigations too.
  }, [pathBlocked, pathname, decidedRole, propertyId, router]);

  const propertyInfo = useMemo(() => {
    if (!membership?.properties)
      return { propertyName: '', propertyRole: null, propertyCode: undefined };
    const prop = membership.properties.find((p) => p.id === propertyId);
    return {
      propertyName: prop?.name ?? '',
      propertyRole: prop?.role ?? null,
      propertyCode: prop?.code,
    };
  }, [membership, propertyId]);

  const currentRoute = useMemo(() => {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length === 2 && parts[0] === 'property') return 'index';
    return parts[parts.length - 1] ?? 'index';
  }, [pathname]);

  const isFullScreen = useMemo(() => {
    if (FULL_SCREEN_ROUTES.includes(currentRoute)) return true;
    
    const parts = pathname.split('/').filter(Boolean);
    const ticketsIdx = parts.indexOf('tickets');
    if (ticketsIdx !== -1 && ticketsIdx === parts.length - 2) {
      return true;
    }
    
    return false;
  }, [currentRoute, pathname]);

  if (authLoading || accessState.checking || (user && !membership)) {
    if (currentRoute === 'index' || currentRoute === 'dashboard') {
      return (
        <RouteLoading>
          {/* No bar while signed out / membership unknown: it fell back to the wrong role's bar (2026-11-24). */}
          {user && membership ? <GlobalBottomNav /> : null}
        </RouteLoading>
      );
    }
    
    if (currentRoute === 'tickets') {
      return (
        <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top + 60 }}>
          {[1, 2, 3, 4, 5].map((i) => (
            <TicketListItemSkeleton key={i} />
          ))}
          <GlobalBottomNav />
        </View>
      );
    }

    if (currentRoute === 'checklist') {
      return (
        <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top + 60 }}>
          <ChecklistSkeleton />
          <GlobalBottomNav />
        </View>
      );
    }

    return (
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top + 60 }}>
        <SkeletonLoader type="list" count={5} />
        <GlobalBottomNav />
      </View>
    );
  }

  if (!user) {
    return null;
  }

  const propMembership = membership?.properties?.find((p) => p.id === propertyId);
  const membershipRole = propMembership?.role ?? null;

  let role = accessState.authorized === true
    ? (accessState.role ?? membershipRole ?? '')
    : (membershipRole ?? '');

  if (propertyId === 'all' && accessState.authorized) {
    role = 'property_admin';
  }

  if (!role && accessState.authorized === false) {
    const canSwitchProperty = (membership?.properties?.length ?? 0) > 0;
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background, padding: 24, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }}>
        <View style={styles.errorIcon}>
          <Ionicons name="lock-closed-outline" size={28} color="#EF4444" />
        </View>
        <Text style={[styles.errorTitle, { color: colors.textPrimary }]}>Access Denied</Text>
        <Text style={[styles.errorMessage, { color: colors.textSecondary }]}>
          You don't have permission to access this property. Contact your administrator.
        </Text>
        <View style={styles.deniedActions}>
          <TouchableOpacity
            style={[styles.deniedPrimaryBtn, { backgroundColor: colors.primaryFill }]}
            onPress={() => {
              haptics.tap();
              if (router.canGoBack()) router.back();
              else router.replace('/' as never);
            }}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            activeOpacity={0.8}
          >
            <Text style={styles.deniedPrimaryText}>Go back</Text>
          </TouchableOpacity>
          {canSwitchProperty && (
            <TouchableOpacity
              style={[styles.deniedSecondaryBtn, { borderColor: colors.border }]}
              onPress={() => {
                haptics.tap();
                router.replace('/property-selection' as never);
              }}
              accessibilityRole="button"
              accessibilityLabel="Switch property"
              activeOpacity={0.8}
            >
              <Text style={[styles.deniedSecondaryText, { color: colors.textPrimary }]}>Switch property</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.deniedLinkBtn}
            onPress={async () => {
              haptics.tap();
              try { await signOut(); } finally { goToLogin(); }
            }}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
            hitSlop={8}
          >
            <Text style={styles.deniedLinkText}>Sign out</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const isTenantRoute = pathname?.includes('/tenant');
  const showTenantNav = role === 'tenant' || role === 'super_tenant' || isTenantRoute;

  // ONE stable tree for both modes: the Stack must stay mounted at the same
  // position when moving between full-screen and sidebar routes (e.g. dashboard
  // -> tickets), otherwise its history and push animations would be lost.
  const showSidebar = !isFullScreen;
  const membershipRoleForModal =
    membershipRole === 'org_super_admin' ? 'super_admin'
    : membershipRole === 'property_admin' ? 'admin'
    : (membershipRole === 'tenant' || membershipRole === 'super_tenant' || membershipRole === 'client') ? 'tenant'
    : 'staff';

  return (
    <PropertyContext.Provider value={propertyInfo}>
      <SidebarToggleContext.Provider value={showSidebar ? toggleSidebar : null}>
        <View style={showSidebar ? styles.container : { flex: 1, backgroundColor: colors.background }}>
          {/* Content: children render in a native Stack (push/pop animations, swipe-back) */}
          <View style={[styles.contentArea, {
            backgroundColor: colors.background,
            marginLeft: showSidebar && !isMobile ? (sidebarCollapsed ? 72 : SIDEBAR_WIDTH) : 0,
          }]}>
            <Stack screenOptions={stackScreenOptions} />
          </View>

          {/* Mobile backdrop when sidebar expanded (fades with the slide) */}
          {showSidebar && isMobile && (
            <Animated.View
              style={[styles.mobileBackdrop, backdropAnimStyle]}
              pointerEvents={sidebarCollapsed ? 'none' : 'auto'}
            >
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={() => setSidebarCollapsed(true)}
                accessibilityRole="button"
                accessibilityLabel="Close menu"
              />
            </Animated.View>
          )}

          {/* Persistent Sidebar */}
          {showSidebar && (
            <Sidebar
              currentRoute={currentRoute}
              onNewRequest={() => setTicketModalVisible(true)}
              collapsed={sidebarCollapsed}
              onToggle={toggleSidebar}
              role={role}
              isMobile={isMobile}
              onNavigate={() => setSidebarCollapsed(true)}
              mobileProgress={sidebarProgress}
            />
          )}

          {/* New Request: ticket modal with AI classification */}
          {showSidebar && (
            <TicketCreateModal
              isOpen={ticketModalVisible}
              onClose={() => setTicketModalVisible(false)}
              propertyId={propertyId ?? ''}
              organizationId={membership?.org_id ?? ''}
              role={membershipRoleForModal}
            />
          )}
          {showTenantNav ? <TenantBottomNav /> : <GlobalBottomNav />}
        </View>
      </SidebarToggleContext.Provider>
    </PropertyContext.Provider>
  );
}

// ---- Styles ----
const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'row',
  },
  mobileBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    zIndex: 2,
  },
  sidebar: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    width: SIDEBAR_WIDTH,
    borderRightWidth: 1,
    zIndex: 3,
    overflow: 'hidden',
  },
  contentArea: {
    flex: 1,
    zIndex: 1,
  },
  sidebarHeader: {
    paddingTop: 16,
    paddingHorizontal: 14,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  collapseBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  sectionLabel: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 10,
    letterSpacing: 1.5,
    marginBottom: 6,
    marginTop: 20,
    marginLeft: 4,
  },
  navItem: {
    marginVertical: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  navItemCollapsed: {
    marginVertical: 2,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  navItemCollapsedActive: {
    backgroundColor: 'rgba(112,143,150,0.12)',
  },
  navItemInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  navItemIconCentered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  navItemLabel: {
    fontFamily: 'Urbanist-Medium',
    fontSize: 14,
    letterSpacing: 0.1,
  },
  sidebarBottom: {
    borderTopWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 24,
  },

  logoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 4,
  },
  logoutText: {
    fontFamily: 'Urbanist-Medium',
    fontSize: 14,
    color: '#EF4444',
  },
  // Access denied styles
  errorIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  errorTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 22,
    marginBottom: 8,
    textAlign: 'center',
  },
  errorMessage: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 320,
  },
  deniedActions: {
    marginTop: 28,
    width: '100%',
    maxWidth: 320,
    gap: 12,
    alignItems: 'stretch',
  },
  deniedPrimaryBtn: {
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deniedPrimaryText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  deniedSecondaryBtn: {
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deniedSecondaryText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
  },
  deniedLinkBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deniedLinkText: {
    color: '#EF4444',
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
});
