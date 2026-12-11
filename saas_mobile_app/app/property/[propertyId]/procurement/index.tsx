// @ts-nocheck
'use client';
import { LightThemeScope } from '@/context/ThemeContext';
/**
 * Procurement module — mirrors web ProcurementModule.tsx (tabs + role checks) and the
 * procurement-role ProcurementDashboard (Vendor Requests, all-property overview).
 *
 * Finance tabs (web ProcurementModule): Tasks (opens the Task Manager board for the Procurement
 * department, = web ProcurementTasksTab departmentName="Procurement"), Payment Tracker (FinanceOverview
 * + AccountsDashboard), Invoice Control and PO Generator (Beta), with web's visibility rules
 * (canViewPaymentTracker / canManageCatalogAndPricing || org_admin).
 *
 * Not built here (out of scope): Vendor Discovery (AI agent), Meetings, Mailbox; the legacy
 * Property Budgets / Site Pricing tabs (hidden on web: SHOW_LEGACY_PER_PROPERTY_CONTROLS).
 */
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, LayoutChangeEvent } from 'react-native';
import { useGlobalSearchParams, router } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import IconButton from '@/components/ui/IconButton';
import PressableScale from '@/components/ui/PressableScale';
import Skeleton from '@/components/ui/Skeleton';
import { LoadingState, EmptyState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import * as haptics from '@/lib/haptics';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { procurementService, MaterialRequest, ProcurementActivityLog } from '@/services/procurementService';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { useTheme } from '@/context';
import { toneText } from '@/components/procurement/CatalogUi';
import { useAuth } from '@/hooks/useAuth';
import ProcurementOrdersTab from '@/components/procurement/ProcurementOrdersTab';
import VendorRequestsTab from '@/components/procurement/VendorRequestsTab';
import RequisitionsTab from '@/components/procurement/RequisitionsTab';
import CatalogManagerTab from '@/components/procurement/CatalogManagerTab';
import FeedbackTab from '@/components/procurement/FeedbackTab';
import ProcurementSettingsTab from '@/components/procurement/ProcurementSettingsTab';
import PaymentTrackerTab from '@/components/procurement/finance/tracker/PaymentTrackerTab';
import InvoiceControl from '@/components/procurement/finance/invoices/InvoiceControl';
import PoGeneratorTab from '@/components/procurement/finance/poGenerator/PoGeneratorTab';
import { Btn } from '@/components/procurement/CatalogUi';

// Statuses still waiting on procurement / approval (everything before ordered/delivered,
// and not rejected/cancelled).
const PENDING_STATUSES = new Set(['pending', 'pending_quotation', 'pending_approval', 'negotiating', 'quoted', 'approved']);

const EMPTY_REQUESTS: MaterialRequest[] = [];
const EMPTY_LOGS: ProcurementActivityLog[] = [];

type Tab =
  | 'overview' | 'orders' | 'tasks' | 'payment-tracker' | 'invoices' | 'vendor' | 'requisitions'
  | 'feedback' | 'items' | 'po-generator' | 'history' | 'settings';

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function ProcurementDashboardRoute() {
  return (
    <LightThemeScope>
      <ProcurementDashboard />
    </LightThemeScope>
  );
}

function ProcurementDashboard() {
  const { propertyId, tab: tabParam } = useGlobalSearchParams<{ propertyId: string; tab?: string }>();
  const { theme, colors } = useTheme();
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();
  const { membership, user } = useAuth();

  // ---- Roles: same hierarchy as web ProcurementModule.tsx (~93-104) --------------------
  const roles = useMemo(() => {
    const props = membership?.properties || [];
    const hasPropertyAdminMembership = Boolean(
      props.some(p => p.role === 'property_admin' || p.role === 'property_manager')
    );
    const orgRole = String(membership?.org_role || '').toLowerCase();
    const propRole = String(props.find(p => p.id === propertyId)?.role || '').toLowerCase();
    const userRole = String(
      membership?.org_role || (user?.user_metadata?.role as string) || (hasPropertyAdminMembership ? 'property_admin' : '')
    ).toLowerCase();
    const isMasterAdmin = Boolean(membership?.is_master_admin || userRole === 'master_admin');
    const isSuperAdmin = isMasterAdmin || userRole === 'org_super_admin' || userRole === 'owner';
    const isProcurementUser =
      isSuperAdmin || userRole.includes('procurement') || userRole === 'org_admin' || propRole.includes('procurement');
    const canManageCatalogAndPricing = isSuperAdmin || isProcurementUser;
    // Web ProcurementModule: the unified Payment Tracker + Invoice Control (accounts, procurement,
    // ops_super_admin view-only); PO Generator for catalog managers and org_admin. The server
    // enforces the real access (lib/accounts/access.ts) regardless.
    const canViewPaymentTracker = isProcurementUser || userRole === 'ops_super_admin' || userRole === 'accounts';
    const canUsePoGenerator = canManageCatalogAndPricing || userRole === 'org_admin';

    // Server rules for the order workflow (requests/[id] DELETE, comparatives POST).
    const isOrgSuperAdmin = isMasterAdmin || ['org_super_admin', 'master_admin'].includes(orgRole);
    const isHOAdmin = isOrgSuperAdmin || orgRole === 'procurement';
    // Web canMarkDelivered: site team or admin, but not a pure procurement user.
    const siteRole = [orgRole, propRole].find(r =>
      ['org_super_admin', 'master_admin', 'org_admin', 'property_admin', 'staff', 'mst'].includes(r)
    );
    const isPureProcurement =
      (orgRole.includes('procurement') || propRole.includes('procurement')) &&
      !['org_super_admin', 'master_admin', 'org_admin', 'property_admin'].some(r => r === orgRole || r === propRole);
    const canMarkDelivered = (Boolean(siteRole) || isMasterAdmin) && !isPureProcurement;

    // Web MonthlyRequisitionsTab gets userRole = 'property_admin' when the user has a
    // property-admin membership, otherwise the org role.
    const reqRole = hasPropertyAdminMembership ? 'property_admin' : userRole || 'property_admin';
    const requisitionRoles = {
      isPropertyAdmin: reqRole.includes('property_admin') || reqRole.includes('property_manager') || hasPropertyAdminMembership,
      isProcurementRole:
        reqRole.includes('procurement') || ['org_super_admin', 'ops_super_admin', 'master_admin'].includes(reqRole) || isMasterAdmin,
      isSuperAdmin: ['org_super_admin', 'ops_super_admin', 'master_admin'].includes(reqRole) || isMasterAdmin,
      isOpsSuperAdmin: reqRole === 'ops_super_admin',
    };

    return {
      isSuperAdmin,
      isProcurementUser,
      canManageCatalogAndPricing,
      canViewPaymentTracker,
      canUsePoGenerator,
      // HO view (web GET HO path): org_super_admin / master_admin / procurement
      canSeeAllProperties: isHOAdmin,
      orders: { isProcurementUser, isSuperAdmin: isOrgSuperAdmin, isHOAdmin, canMarkDelivered },
      requisitionRoles,
    };
  }, [membership, propertyId, user]);

  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [scope, setScope] = useState<'property' | 'all'>('property');
  // Tabs stay mounted once visited (hidden with display:none), so switching back does not
  // remount + refetch; a tab is only mounted the first time it is opened.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>(['overview']));
  useEffect(() => {
    setVisited(prev => (prev.has(activeTab) ? prev : new Set(prev).add(activeTab)));
  }, [activeTab]);

  // Cached per property / scope / org (under the 'procurement' root that
  // invalidations.procurement(propertyId) clears): a revisit paints the last list at once
  // and refreshes it in the background. Two queries, so one failing source never blanks
  // the other; a failed refresh keeps the last good data, as before.
  const hasPropertyId = !!propertyId && propertyId !== 'undefined';
  const pidKey = String(propertyId || '');
  const orgIdForAll = membership?.org_id || '';
  const requestsQuery = useQuery<MaterialRequest[]>({
    queryKey: ['procurement', pidKey, 'requests', scope, scope === 'all' ? orgIdForAll : ''],
    queryFn: () =>
      scope === 'all'
        ? procurementService.fetchRequests('all', orgIdForAll || undefined)
        : procurementService.fetchRequests(pidKey),
    enabled: hasPropertyId,
    staleTime: 60_000,
    // Switching scope keeps the current list on screen until the new one arrives.
    placeholderData: keepPreviousData,
  });
  const logsQuery = useQuery<ProcurementActivityLog[]>({
    queryKey: ['procurement', pidKey, 'logs'],
    queryFn: () => procurementService.fetchLogs(pidKey),
    enabled: hasPropertyId,
    staleTime: 60_000,
  });

  const requests = requestsQuery.data ?? EMPTY_REQUESTS;
  const logs = logsQuery.data ?? EMPTY_LOGS;
  // Placeholder only while there is no request list at all (first load). Logs never hold the
  // list, and a scope switch keeps the last list on screen until the new one arrives;
  // background refreshes of cached data (incl. the refetch after a save) stay silent.
  const loading = requestsQuery.isLoading;

  useEffect(() => {
    if (requestsQuery.error) console.error(requestsQuery.error);
  }, [requestsQuery.error]);
  useEffect(() => {
    if (logsQuery.error) console.error(logsQuery.error);
  }, [logsQuery.error]);

  const organizationId = membership?.org_id || requests[0]?.organization_id || '';

  const refetchRequests = requestsQuery.refetch;
  const refetchLogs = logsQuery.refetch;
  // The orders tab's onChanged (silent) and, via usePullToRefresh, the refresh button and pulls.
  const fetchData = useCallback(async () => {
    if (!hasPropertyId) return;
    await Promise.all([refetchRequests(), refetchLogs()]);
  }, [hasPropertyId, refetchRequests, refetchLogs]);
  const { refreshing, onRefresh } = usePullToRefresh(fetchData);

  const goBack = useModuleBack();

  // Animated underline under the active tab (UI thread).
  const tabLayouts = useRef<Record<string, { x: number; width: number }>>({});
  const underlineX = useSharedValue(0);
  const underlineW = useSharedValue(0);
  const tabScrollRef = useRef<ScrollView>(null);
  const moveUnderline = useCallback(
    (id: string, animate: boolean) => {
      const l = tabLayouts.current[id];
      if (!l) return;
      const cfg = { duration: 240, easing: Easing.out(Easing.cubic) };
      underlineX.value = animate ? withTiming(l.x, cfg) : l.x;
      underlineW.value = animate ? withTiming(l.width, cfg) : l.width;
      tabScrollRef.current?.scrollTo({ x: Math.max(0, l.x - 40), animated: animate });
    },
    [underlineX, underlineW]
  );
  useEffect(() => {
    moveUnderline(activeTab, true);
  }, [activeTab, moveUnderline]);
  const underlineStyle = useAnimatedStyle(() => ({
    width: underlineW.value,
    transform: [{ translateX: underlineX.value }],
  }));
  const onTabLayout = (id: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    tabLayouts.current[id] = { x, width };
    if (id === activeTab) moveUnderline(id, false);
  };
  const selectTab = (id: Tab) => {
    if (id === activeTab) return;
    haptics.select();
    setActiveTab(id);
  };

  // Deep links: /procurement?tab=orders (notifications), monthly-requisitions, etc.
  useEffect(() => {
    const t = String(tabParam || '');
    const map: Record<string, Tab> = {
      orders: 'orders',
      requests: 'orders',
      requisitions: 'requisitions',
      'monthly-requisitions': 'requisitions',
      'monthly-feedback': 'feedback',
      // Web feedback notifications link to /procurement?tab=feedback (NotificationService).
      feedback: 'feedback',
      catalog: 'items',
      'manage-items': 'items',
      vendor_tickets: 'vendor',
      settings: 'settings',
      tasks: 'tasks',
      'payment-tracker': 'payment-tracker',
      'urgency-tracker': 'payment-tracker',
      invoices: 'invoices',
      'po-generator': 'po-generator',
    };
    if (map[t]) setActiveTab(map[t]);
  }, [tabParam]);

  const TABS = useMemo(
    () =>
      [
        { id: 'overview', label: 'Overview', show: true },
        { id: 'orders', label: 'All Orders', show: true, count: requests.length },
        { id: 'tasks', label: 'Tasks', show: true },
        { id: 'payment-tracker', label: 'Payment Tracker', show: roles.canViewPaymentTracker },
        { id: 'invoices', label: 'Invoice Control', show: roles.canViewPaymentTracker },
        { id: 'vendor', label: 'Vendor Requests', show: roles.isProcurementUser },
        { id: 'requisitions', label: 'Monthly Requisitions', show: true },
        { id: 'feedback', label: 'Monthly Feedback', show: true },
        { id: 'items', label: 'Manage Items', show: roles.canManageCatalogAndPricing },
        { id: 'po-generator', label: 'PO Generator', show: roles.canUsePoGenerator, beta: true },
        { id: 'history', label: 'History', show: true },
        { id: 'settings', label: 'Settings', show: roles.isSuperAdmin },
      ].filter(t => t.show),
    [roles, requests.length]
  );

  const stats = useMemo(
    () => ({
      total: requests.length,
      pending: requests.filter(r => PENDING_STATUSES.has(r.status)).length,
      pendingQuotation: requests.filter(r => r.status === 'pending_quotation').length,
      ordered: requests.filter(r => r.status === 'ordered').length,
      delivered: requests.filter(r => r.status === 'delivered').length,
    }),
    [requests]
  );

  // HO overview: per-property breakdown when listing all properties.
  const byProperty = useMemo(() => {
    if (scope !== 'all') return [];
    const map = new Map<string, { id: string; name: string; total: number; pending: number; ordered: number; delivered: number }>();
    requests.forEach(r => {
      const key = r.property_id || r.property?.id || 'unknown';
      const row = map.get(key) || { id: key, name: r.property?.name || 'Property', total: 0, pending: 0, ordered: 0, delivered: 0 };
      row.total += 1;
      if (PENDING_STATUSES.has(r.status)) row.pending += 1;
      if (r.status === 'ordered') row.ordered += 1;
      if (r.status === 'delivered') row.delivered += 1;
      map.set(key, row);
    });
    return Array.from(map.values()).sort((a, b) => b.pending - a.pending);
  }, [requests, scope]);

  const textColor = colors.textPrimary;
  const subtextColor = colors.textSecondary;
  const borderColor = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';

  const statCard = (icon: string, color: string, value: number, label: string) => (
    <SafeBlurView key={label} intensity={isDark ? 30 : 60} tint={isDark ? 'dark' : 'light'} style={[styles.card, { borderColor }]}>
      <View style={[styles.cardIconBg, !isDark && { backgroundColor: 'rgba(15,23,42,0.04)' }]}>
        <Ionicons name={icon} size={20} color={color} />
      </View>
      <Text style={[styles.cardValue, { color: textColor }]}>{value}</Text>
      <Text style={[styles.cardLabel, { color: subtextColor }]}>{label}</Text>
    </SafeBlurView>
  );

  const pid = String(propertyId || '');
  const pane = (id: Tab) => [styles.pane, activeTab !== id && styles.hidden];
  const isVisited = (id: Tab) => visited.has(id) || activeTab === id;

  const overviewSkeleton = (
    <View style={styles.contentContainer}>
      <View style={styles.grid}>
        {[0, 1, 2, 3].map(i => (
          <View key={i} style={[styles.card, { borderColor }]}>
            <Skeleton width={40} height={40} borderRadius={20} />
            <Skeleton width="50%" height={28} style={{ marginTop: 12 }} />
            <Skeleton width="70%" height={10} style={{ marginTop: 8 }} />
          </View>
        ))}
      </View>
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 8, borderBottomColor: borderColor, backgroundColor: colors.background }]}>
        <IconButton icon="chevron-back" accessibilityLabel="Back" color={textColor} onPress={goBack} style={{ marginLeft: -10 }} />
        <Text style={[styles.title, { color: textColor }]} numberOfLines={1}>Procurement</Text>
        <IconButton icon="refresh" size={20} color={subtextColor} accessibilityLabel="Refresh" onPress={onRefresh} disabled={refreshing} />
      </View>

      <View>
        <ScrollView ref={tabScrollRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabContainer}>
          {TABS.map(tab => (
            <TouchableOpacity
              key={tab.id}
              style={styles.tab}
              onLayout={onTabLayout(tab.id)}
              onPress={() => selectTab(tab.id as Tab)}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === tab.id }}
            >
              <Text style={[styles.tabText, { color: activeTab === tab.id ? toneText('#708F96', isDark) : subtextColor }]}>
                {tab.label.toUpperCase()}
                {tab.count ? ` (${tab.count})` : ''}
                {tab.beta ? ' · BETA' : ''}
              </Text>
            </TouchableOpacity>
          ))}
          <Animated.View pointerEvents="none" style={[styles.underline, underlineStyle]} />
        </ScrollView>
      </View>

      {roles.canSeeAllProperties && (activeTab === 'overview' || activeTab === 'orders') && (
        <View style={styles.scopeRow}>
          {(['property', 'all'] as const).map(s => (
            <PressableScale
              key={s}
              haptic="select"
              onPress={() => setScope(s)}
              style={[styles.scopeBtn, { borderColor, backgroundColor: scope === s ? '#708F96' : 'transparent' }]}
            >
              <Text style={{ color: scope === s ? '#FFF' : subtextColor, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>
                {s === 'property' ? 'This property' : 'All properties'}
              </Text>
            </PressableScale>
          ))}
        </View>
      )}

      <View style={pane('overview')}>
        {loading && requests.length === 0 ? (
          overviewSkeleton
        ) : (
          <ScrollView
            style={styles.content}
            contentContainerStyle={styles.contentContainer}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#708F96" />}
          >
            <View style={styles.grid}>
              {statCard('document-text', '#708F96', stats.total, 'TOTAL REQUESTS')}
              {statCard('time', '#F59E0B', stats.pending, 'PENDING')}
              {statCard('cube', '#3B82F6', stats.ordered, 'ORDERED')}
              {statCard('checkmark-circle', '#10B981', stats.delivered, 'DELIVERED')}
            </View>
            {stats.pendingQuotation > 0 && (
              <TouchableOpacity onPress={() => selectTab('orders')}>
                <Text style={{ fontFamily: 'Urbanist-Bold', color: toneText('#F59E0B', isDark), marginTop: 4 }}>
                  {stats.pendingQuotation} request{stats.pendingQuotation > 1 ? 's' : ''} awaiting quotation →
                </Text>
              </TouchableOpacity>
            )}
            {byProperty.length > 0 && (
              <View style={{ marginTop: 16 }}>
                <Text style={[styles.sectionTitle, { color: textColor }]}>By property</Text>
                {byProperty.map(row => (
                  <View key={row.id} style={[styles.propRow, { borderColor }]}>
                    <Text style={[styles.propName, { color: textColor }]} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={{ color: subtextColor, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>
                      {row.total} total • {row.pending} pending • {row.ordered} ordered • {row.delivered} delivered
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        )}
      </View>

      {isVisited('orders') && (
        <View style={pane('orders')}>
          <ProcurementOrdersTab
            requests={requests}
            loading={loading}
            onRefresh={fetchData}
            propertyId={pid}
            userId={user?.id}
            roles={roles.orders}
            isDark={isDark}
            showProperty={scope === 'all'}
          />
        </View>
      )}

      {isVisited('tasks') && (
        <View style={pane('tasks')}>
          <View style={styles.contentContainer}>
            <Text style={[styles.sectionTitle, { color: textColor }]}>Procurement tasks</Text>
            <Text style={{ color: subtextColor, fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19, marginBottom: 14 }}>
              The Procurement board of the Task Manager: your tasks, your team, tasks you assigned, notifications and
              requests to other departments. Who sees and does what is decided by the Task Manager.
            </Text>
            <Btn
              label="Open Procurement tasks"
              icon="checkbox-outline"
              onPress={() => router.push({ pathname: '/tasks', params: { department: 'Procurement' } } as never)}
            />
          </View>
        </View>
      )}

      {isVisited('payment-tracker') && roles.canViewPaymentTracker && !!organizationId && (
        <View style={pane('payment-tracker')}>
          <PaymentTrackerTab organizationId={organizationId} />
        </View>
      )}

      {isVisited('invoices') && roles.canViewPaymentTracker && !!organizationId && (
        <View style={pane('invoices')}>
          <InvoiceControl orgId={organizationId} mode="procurement" />
        </View>
      )}

      {isVisited('po-generator') && roles.canUsePoGenerator && (
        <View style={pane('po-generator')}>
          <PoGeneratorTab organizationId={organizationId} />
        </View>
      )}

      {isVisited('vendor') && roles.isProcurementUser && (
        <View style={pane('vendor')}>
          <VendorRequestsTab
            propertyId={scope === 'all' ? undefined : pid}
            organizationId={membership?.org_id || undefined}
            canArrange={roles.isProcurementUser}
            isDark={isDark}
          />
        </View>
      )}

      {isVisited('requisitions') && (
        <View style={pane('requisitions')}>
          <RequisitionsTab
            propertyId={pid}
            organizationId={organizationId}
            userId={user?.id || ''}
            roles={roles.requisitionRoles}
            memberProperties={membership?.properties || []}
          />
        </View>
      )}

      {isVisited('feedback') && (
        <View style={pane('feedback')}>
          <FeedbackTab organizationId={organizationId} propertyId={pid} isPropertyAdmin={!roles.canManageCatalogAndPricing} />
        </View>
      )}

      {isVisited('items') && roles.canManageCatalogAndPricing && (
        <View style={pane('items')}>
          <CatalogManagerTab organizationId={organizationId} propertyId={pid} canManage={roles.canManageCatalogAndPricing} />
        </View>
      )}

      {isVisited('settings') && roles.isSuperAdmin && (
        <View style={pane('settings')}>
          <ProcurementSettingsTab organizationId={organizationId} propertyId={pid} />
        </View>
      )}

      {isVisited('history') && (
        <View style={pane('history')}>
          {logsQuery.isLoading && logs.length === 0 ? (
            <LoadingState variant="list" count={6} />
          ) : (
            <ScrollView
              style={styles.content}
              contentContainerStyle={styles.contentContainer}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#708F96" />}
            >
              {logs.map(log => (
                <View key={log.id} style={styles.logRow}>
                  <Ionicons name="ellipse" size={8} color="#708F96" style={{ marginTop: 6, marginRight: 12 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.logAction, { color: textColor }]}>{log.action.replace(/_/g, ' ')}</Text>
                    <Text style={[styles.logMeta, { color: subtextColor }]}>
                      {log.user?.full_name || 'System'} • {new Date(log.created_at).toLocaleString()}
                    </Text>
                  </View>
                </View>
              ))}
              {logs.length === 0 && <EmptyState compact icon="time-outline" title="No history" />}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  title: { flex: 1, fontFamily: 'Poppins-SemiBold', fontSize: 24 },
  tabContainer: { paddingHorizontal: 20 },
  tab: { paddingVertical: 12, marginRight: 22 },
  underline: { position: 'absolute', left: 0, bottom: 0, height: 2, borderRadius: 1, backgroundColor: '#708F96' },
  pane: { flex: 1 },
  hidden: { display: 'none' },
  tabText: { fontFamily: 'Urbanist-Bold', fontSize: 12, letterSpacing: 1 },
  scopeRow: { flexDirection: 'row', paddingHorizontal: 20, paddingTop: 10, gap: 8 },
  scopeBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  content: { flex: 1 },
  contentContainer: { padding: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between' },
  card: { width: '48%', padding: 16, borderRadius: 20, borderWidth: 1, marginBottom: 12, overflow: 'hidden' },
  cardIconBg: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.05)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardValue: { fontFamily: 'Poppins-Bold', fontSize: 28, marginTop: 12 },
  cardLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 0.5, marginTop: 4 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 13, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  propRow: { borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 8 },
  propName: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginBottom: 2 },
  logRow: { flexDirection: 'row', marginBottom: 16 },
  logAction: { fontFamily: 'Urbanist-Bold', fontSize: 14, textTransform: 'capitalize' },
  logMeta: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 },
});
