import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Modal,
  Pressable,
  Alert,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { Search, Users, User, X, LogIn, LogOut, FileDown, Building2, ChevronLeft } from 'lucide-react-native';
import { useTheme } from '@/context';
import { makeTenantGlass } from '@/components/tenant/tenantGlass';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { formatDateTime } from '@/lib/utils';
import { vmsService, type VisitorLog, type ApprovalStatus } from '@/services/vmsService';
import { ApproveRejectButtons, StatusPill, getAdminStatusDisplay, loggedByLabel } from './approval';
import { shareVisitorsCsv } from './visitorCsv';
import DropdownPicker from '@/components/ui/DropdownPicker';
import { resolveStorageUrl } from '@/lib/storageUrl';
import { LoadingState } from '@/components/ui/StateViews';

/**
 * Org-wide visitor dashboard — port of web VMSOrgVisitorDashboard (108-181) on
 * GET /api/visitors/org/:orgId (port of web /api/vms/org/[orgId]). Filters: status,
 * date, property, search (debounced). Rows show property, "Logged by" and the approval
 * badge; detail allows approve / reject (server host-role rule) and force checkout; CSV
 * export uses web's all_visitors_ columns. Auto-refresh every 30s like web.
 */

type OrgDate = 'today' | 'yesterday' | 'week' | 'month' | 'all';

const DATE_OPTIONS: { key: OrgDate; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'all', label: 'All Time' },
];

const STATUS_OPTIONS: { key: 'all' | 'checked_in' | 'checked_out'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'checked_in', label: 'In-Premise' },
  { key: 'checked_out', label: 'Checked Out' },
];

