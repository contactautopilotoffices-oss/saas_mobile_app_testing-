import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, TextInput, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState, NoSearchResults, CachedDataBadge } from '@/components/ui/StateViews';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { haptics } from '@/lib/haptics';
import { hrService, isHrOverdue, hrStatusLabel, type HRTicket } from '@/services/hrService';
import HRTicketCard from '@/components/hr/HRTicketCard';
import HRDirectory from '@/components/hr/HRDirectory';
import { HRStatusChip } from '@/components/hr/hrUi';
import { useOrgDrawer, useOrgDrawerHeaderMenu } from '@/components/hr/nav/OrgDrawerHost';

type MainTab = 'tickets' | 'directory';
type ScopeTab = 'my_raised' | 'assigned' | 'team' | 'all';
type TypeFilter = 'all' | 'grievance' | 'hr_query' | 'confidential_feedback' | 'anonymous_feedback';
type StatusFilter = 'all' | 'pending' | 'new' | 'in_progress' | 'escalated' | 'pending_acknowledgement' | 'closed' | 'overdue';

const EMPTY_TICKETS: HRTicket[] = [];

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Pending' },
  { id: 'new', label: 'New' },
  { id: 'in_progress', label: 'Acknowledged' },
  { id: 'escalated', label: 'Escalated' },
  { id: 'pending_acknowledgement', label: 'Pending Ack' },
  { id: 'closed', label: 'Closed' },
  { id: 'overdue', label: 'Overdue' },
];

function isConfType(t: HRTicket) {
  return t.ticket_type === 'confidential_feedback' || (t.is_confidential && !t.is_anonymous);
}
function isAnonType(t: HRTicket) {
  return t.ticket_type === 'anonymous_feedback' || t.is_anonymous;
}

