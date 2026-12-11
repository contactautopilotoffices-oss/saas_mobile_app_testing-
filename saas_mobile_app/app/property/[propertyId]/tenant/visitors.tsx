/**
 * Tenant / host visitors — Figma "02 Visitors": 01 Visitors Today (host view) and 02 Visitor detail.
 *
 * Web rule sources (saas_one frontend/components/vms/TenantVisitorManagement.tsx):
 *  - List = visitors hosted by this user, filtered server-side by host_id / whom_to_meet_uid / whom_to_meet name;
 *    polled every 15 s so new gate entries show up for approval; missing approval_status counts as pending.
 *  - Approve / Reject (handleApprovalAction :94-125) and "Change to Approve / Reject" on decided, not-checked-out
 *    visitors; the server's can_approve flag (web isUserHost) gates the buttons.
 * Swaps (mobile-studio/engineering/figma-services-flow-check-2026-11-20.md): no "Expected" / pre-invite (no data;
 * the old "Pre-register — coming soon" card is removed) → "Waiting for approval"; no host phone / floor / gate.
 * Hosts never check visitors in or out (staff / kiosk only).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, RefreshControl, ActivityIndicator, StatusBar } from 'react-native';
import { useRouter, useGlobalSearchParams, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CalendarDays, Users, CloudOff } from 'lucide-react-native';
import { LightThemeScope } from '@/context/ThemeContext';
import { useAuth } from '@/hooks/useAuth';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { toast } from '@/lib/toast';
import { vmsService, DateFilter, VisitorLog, ApprovalStatus } from '@/services/vmsService';
import { EmptyState } from '@/components/ops/primitives';
import { FilterBar, ActiveFilters, FilterSheet, Appear } from '@/components/ops/Filters';
import { OC } from '@/components/ops/theme';
import { PageHead, RoundButton, visitorStatus } from '@/components/visitors/v2/parts';
import { VisitorsHero, ApprovalBanner, StatusTabs, VisitorRow, ListCard } from '@/components/visitors/v2/VisitorList';
import { VisitorDetail } from '@/components/visitors/v2/VisitorDetail';
import { DateRangeSheet, DateOptionsSheet } from '@/components/visitors/v2/DateRangeSheet';
import { OpsSkeleton } from '@/components/ops/States';

type DateKey = DateFilter | 'all_time';
type Tab = 'pending' | 'in' | 'out' | 'all';

const DATE_OPTIONS: { id: DateKey; label: string; word: string }[] = [
  { id: 'all_time', label: 'All time', word: 'in total' },
  { id: 'today', label: 'Today', word: 'today' },
  { id: 'yesterday', label: 'Yesterday', word: 'yesterday' },
  { id: 'week', label: 'Last 7 days', word: 'in 7 days' },
  { id: 'month', label: 'Last 30 days', word: 'in 30 days' },
  { id: 'custom', label: 'Custom dates', word: 'in range' },
];

const FILTER_DEFAULTS = { approval: 'all', category: 'all' };

export default function TenantVisitorsRoute() {
  return (
    <LightThemeScope>
      <TenantVisitorsScreen />
    </LightThemeScope>
  );
}

function TenantVisitorsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const { user, membership } = useAuth();

  const [dateFilter, setDateFilter] = useState<DateKey>('all_time');
  const [customFrom, setCustomFrom] = useState<Date>(() => new Date(Date.now() - 7 * 86400000));
  const [customTo, setCustomTo] = useState<Date>(new Date());
  const [dateOpen, setDateOpen] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filters, setFilters] = useState<Record<string, string>>(FILTER_DEFAULTS);
  const [searchQuery, setSearchQuery] = useState('');
  const [tab, setTab] = useState<Tab>('pending');
  const [selected, setSelected] = useState<VisitorLog | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const hostName = String(user?.user_metadata?.full_name || (user as any)?.full_name || '').trim();
  const rangeStr = `${format(customFrom, 'yyyy-MM-dd')},${format(customTo, 'yyyy-MM-dd')}`;
  const propertyName = membership?.properties?.find((p) => p.id === propertyId)?.name || 'Your visitors';

  // Host filtering is server-side, like web TenantVisitorManagement (host_id / whom_to_meet_uid / whom_to_meet name).
  const { data: rawVisitors, isLoading, refetch, error } = useQuery({
    queryKey: ['tenant_visitors', propertyId, user?.id, hostName, dateFilter, dateFilter === 'custom' ? rangeStr : ''],
    queryFn: async () => {
      const res = await vmsService.fetchVisitors(propertyId!, {
        dateFilter: dateFilter === 'all_time' ? 'custom' : dateFilter,
        customDate: dateFilter === 'all_time' ? 'all_time' : dateFilter === 'custom' ? rangeStr : undefined,
        hostId: user!.id,
        hostName: hostName || undefined,
      });
      if (!res.success) throw new Error(String(res.error || 'Failed to fetch visitors'));
      return res.data?.visitors || [];
    },
    enabled: !!propertyId && !!user?.id,
    refetchOnMount: true,
    // Web polls every 15 s so new gate entries show up for approval.
    refetchInterval: 15000,
  });
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  // Web handleApprovalAction (TenantVisitorManagement.tsx:94-125).
  const handleApproval = useCallback(
    async (visitor: VisitorLog, status: ApprovalStatus) => {
      setActionLoadingId(visitor.id);
      try {
        const res = await vmsService.updateApproval(visitor.id, propertyId!, status);
        if (res.success) {
          toast.success(`Visitor entry for ${visitor.name} has been ${status}.`);
          setSelected((prev) => (prev?.id === visitor.id ? { ...prev, approval_status: status } : prev));
          refetch();
        } else {
          toast.error(String(res.error || 'Failed to update approval status'));
        }
      } finally {
        setActionLoadingId(null);
      }
    },
    [propertyId, refetch],
  );

  // Client-side filters (approval, category, search) — as web.
  const applyFilters = useCallback(
    (list: VisitorLog[], f: Record<string, string>) => {
      let out = list;
      if (f.approval !== 'all') out = out.filter((v) => (v.approval_status || 'pending') === f.approval);
      if (f.category !== 'all') out = out.filter((v) => v.category === f.category);
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        out = out.filter((v) =>
          [v.name, v.mobile, v.coming_from, v.purpose, v.visitor_id].some((x) => String(x || '').toLowerCase().includes(q)),
        );
      }
      return out;
    },
    [searchQuery],
  );
  const filtered = useMemo(() => applyFilters(rawVisitors || [], filters), [rawVisitors, filters, applyFilters]);

  const groups = useMemo(() => {
    const by = (k: string) => filtered.filter((v) => visitorStatus(v, true).key === k);
    return { pending: by('pending'), in: by('in'), out: by('out'), all: filtered } as Record<Tab, VisitorLog[]>;
  }, [filtered]);
  const list = groups[tab];

  const dateOpt = DATE_OPTIONS.find((o) => o.id === dateFilter) ?? DATE_OPTIONS[0];
  const dateLabel = dateFilter === 'custom' ? `${format(customFrom, 'dd MMM')} – ${format(customTo, 'dd MMM')}` : dateOpt.label;
  const activeFilterCount = Object.keys(FILTER_DEFAULTS).filter((k) => filters[k] !== (FILTER_DEFAULTS as any)[k]).length;

  const all = rawVisitors || [];
  const counts = (key: string, values: string[]) =>
    values.map((id) => ({ id, count: applyFilters(all, { ...filters, [key]: id }).length }));

  const chips = [
    ...(dateFilter !== 'all_time' ? [{ key: 'date', label: dateLabel, onRemove: () => setDateFilter('all_time') }] : []),
    ...(filters.approval !== 'all' ? [{ key: 'approval', label: `Approval: ${filters.approval}`, onRemove: () => setFilters((f) => ({ ...f, approval: 'all' })) }] : []),
    ...(filters.category !== 'all' ? [{ key: 'category', label: `Category: ${filters.category}`, onRemove: () => setFilters((f) => ({ ...f, category: 'all' })) }] : []),
  ];

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle="dark-content" />
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 120 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={OC.primary} />}
      >
        <PageHead
          onBack={() => (router.canGoBack() ? router.back() : router.replace('/' as never))}
          eyebrow={`${propertyName} · ${dateLabel}`}
          title="Visitors"
          right={<RoundButton icon={CalendarDays} label="Choose dates" onPress={() => setDateOpen(true)} />}
        />
        <View style={{ gap: 16 }}>
          <FilterBar query={searchQuery} onQuery={setSearchQuery} placeholder="Search name, phone, purpose…" activeCount={activeFilterCount} onOpen={() => setFilterOpen(true)} />
          <ActiveFilters
            chips={chips}
            onClearAll={() => {
              setFilters(FILTER_DEFAULTS);
              setDateFilter('all_time');
              setSearchQuery('');
            }}
          />

          {isLoading && !rawVisitors ? (
            <OpsSkeleton count={5} style={{ marginTop: 12 }} />
          ) : error && !rawVisitors ? (
            <Pressable onPress={() => refetch()}>
              <EmptyState icon={CloudOff} title="Couldn't load your visitors" sub="Check your connection and tap to try again." />
            </Pressable>
          ) : (
            <>
              <VisitorsHero
                label={`Your visitors on premise · ${dateLabel}`}
                onPremise={groups.in.length}
                total={filtered.length}
                checkedOut={groups.out.length}
                waiting={groups.pending.length}
                visitors={filtered}
                periodWord={dateOpt.word}
              />
              {tab !== 'pending' ? (
                <ApprovalBanner count={groups.pending.length} text={`${groups.pending.length} waiting for your approval`} onPress={() => setTab('pending')} />
              ) : null}
              <StatusTabs<Tab>
                tabs={[
                  { key: 'pending', label: `Waiting for approval · ${groups.pending.length}` },
                  { key: 'in', label: `On premise · ${groups.in.length}` },
                  { key: 'out', label: `Checked out · ${groups.out.length}` },
                  { key: 'all', label: `All · ${filtered.length}` },
                ]}
                value={tab}
                onChange={setTab}
              />
              {list.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title={searchQuery || activeFilterCount ? 'No visitors match your filters' : 'No visitors here'}
                  sub={tab === 'pending' ? 'Nobody is waiting for your approval.' : 'Visitors who come to meet you show here.'}
                />
              ) : (
                <ListCard>
                  {list.map((v, i) => (
                    <Appear key={`${tab}-${v.id}`} index={i}>
                      <VisitorRow
                        v={v}
                        first={i === 0}
                        hostView
                        showDate={dateFilter !== 'today'}
                        onPress={() => setSelected(v)}
                        onApproval={(st) => handleApproval(v, st)}
                        approvalLoading={actionLoadingId === v.id}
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
        hostView
        approval={selected ? { onDecide: (st) => handleApproval(selected, st), loading: actionLoadingId === selected.id } : undefined}
      />

      <FilterSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        sections={[
          {
            key: 'approval',
            title: 'Approval',
            options: counts('approval', ['all', 'pending', 'approved', 'rejected']).map((o) => ({
              id: o.id,
              label: o.id === 'all' ? 'All' : o.id[0].toUpperCase() + o.id.slice(1),
              count: o.count,
              dot: o.id === 'pending' ? '#D97706' : o.id === 'approved' ? '#059669' : o.id === 'rejected' ? OC.errorText : undefined,
            })),
          },
          {
            key: 'category',
            title: 'Category',
            options: counts('category', ['all', 'visitor', 'vendor', 'other']).map((o) => ({
              id: o.id,
              label: o.id === 'all' ? 'All' : o.id[0].toUpperCase() + o.id.slice(1),
              count: o.count,
            })),
          },
        ]}
        values={filters}
        defaults={FILTER_DEFAULTS}
        countFor={(d) => applyFilters(all, d).length}
        noun="visitors"
        onApply={setFilters}
      />
      <DateOptionsSheet
        visible={dateOpen}
        onClose={() => setDateOpen(false)}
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
    </View>
  );
}