function getDuration(checkin: string, checkout: string | null): string {
  const diffMs = (checkout ? new Date(checkout) : new Date()).getTime() - new Date(checkin).getTime();
  const hours = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

export default function OrgVisitorDashboard({ orgId, orgName, onClose }: { orgId: string; orgName?: string | null; onClose: () => void }) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  // Surfaces/borders: white-alpha on dark (unchanged), white cards + slate hairlines on light.
  const g = useMemo(() => makeTenantGlass(theme === 'dark'), [theme]);
  const insets = useSafeAreaInsets();

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'checked_in' | 'checked_out'>('all');
  const [dateFilter, setDateFilter] = useState<OrgDate>('today');
  const [propertyFilter, setPropertyFilter] = useState('');
  const [properties, setProperties] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState<VisitorLog | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const { data, isLoading, isRefetching, refetch } = useQuery({
    queryKey: ['org_visitors', orgId, statusFilter, dateFilter, propertyFilter, debouncedSearch],
    queryFn: async () => {
      const res = await vmsService.fetchOrgVisitors(orgId, {
        date: dateFilter,
        status: statusFilter,
        search: debouncedSearch,
        propertyId: propertyFilter || undefined,
      });
      if (!res.success || !res.data) throw new Error(String(res.error || 'Failed to load visitors'));
      return res.data;
    },
    enabled: !!orgId,
    refetchInterval: 30000,
  });

  useEffect(() => {
    if (data?.properties?.length) setProperties(data.properties);
  }, [data?.properties]);

  const visitors = data?.visitors ?? [];
  const stats = data?.stats ?? { total_visitors: 0, checked_in: 0, checked_out: 0 };

  const handleApproval = useCallback(
    async (visitor: VisitorLog, status: ApprovalStatus) => {
      setActionLoading(true);
      try {
        const res = await vmsService.updateApproval(visitor.id, visitor.property_id, status);
        if (res.success) {
          toast.success(`Visitor entry ${status}.`);
          setSelected(null);
          refetch();
        } else {
          toast.fromError(res.error, "Couldn't update the entry status.");
        }
      } finally {
        setActionLoading(false);
      }
    },
    [refetch],
  );

  const handleForceCheckout = useCallback(
    (visitor: VisitorLog) => {
      Alert.alert('Force Checkout', `Force checkout ${visitor.name}?`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Checkout',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(true);
            try {
              const res = await vmsService.forceCheckout(visitor.id, visitor.property_id);
              if (res.success) {
                toast.success(`${visitor.name} checked out`);
                setSelected(null);
                refetch();
              } else {
                toast.fromError(res.error, "Couldn't check the visitor out.");
              }
            } finally {
              setActionLoading(false);
            }
          },
        },
      ]);
    },
    [refetch],
  );

  const chip = (active: boolean) => ({
    backgroundColor: active ? colors.primaryFill : g.glass(0.06),
    borderColor: active ? colors.primaryFill : g.line(0.15),
  });

  const renderItem = ({ item }: { item: VisitorLog }) => {
    const st = getAdminStatusDisplay(item);
    return (
      <TouchableOpacity
        style={[styles.row, { backgroundColor: g.glass(0.05), borderColor: g.line(0.12) }]}
        onPress={() => setSelected(item)}
        activeOpacity={0.75}
      >
        <View style={[styles.avatar, { backgroundColor: colors.primary + '22' }]}>
          {item.photo_url ? <ExpoImage source={{ uri: resolveStorageUrl(item.photo_url) }} style={[styles.avatarImg, { backgroundColor: 'rgba(148,163,184,0.15)' }]} contentFit="cover" cachePolicy="memory-disk" transition={150} recyclingKey={item.id} /> : <User size={20} color={colors.primary} />}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
            {item.properties?.name || 'Unknown property'} · {item.whom_to_meet}
          </Text>
          <Text style={[styles.meta, { color: colors.textTertiary }]} numberOfLines={1}>
            In: {new Date(item.checkin_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            {item.checkout_time
              ? ` · Out: ${new Date(item.checkout_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : ` · (${getDuration(item.checkin_time, null)})`}
          </Text>
          <Text style={[styles.meta, { color: colors.textTertiary }]} numberOfLines={1}>
            Logged by: {loggedByLabel(item)}
          </Text>
          <View style={{ marginTop: 4 }}>
            <StatusPill {...st} />
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top + 8 }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onClose} style={[styles.iconBtn, { backgroundColor: g.pick('rgba(255,255,255,0.08)', 'rgba(15,23,42,0.06)') }]}>
          <ChevronLeft size={22} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={[styles.title, { color: colors.text }]}>All Visitors</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>
            {orgName ? `${orgName} · all properties` : 'All properties in your organization'}
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.exportBtn, { borderColor: g.line(0.2) }]}
          onPress={() => shareVisitorsCsv(visitors, { includeProperty: true, filePrefix: 'all_visitors' })}
        >
          <FileDown size={16} color={colors.text} />
          <Text style={[styles.exportText, { color: colors.text }]}>Export</Text>
        </TouchableOpacity>
      </View>

      {/* Stats */}
      <View style={styles.statsRow}>
        {[
          { label: 'Total Visitors', value: stats.total_visitors, color: colors.primary, icon: <Users size={16} color={colors.primary} /> },
          { label: 'Checked In', value: stats.checked_in, color: colors.success, icon: <LogIn size={16} color={colors.success} /> },
          { label: 'Checked Out', value: stats.checked_out, color: colors.textSecondary, icon: <LogOut size={16} color={colors.textSecondary} /> },
        ].map((s) => (
          <View key={s.label} style={[styles.stat, { backgroundColor: g.glass(0.05), borderColor: g.line(0.12) }]}>
            {s.icon}
            <Text style={[styles.statValue, { color: s.color }]}>{s.value}</Text>
            <Text style={[styles.statLabel, { color: colors.textSecondary }]}>{s.label}</Text>
          </View>
        ))}
      </View>

      {/* Search */}
      <View style={[styles.search, { backgroundColor: g.glass(0.06), borderColor: g.line(0.15) }]}>
        <Search size={16} color={colors.textSecondary} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          placeholder="Search by ID, name or mobile..."
          placeholderTextColor={colors.textTertiary}
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCorrect={false}
          autoCapitalize="none"
        />
        {!!searchQuery && (
          <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={10} accessibilityLabel="Clear search">
            <X size={16} color={colors.textTertiary} />
          </TouchableOpacity>
        )}
      </View>

      {/* Filters */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {DATE_OPTIONS.map((o) => (
          <TouchableOpacity key={o.key} style={[styles.chip, chip(dateFilter === o.key)]} onPress={() => setDateFilter(o.key)}>
            <Text style={[styles.chipText, { color: dateFilter === o.key ? '#fff' : colors.textSecondary }]}>{o.label}</Text>
          </TouchableOpacity>
        ))}
        <View style={[styles.chipDivider, { backgroundColor: g.line(0.15) }]} />
        {STATUS_OPTIONS.map((o) => (
          <TouchableOpacity key={o.key} style={[styles.chip, chip(statusFilter === o.key)]} onPress={() => setStatusFilter(o.key)}>
            <Text style={[styles.chipText, { color: statusFilter === o.key ? '#fff' : colors.textSecondary }]}>{o.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {properties.length > 1 && (
        <DropdownPicker
          value={propertyFilter}
          options={properties.map((p) => ({ id: p.id, name: p.name, icon: 'business-outline' as const }))}
          onSelect={setPropertyFilter}
          allOptionLabel="All Properties"
          allOptionValue=""
          placeholder="Filter by Property..."
          modalTitle="Select Visitor Property Filter"
          compact
          accentColor={colors.primary}
          containerStyle={{ marginHorizontal: 16, marginBottom: 8 }}
        />
      )}

      {/* List */}
      {isLoading ? (
        <LoadingState variant="list" count={6} />
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={visitors}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={{ padding: 12, paddingBottom: insets.bottom + 40, gap: 10 }}
          refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => refetch()} tintColor={colors.primary} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Users size={32} color={colors.textTertiary} />
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No visitors found</Text>
            </View>
          }
        />
      )}

      {/* Detail */}
      <Modal visible={!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
        <Pressable style={styles.sheetOverlay} onPress={() => setSelected(null)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.background, borderColor: colors.border, paddingBottom: insets.bottom + 20 }]}>
            {selected && (
              <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.sheetHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sheetName, { color: colors.text }]}>{selected.name}</Text>
                    <Text style={[styles.meta, { color: colors.textSecondary }]}>{selected.visitor_id}</Text>
                  </View>
                  <IconButton accessibilityLabel="Close" onPress={() => setSelected(null)} size={20} color={colors.textSecondary} style={{ marginRight: -10 }} />
                </View>
                <View style={{ marginBottom: 12 }}>
                  <StatusPill {...getAdminStatusDisplay(selected)} />
                </View>
                {[
                  ['Property', selected.properties?.name || '-'],
                  ['Category', selected.category],
                  ['Mobile', selected.mobile || '-'],
                  ['Coming From', selected.coming_from || '-'],
                  ['Whom to Meet', selected.whom_to_meet],
                  ['Logged by', loggedByLabel(selected)],
                  ['Check-in', formatDateTime(selected.checkin_time)],
                  ['Check-out', selected.checkout_time ? formatDateTime(selected.checkout_time) : '-'],
                  ['Duration', getDuration(selected.checkin_time, selected.checkout_time)],
                ].map(([label, value]) => (
                  <View key={label} style={[styles.detailRow, { borderColor: g.line(0.08) }]}>
                    <Text style={[styles.detailLabel, { color: colors.textTertiary }]}>{label}</Text>
                    <Text style={[styles.detailValue, { color: colors.text }]} numberOfLines={2}>
                      {value}
                    </Text>
                  </View>
                ))}

                {(selected.approval_status === 'pending' || !selected.approval_status) &&
                  selected.status === 'checked_in' &&
                  selected.can_approve && (
                    <View style={{ marginTop: 16 }}>
                      <ApproveRejectButtons large loading={actionLoading} onDecide={(s) => handleApproval(selected, s)} />
                    </View>
                  )}

                {selected.status === 'checked_in' && (
                  <TouchableOpacity
                    style={[styles.forceBtn, { backgroundColor: colors.error }]}
                    onPress={() => handleForceCheckout(selected)}
                    disabled={actionLoading}
                  >
                    {actionLoading ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <>
                        <LogOut size={16} color="#fff" />
                        <Text style={styles.forceText}>Force Checkout</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
        <AppToast />
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginBottom: 12 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  exportBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  exportText: { color: '#fff', fontSize: 12, fontFamily: 'Urbanist-Bold' },
  statsRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, marginBottom: 12 },
  stat: { flex: 1, borderWidth: 1, borderRadius: 14, padding: 10, gap: 2 },
  statValue: { fontSize: 20, fontFamily: 'Poppins-SemiBold' },
  statLabel: { fontSize: 10, fontFamily: 'Urbanist-SemiBold' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 42 },
  searchInput: { flex: 1, fontSize: 14, fontFamily: 'Urbanist-Medium' },
  chips: { paddingHorizontal: 12, paddingTop: 10, gap: 6, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, maxWidth: 200 },
  chipText: { fontSize: 12, fontFamily: 'Urbanist-SemiBold' },
  chipDivider: { width: 1, height: 18, backgroundColor: 'rgba(255,255,255,0.15)', marginHorizontal: 4 },
  row: { flexDirection: 'row', gap: 12, borderWidth: 1, borderRadius: 14, padding: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImg: { width: 44, height: 44 },
  name: { fontSize: 15, fontFamily: 'Urbanist-Bold' },
  meta: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  empty: { alignItems: 'center', gap: 8, marginTop: 40 },
  emptyText: { fontSize: 14, fontFamily: 'Urbanist-Medium' },
  sheetOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { maxHeight: '85%', borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, padding: 20 },
  sheetHeader: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 10 },
  sheetName: { fontSize: 20, fontFamily: 'Poppins-SemiBold' },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 9, borderBottomWidth: 1 },
  detailLabel: { fontSize: 12, fontFamily: 'Urbanist-SemiBold' },
  detailValue: { flex: 1, textAlign: 'right', fontSize: 13, fontFamily: 'Urbanist-Bold' },
  forceBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: 14, marginTop: 12 },
  forceText: { color: '#fff', fontSize: 14, fontFamily: 'Urbanist-Bold' },
});