export default function HRHomeScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { open: openOrgDrawer } = useOrgDrawer();
  // The header shows its own menu button when there is no history, so hide the floating one then.
  useOrgDrawerHeaderMenu(!router.canGoBack());
  const { isOffline } = useNetworkStatus();

  const [mainTab, setMainTab] = useState<MainTab>('tickets');
  const [scopeChoice, setScopeChoice] = useState<ScopeTab | null>(null);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [status, setStatusFilter] = useState<StatusFilter>('all');
  /** Server-side property filter (GET /api/hr/tickets?propertyId, web parity); 'all' = no filter. */
  const [propertyFilter, setPropertyFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  // ─── React Query: cached list (server already scopes, masks and tags each ticket) ──
  const {
    data: ticketData,
    isLoading: loadingTickets,
    isError: ticketError,
    error: ticketLoadError,
    refetch: refetchTickets,
    isFetching: fetchingTickets,
  } = useServerQuery(['hr', 'tickets'], () => hrService.getTickets());

  // Property-filtered list: its own cached query (the unfiltered one keeps scopes and property options stable).
  const propertyQuery = useServerQuery(
    ['hr', 'tickets', 'property', propertyFilter],
    () => hrService.getTickets({ propertyId: propertyFilter }),
    { enabled: propertyFilter !== 'all' }
  );

  const refetchAll = useCallback(async () => {
    await Promise.all([refetchTickets(), propertyFilter !== 'all' ? propertyQuery.refetch() : Promise.resolve()]);
  }, [refetchTickets, propertyFilter, propertyQuery]);
  const { refreshing, onRefresh } = usePullToRefresh(refetchAll);

  const tickets = ticketData?.tickets ?? EMPTY_TICKETS;
  const propertyActive = propertyFilter !== 'all';
  const listSource = propertyActive ? propertyQuery.data?.tickets ?? EMPTY_TICKETS : tickets;
  const listLoading = propertyActive ? propertyQuery.isLoading : loadingTickets;
  const listError = propertyActive ? propertyQuery.isError : ticketError;
  const viewer = ticketData?.viewer ?? null;
  const orgWide = Boolean(viewer?.can_view_org_wide);
  // Team scope: the viewer has reportees, or the server tagged a ticket as reporting-chain (is_team also covers
  // tickets the viewer manages).
  const hasTeam = Boolean(viewer?.has_team) || tickets.some((t) => t.relation?.is_team);
  // "All" for org-wide viewers, and whenever a listed ticket is outside My raised / Assigned / Team (e.g. only
  // relation.is_org_wide, or a relation flag this build does not know) — no visible ticket is unreachable.
  const hasUnscoped = useMemo(
    () => tickets.some((t) => !t.relation?.is_mine && !t.relation?.is_involved && !(hasTeam && t.relation?.is_team)),
    [tickets, hasTeam]
  );
  const showAll = orgWide || hasUnscoped;

  // Default scope (web C:347-354, 549-562): org-wide viewers → All; others → My raised,
  // or Assigned when they raised nothing but handle something.
  const defaultScope: ScopeTab = useMemo(() => {
    if (orgWide) return 'all';
    const raised = tickets.some((t) => t.relation?.is_mine);
    const involved = tickets.some((t) => t.relation?.is_involved);
    if (!raised && involved) return 'assigned';
    // Only tickets outside every other scope (see hasUnscoped): open on All so they are not hidden.
    if (!raised && !tickets.some((t) => hasTeam && t.relation?.is_team) && hasUnscoped) return 'all';
    return 'my_raised';
  }, [orgWide, tickets, hasTeam, hasUnscoped]);
  const scope: ScopeTab = scopeChoice && (scopeChoice !== 'all' || showAll) && (scopeChoice !== 'team' || hasTeam) ? scopeChoice : defaultScope;

  const scopes = useMemo(() => {
    const list: { id: ScopeTab; label: string }[] = [
      { id: 'my_raised', label: 'My raised' },
      { id: 'assigned', label: 'Assigned to me' },
    ];
    if (hasTeam) list.push({ id: 'team', label: 'Team' });
    if (showAll) list.push({ id: 'all', label: 'All' });
    return list;
  }, [hasTeam, showAll]);

  const scoped = useMemo(
    () =>
      listSource.filter((t) => {
        if (scope === 'my_raised') return t.relation?.is_mine;
        if (scope === 'assigned') return t.relation?.is_involved;
        if (scope === 'team') return t.relation?.is_team;
        return true;
      }),
    [listSource, scope]
  );

  // Properties seen on the viewer's tickets (frozen property of Grievance / HR Query tickets). Org-wide viewers
  // with tickets from 2+ properties get the property chips.
  const propertyOptions = useMemo(() => {
    const m = new Map<string, string>();
    tickets.forEach((t) => {
      const pid = t.employee_snapshot?.property_id;
      if (pid && !m.has(pid)) m.set(pid, t.employee_snapshot?.property_name || t.employee_snapshot?.location || 'Property');
    });
    return [...m.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [tickets]);
  const showPropertyFilter = orgWide && (propertyOptions.length >= 2 || propertyActive);

  const typeFilters = useMemo(() => {
    const list: { id: TypeFilter; label: string }[] = [
      { id: 'all', label: 'All types' },
      { id: 'grievance', label: 'Grievance' },
      { id: 'hr_query', label: 'HR Query' },
    ];
    if (tickets.some(isConfType)) list.push({ id: 'confidential_feedback', label: 'Confidential' });
    if (tickets.some(isAnonType)) list.push({ id: 'anonymous_feedback', label: 'Anonymous' });
    return list;
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return scoped.filter((t) => {
      if (typeFilter === 'confidential_feedback' && !isConfType(t)) return false;
      if (typeFilter === 'anonymous_feedback' && !isAnonType(t)) return false;
      if ((typeFilter === 'grievance' || typeFilter === 'hr_query') && t.ticket_type !== typeFilter) return false;

      if (status === 'overdue') {
        if (!isHrOverdue(t, now)) return false;
      } else if (status === 'pending') {
        if (t.status === 'resolved' || t.status === 'closed') return false;
      } else if (status !== 'all' && t.status !== status) {
        return false;
      }

      if (!q) return true;
      return (
        t.ticket_number?.toLowerCase().includes(q) ||
        t.subject?.toLowerCase().includes(q) ||
        t.category?.category_name?.toLowerCase().includes(q) ||
        t.category?.sub_category_name?.toLowerCase().includes(q)
      );
    });
  }, [scoped, typeFilter, status, searchQuery, now]);

  const needsAction = useMemo(() => tickets.filter((t) => t.relation?.needs_my_action).slice(0, 10), [tickets]);

  const openTicket = useCallback((id: string) => router.push(`/hr/${id}` as never), [router]);

  const handleTabSwitch = (tab: MainTab) => {
    haptics.select();
    setMainTab(tab);
    setSearchQuery('');
  };

  const chip = (active: boolean, label: string, onPress: () => void, small?: boolean) => (
    <PressableScale
      key={label}
      onPress={() => {
        haptics.select();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[
        small ? styles.smallChip : styles.chip,
        {
          borderColor: active ? colors.primaryFill : colors.border,
          backgroundColor: active ? colors.primaryFill : 'transparent',
        },
      ]}
    >
      <Text style={[small ? styles.smallChipText : styles.chipText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>
        {label}
      </Text>
    </PressableScale>
  );

  const renderTicketItem = useCallback(
    ({ item }: { item: HRTicket }) => <HRTicketCard ticket={item} now={now} onPress={() => openTicket(item.id)} />,
    [now, openTicket]
  );

  const listHeader = needsAction.length ? (
    <View style={{ marginBottom: 4 }}>
      <View style={styles.stripHead}>
        <Ionicons name="flash" size={14} color={colors.warning} />
        <Text style={[styles.stripTitle, { color: colors.textPrimary }]}>Needs your action</Text>
        <Text style={[styles.stripCount, { color: colors.textTertiary }]}>{needsAction.length}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
        {needsAction.map((t) => (
          <PressableScale
            key={t.id}
            onPress={() => openTicket(t.id)}
            accessibilityLabel={`Needs your action: ${t.ticket_number} ${hrStatusLabel(t.status, t.current_level)}`}
            style={[styles.stripCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <Text style={[styles.stripNum, { color: colors.textSecondary }]} numberOfLines={1}>
              {t.ticket_number}
            </Text>
            <Text style={[styles.stripSubject, { color: colors.textPrimary }]} numberOfLines={2}>
              {t.subject}
            </Text>
            <HRStatusChip status={t.status} level={t.current_level} />
          </PressableScale>
        ))}
      </ScrollView>
    </View>
  ) : null;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {/* Top Header */}
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <IconButton
          icon={router.canGoBack() ? 'arrow-back' : 'menu'}
          accessibilityLabel={router.canGoBack() ? 'Back' : 'Open menu'}
          onPress={() => (router.canGoBack() ? router.back() : openOrgDrawer())}
          color={colors.textPrimary}
        />
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>HR & Grievance</Text>
        <PressableScale
          onPress={() => {
            haptics.tap();
            router.push('/hr/create' as never);
          }}
          accessibilityRole="button"
          accessibilityLabel="Raise a ticket"
          style={[styles.newBtn, { backgroundColor: colors.primaryFill }]}
        >
          <Ionicons name="add" size={18} color="#FFFFFF" />
          <Text style={styles.newBtnText}>Raise</Text>
        </PressableScale>
      </View>

      {/* Main Tab Switcher (directory is HR / org super admin only) */}
      {orgWide ? (
        <View style={[styles.mainTabs, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
          {(['tickets', 'directory'] as MainTab[]).map((tab) => {
            const active = mainTab === tab;
            return (
              <TouchableOpacity
                key={tab}
                onPress={() => handleTabSwitch(tab)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.mainTabBtn, active && { backgroundColor: colors.surface }]}
              >
                <Ionicons
                  name={tab === 'tickets' ? 'chatbox-ellipses-outline' : 'people-outline'}
                  size={16}
                  color={active ? colors.primary : colors.textSecondary}
                />
                <Text style={[styles.mainTabText, { color: active ? colors.textPrimary : colors.textSecondary }]}>
                  {tab === 'tickets' ? 'Tickets' : 'Directory'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {/* Instant Search Bar */}
      <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Ionicons name="search" size={18} color={colors.textTertiary} />
        <TextInput
          placeholder={mainTab === 'tickets' ? 'Search by number, subject or category…' : 'Search employee directory…'}
          placeholderTextColor={colors.textTertiary}
          value={searchQuery}
          onChangeText={setSearchQuery}
          style={[styles.searchInput, { color: colors.textPrimary }]}
          accessibilityLabel="Search"
        />
        {searchQuery ? (
          <TouchableOpacity onPress={() => setSearchQuery('')} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={colors.textTertiary} />
          </TouchableOpacity>
        ) : null}
      </View>
      {isOffline && <CachedDataBadge style={{ marginHorizontal: 16, marginBottom: 8 }} />}

      {mainTab === 'tickets' || !orgWide ? (
        <>
          {/* Scope segment */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsWrap} contentContainerStyle={styles.chipsRow}>
            {scopes.map((s) => chip(scope === s.id, s.label, () => setScopeChoice(s.id)))}
          </ScrollView>

          {/* Type chips */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsWrap} contentContainerStyle={[styles.chipsRow, { paddingTop: 0 }]}>
            {typeFilters.map((f) => chip(typeFilter === f.id, f.label, () => setTypeFilter(f.id), true))}
          </ScrollView>

          {/* Status chips (web HP12 values) */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsWrap} contentContainerStyle={[styles.chipsRow, { paddingTop: 0 }]}>
            {STATUS_FILTERS.map((f) => chip(status === f.id, f.label, () => setStatusFilter(f.id), true))}
          </ScrollView>

          {/* Property chips (org-wide viewers; filtered on the server) */}
          {showPropertyFilter ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsWrap} contentContainerStyle={[styles.chipsRow, { paddingTop: 0 }]}>
              {chip(!propertyActive, 'All properties', () => setPropertyFilter('all'), true)}
              {propertyOptions.map((o) => chip(propertyFilter === o.id, o.label, () => setPropertyFilter(o.id), true))}
            </ScrollView>
          ) : null}

          {listLoading && !listSource.length ? (
            <View style={{ paddingHorizontal: 16, marginTop: 12 }}>
              <LoadingState variant="cards" count={4} />
            </View>
          ) : listError && !listSource.length ? (
            <ErrorState
              error={propertyActive ? propertyQuery.error : ticketLoadError}
              fallback="Could not load HR tickets."
              onRetry={() => (propertyActive ? propertyQuery.refetch() : refetchTickets())}
              retrying={propertyActive ? propertyQuery.isFetching : fetchingTickets}
            />
          ) : (
            <FlatList
              data={filteredTickets}
              keyExtractor={(item) => item.id}
              renderItem={renderTicketItem}
              ListHeaderComponent={listHeader}
              contentContainerStyle={styles.listContainer}
              keyboardShouldPersistTaps="handled"
              refreshControl={<ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
              ListEmptyComponent={
                searchQuery ? (
                  <NoSearchResults query={searchQuery} onClear={() => setSearchQuery('')} />
                ) : (
                  <EmptyState
                    icon="chatbox-ellipses-outline"
                    title="No HR tickets found"
                    message={
                      status !== 'all' || typeFilter !== 'all' || propertyActive
                        ? 'No tickets match these filters.'
                        : 'New grievances or HR queries will appear here.'
                    }
                    actionLabel="Raise a Ticket"
                    onAction={() => router.push('/hr/create' as never)}
                  />
                )
              }
            />
          )}
        </>
      ) : (
        <HRDirectory searchQuery={searchQuery} onClearSearch={() => setSearchQuery('')} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, flex: 1, marginLeft: 4 },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    marginRight: 8,
  },
  newBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
  mainTabs: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 10,
    padding: 3,
    borderWidth: StyleSheet.hairlineWidth,
  },
  mainTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 8,
  },
  mainTabText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    height: 44,
  },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  chipsWrap: { flexGrow: 0 },
  chipsRow: { paddingHorizontal: 16, paddingVertical: 6, gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1 },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  smallChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 16, borderWidth: 1 },
  smallChipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  listContainer: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 32, gap: 12, flexGrow: 1 },
  stripHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  stripTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  stripCount: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  stripCard: { width: 220, borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  stripNum: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  stripSubject: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
});
