/**
 * Visitors (staff / property admin / org roles) — Figma "02 Visitors": 01 Visitors Today, 02 Visitor detail,
 * 03–06 Check-in flow (staff "+" and Kiosk mode).
 *
 * Web rule sources (saas_one):
 *  - List / stats / date + search filters: frontend/components/vms/VMSAdminDashboard.tsx, app/api/vms/[propertyId] GET
 *    (mobile route app/api/visitors: "checked in" excludes pending / rejected; can_approve per caller).
 *  - Approve / Reject entry: VMSAdminDashboard handleApproveEntry (row :598, detail :826), PATCH approval — shown only
 *    where the server's can_approve flag is true (staff any visitor, host own).
 *  - Check out: admin force-checkout (writes property_activities audit). Kiosk: VMSKiosk.tsx. Kiosk link: ClientQRGeneratorModal.
 *  - Org-wide view: VMSOrgVisitorDashboard for org-level roles (server re-checks).
 * Swaps (mobile-studio/engineering/figma-services-flow-check-2026-11-20.md): no "Expected" tab → "Waiting for approval"
 * (approval_status = pending); "+4 vs usual" → "of N today"; approved-by time / call host / floor-gate are not stored.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { OpsSkeleton, OpsState, stateKind } from '@/components/ops/States';
import { View, Text, ScrollView, Pressable, StyleSheet, RefreshControl, ActivityIndicator, Modal, StatusBar } from 'react-native';
import { useRouter, useGlobalSearchParams, Stack } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Search, Plus, MoreHorizontal, Users, CloudOff, Monitor, QrCode, FileDown, Globe, CalendarDays } from 'lucide-react-native';
import { LightThemeScope } from '@/context/ThemeContext';
import { toast } from '@/lib/toast';
import { AppToast } from '@/components/ui/AppToast';
import { CachedDataBadge } from '@/components/ui/StateViews';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useAuth } from '@/hooks/useAuth';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { queryKeys } from '@/utils/queryKeys';
import { vmsService, DateFilter, VisitorLog, ApprovalStatus, toISTDateString } from '@/services/vmsService';
import { shareVisitorsCsv } from '@/components/vms/mobile/visitorCsv';
import KioskLinkModal from '@/components/vms/mobile/KioskLinkModal';
import OrgVisitorDashboard from '@/components/vms/mobile/OrgVisitorDashboard';
import { OpsSheet } from '@/components/ops/Sheets';
import { EmptyState, IconChip } from '@/components/ops/primitives';
import { FilterBar, ActiveFilters, Appear } from '@/components/ops/Filters';
import { OC, OF } from '@/components/ops/theme';
import { PageHead, RoundButton } from '@/components/visitors/v2/parts';
import { VisitorsHero, ApprovalBanner, StatusTabs, VisitorRow, ListCard } from '@/components/visitors/v2/VisitorList';
import { VisitorDetail } from '@/components/visitors/v2/VisitorDetail';
import { CheckInFlow } from '@/components/visitors/v2/CheckInFlow';
import { DateRangeSheet, DateOptionsSheet } from '@/components/visitors/v2/DateRangeSheet';

type DateKey = DateFilter | 'all_time';
type Tab = 'in' | 'pending' | 'out' | 'all';

const DATE_OPTIONS: { id: DateKey; label: string; word: string }[] = [
  { id: 'today', label: 'Today', word: 'today' },
  { id: 'yesterday', label: 'Yesterday', word: 'yesterday' },
  { id: 'week', label: 'Last 7 days', word: 'in 7 days' },
  { id: 'month', label: 'Last 30 days', word: 'in 30 days' },
  { id: 'all_time', label: 'All time', word: 'in total' },
  { id: 'custom', label: 'Custom dates', word: 'in range' },
];

export default function VisitorsRoute() {
  return (
    <LightThemeScope>
      <VisitorsScreen />
    </LightThemeScope>
  );
}

function VisitorsScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const insets = useSafeAreaInsets();
  const { isOffline } = useNetworkStatus();
  const { user, membership } = useAuth();

  const [tab, setTab] = useState<Tab>('in');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateFilter, setDateFilter] = useState<DateKey>('today');
  const [customFrom, setCustomFrom] = useState<Date>(() => new Date(Date.now() - 7 * 86400000));
  const [customTo, setCustomTo] = useState<Date>(new Date());
  const [filterOpen, setFilterOpen] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const [selected, setSelected] = useState<VisitorLog | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [approvalLoadingId, setApprovalLoadingId] = useState<string | null>(null);
  const [kioskMode, setKioskMode] = useState(false);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [showKioskLink, setShowKioskLink] = useState(false);
  const [showOrgDashboard, setShowOrgDashboard] = useState(false);

  // Org-wide dashboard (web VMSOrgVisitorDashboard) for org-level roles; the server re-checks.
  const orgRole = String(membership?.org_role || '').toLowerCase();
  const canSeeOrgVisitors =
    !!membership?.org_id &&
    (!!user?.user_metadata?.is_master_admin || ['org_super_admin', 'org_admin', 'ops_super_admin', 'owner', 'admin', 'tech'].includes(orgRole));
  const propertyName = String(membership?.properties?.find((p) => p.id === propertyId)?.name || 'Property').replace(/[\s,]+$/, '');

  // Debounced server-side search (web VMSAdminDashboard debounces too).
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 400);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const customRange = `${toISTDateString(customFrom)},${toISTDateString(customTo)}`;

  const fetchVisitors = useCallback(async () => {
    if (!propertyId) return { visitors: [] as VisitorLog[], stats: { total: 0, checked_in: 0, checked_out: 0 } };
    const res = await vmsService.fetchVisitors(propertyId, {
      dateFilter: dateFilter === 'all_time' ? 'custom' : dateFilter,
      customDate: dateFilter === 'all_time' ? 'all_time' : dateFilter === 'custom' ? customRange : undefined,
      status: 'all',
      search: debouncedSearch,
    });
    if (res.success && res.data) {
      return {
        visitors: res.data.visitors ?? [],
        stats: { total: res.data.stats.total_today, checked_in: res.data.stats.checked_in, checked_out: res.data.stats.checked_out },
      };
    }
    // Rethrow so the screen shows the error state instead of an empty list.
    throw new Error(String(res.error || 'Failed to load visitors'));
  }, [propertyId, debouncedSearch, dateFilter, customRange]);

  const { data, isLoading, isError, error, refetch } = useServerQuery(
    [...queryKeys.property.visitors(propertyId), 'v2', dateFilter, dateFilter === 'custom' ? customRange : '', debouncedSearch],
    fetchVisitors,
    { staleTime: 1000 * 60 * 5, refetchOnMount: true },
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  // Stable fallback so the groups memo below is not invalidated by a fresh [] every render.
  const visitors = useMemo(() => data?.visitors ?? [], [data?.visitors]);
  const stats = data?.stats ?? { total: 0, checked_in: 0, checked_out: 0 };

  const groups = useMemo(() => {
    const isOut = (v: VisitorLog) => v.status === 'checked_out';
    const pending = visitors.filter((v) => !isOut(v) && v.approval_status === 'pending');
    const inside = visitors.filter((v) => !isOut(v) && v.approval_status !== 'pending' && v.approval_status !== 'rejected');
    const out = visitors.filter(isOut);
    return { in: inside, pending, out, all: visitors } as Record<Tab, VisitorLog[]>;
  }, [visitors]);
  const list = groups[tab];

  const dateOpt = DATE_OPTIONS.find((o) => o.id === dateFilter) ?? DATE_OPTIONS[0];
  const dateLabel =
    dateFilter === 'custom'
      ? `${customFrom.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} – ${customTo.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`
      : dateOpt.label;

  const handleCheckout = async () => {
    if (!selected) return;
    setCheckoutLoading(true);
    try {
      // Web admin dashboard uses force-checkout (writes property_activities audit).
      const res = await vmsService.forceCheckout(selected.id, propertyId);
      if (res.success) {
        toast.success(`${selected.name} checked out`);
        setSelected(null);
        refetch();
      } else {
        toast.fromError(res.error, "Couldn't check the visitor out.");
      }
    } catch (err: any) {
      toast.fromError(err, "Couldn't check the visitor out.");
    } finally {
      setCheckoutLoading(false);
    }
  };

  // Web handleApproveEntry (VMSAdminDashboard.tsx:165-190); host-role rule enforced by the server.
  const handleApproval = async (visitor: VisitorLog, status: ApprovalStatus) => {
    setApprovalLoadingId(visitor.id);
    try {
      const res = await vmsService.updateApproval(visitor.id, propertyId!, status);
      if (res.success) {
        toast.success(`Visitor entry ${status}.`);
        setSelected((prev) => (prev?.id === visitor.id ? { ...prev, approval_status: status } : prev));
        refetch();
      } else {
        toast.fromError(res.error, "Couldn't update the approval.");
      }
    } finally {
      setApprovalLoadingId(null);
    }
  };

  // Kiosk mode renders full screen (web VMSKiosk).
  if (kioskMode) {
    return (
      <View style={{ flex: 1, backgroundColor: OC.bg }}>
        <Stack.Screen options={{ headerShown: false }} />
        <CheckInFlow propertyId={propertyId!} mode="kiosk" onExit={() => setKioskMode(false)} onCheckedIn={refetch} />
      </View>
    );
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'in', label: `On premise · ${groups.in.length}` },
    { key: 'pending', label: `Waiting for approval · ${groups.pending.length}` },
    { key: 'out', label: `Checked out · ${groups.out.length}` },
    { key: 'all', label: `All · ${visitors.length}` },
  ];
  const emptyCopy: Record<Tab, string> = {
    in: 'Nobody is on premise right now.',
    pending: 'No visitor is waiting for a host.',
    out: 'No one has checked out yet.',
    all: `No visitor entries for ${dateLabel.toLowerCase()}.`,
  };

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle="dark-content" />
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 40 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={OC.primary} />}
      >
        <PageHead
          onBack={moduleBack}
          eyebrow={`${propertyName} · ${dateLabel}`}
          title="Visitors"
          right={
            <>
              <RoundButton icon={Search} label="Search and filter" onPress={() => setSearchOpen((o) => !o)} />
              <RoundButton icon={MoreHorizontal} label="More visitor tools" onPress={() => setMoreOpen(true)} />
              <RoundButton icon={Plus} label="Check in a visitor" dark onPress={() => setCheckInOpen(true)} />
            </>
          }
        />

        <View style={{ gap: 16 }}>
          {searchOpen ? (
            <>
              <FilterBar
                query={searchQuery}
                onQuery={setSearchQuery}
                placeholder="Search name, phone, host, ID…"
                activeCount={dateFilter !== 'today' ? 1 : 0}
                onOpen={() => setFilterOpen(true)}
              />
              <ActiveFilters
                chips={dateFilter !== 'today' ? [{ key: 'date', label: dateLabel, onRemove: () => setDateFilter('today') }] : []}
                onClearAll={() => setDateFilter('today')}
              />
            </>
          ) : null}
          {isOffline ? <CachedDataBadge /> : null}

          {isLoading ? (
            <OpsSkeleton variant="cards" />
          ) : isError && !data ? (
            <OpsState kind={stateKind(error)} title={stateKind(error) === 'error' ? "Couldn't load visitors" : undefined} onRetry={() => refetch()} />
          ) : (
            <>
              <VisitorsHero
                label={dateFilter === 'today' ? 'On premise now' : `On premise · ${dateLabel}`}
                onPremise={stats.checked_in}
                total={stats.total}
                checkedOut={stats.checked_out}
                waiting={groups.pending.length}
                visitors={visitors}
                periodWord={dateOpt.word}
              />
              {tab !== 'pending' ? <ApprovalBanner count={groups.pending.length} onPress={() => setTab('pending')} /> : null}
              <StatusTabs<Tab> tabs={tabs} value={tab} onChange={setTab} />
              {list.length === 0 ? (
                <EmptyState icon={Users} title={searchQuery ? `No visitors match “${searchQuery}”` : 'No visitors here'} sub={searchQuery ? 'Try another name, phone or ID.' : emptyCopy[tab]} />
              ) : (
                <ListCard>
                  {list.map((v, i) => (
                    <Appear key={`${tab}-${v.id}`} index={i}>
                      <VisitorRow
                        v={v}
                        first={i === 0}
                        showDate={dateFilter !== 'today'}
                        onPress={() => setSelected(v)}
                        onApproval={(st) => handleApproval(v, st)}
                        approvalLoading={approvalLoadingId === v.id}
                      />
                    </Appear>
                  ))}
                </ListCard>
              )}
            </>
          )}
        </View>
      </ScrollView>

      <VisitorDetail
        visitor={selected}
        visible={!!selected}
        onClose={() => setSelected(null)}
        onCheckout={handleCheckout}
        checkoutLoading={checkoutLoading}
        approval={selected ? { onDecide: (st) => handleApproval(selected, st), loading: approvalLoadingId === selected.id } : undefined}
      />

      {/* Staff check-in (Figma 03–06) */}
      <Modal visible={checkInOpen} animationType="slide" onRequestClose={() => setCheckInOpen(false)} statusBarTranslucent>
        <LightThemeScope>
          <CheckInFlow propertyId={propertyId!} mode="staff" onExit={() => setCheckInOpen(false)} onCheckedIn={refetch} />
        </LightThemeScope>
        <AppToast />
      </Modal>

      {/* Tools: kiosk mode, kiosk link / QR, CSV export, all properties, dates */}
      <OpsSheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="Visitor tools">
        <View style={{ gap: 8 }}>
          <ToolRow icon={Monitor} title="Kiosk mode" sub="Turn this phone into a self check-in screen" onPress={() => { setMoreOpen(false); setKioskMode(true); }} />
          <ToolRow icon={QrCode} title="Kiosk link" sub="QR and link for a tablet at the gate" onPress={() => { setMoreOpen(false); setShowKioskLink(true); }} />
          <ToolRow icon={FileDown} title="Export CSV" sub={`${visitors.length} visitors · ${dateLabel}`} onPress={() => { setMoreOpen(false); shareVisitorsCsv(visitors); }} />
          <ToolRow icon={CalendarDays} title="Dates" sub={dateLabel} onPress={() => { setMoreOpen(false); setTimeout(() => setFilterOpen(true), 250); }} />
          {canSeeOrgVisitors ? (
            <ToolRow icon={Globe} title="All properties" sub="Visitors across the organisation" onPress={() => { setMoreOpen(false); setShowOrgDashboard(true); }} />
          ) : null}
        </View>
      </OpsSheet>

      <DateOptionsSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        options={DATE_OPTIONS.map((o) => ({ id: o.id, label: o.label }))}
        value={dateFilter}
        onPick={(next) => {
          if (next === 'custom') setTimeout(() => setRangeOpen(true), 300);
          else setDateFilter(next);
        }}
      />
      <DateRangeSheet
        visible={rangeOpen}
        onClose={() => setRangeOpen(false)}
        from={customFrom}
        to={customTo}
        onApply={(f, t) => {
          setCustomFrom(f);
          setCustomTo(t);
          setDateFilter('custom');
        }}
      />

      <KioskLinkModal visible={showKioskLink} propertyId={propertyId!} onClose={() => setShowKioskLink(false)} />

      {canSeeOrgVisitors && (
        <Modal visible={showOrgDashboard} animationType="slide" onRequestClose={() => setShowOrgDashboard(false)}>
          <LightThemeScope>
            <OrgVisitorDashboard orgId={membership!.org_id!} orgName={membership?.org_name} onClose={() => setShowOrgDashboard(false)} />
          </LightThemeScope>
          <AppToast />
        </Modal>
      )}
    </View>
  );
}

function ToolRow({ icon, title, sub, onPress }: { icon: any; title: string; sub: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [t.row, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={title}>
      <IconChip icon={icon} tint="slate" size={42} radius={14} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={t.title}>{title}</Text>
        <Text style={t.sub} numberOfLines={1}>
          {sub}
        </Text>
      </View>
    </Pressable>
  );
}

const t = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 18, borderWidth: 1, borderColor: OC.hairline, backgroundColor: '#fff' },
  title: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
});
