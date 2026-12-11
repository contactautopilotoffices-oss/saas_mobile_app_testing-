// @ts-nocheck
import { LightThemeScope } from '@/context/ThemeContext';
import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ScrollView,
  StatusBar,
  Modal,
  Alert,
  ActivityIndicator,
} from 'react-native';
import SkeletonLoader from '@/components/ui/SkeletonLoader';
import AppSheet from '@/components/ui/AppSheet';
import { ErrorState, EmptyState, LoadingState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import { Colors } from '@/constants/Colors';
import { serverApi } from '@/lib/serverApi';
import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import {
  ChevronLeft,
  Store,
  TrendingUp,
  Calendar,
  ChevronRight,
  X,
  Plus,
  FileDown,
  Settings,
  Trash2,
  CheckCircle2,
} from 'lucide-react-native';
import { format } from 'date-fns';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { queryKeys } from '@/utils/queryKeys';
import { useQueryClient } from '@tanstack/react-query';
import {
  cafeteriaService,
  presetRange,
  istTodayStr,
  RangePreset,
  CafeteriaRevenue,
} from '@/services/cafeteriaService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { VendorFormModal } from '@/components/cafeteria/VendorFormModal';
import { VendorExportModal } from '@/components/cafeteria/VendorExportModal';

// Real vendors columns (database.types.ts): shop_name / vendor_name, no name / service_type.
interface Vendor {
  id: string;
  property_id: string;
  organization_id?: string;
  shop_name: string;
  vendor_name?: string;
  owner_name?: string | null;
  user_id?: string;
  commission_rate?: number;
  status: string | null;
  created_at?: string | null;
}

interface CommissionCycle {
  id: string;
  vendor_id: string;
  cycle_number: number;
  cycle_start: string;
  cycle_end: string;
  commission_rate: number;
  total_revenue: number;
  /** Web reads and writes commission_due (= total_revenue x rate / 100). */
  commission_due?: number | null;
  commission_amount?: number | null;
  status: 'in_progress' | 'payable' | 'paid' | 'overdue';
  paid_at?: string;
}

// Roles that can manage vendors (server enforces canManageProperty either way).
const MANAGER_ROLES = [
  'property_admin', 'org_admin', 'org_super_admin', 'master_admin', 'admin', 'owner',
  'mst', 'super_admin', 'manager', 'property_manager', 'facility_manager', 'spoc', 'administrator',
];

// Web PropertyAdminDashboard range buttons, same order and labels.
const PRESETS: { mode: RangePreset; label: string }[] = [
  { mode: 'month', label: 'This Month' },
  { mode: 'week', label: 'Last 7 Days' },
  { mode: 'today', label: 'Today' },
  { mode: 'yesterday', label: 'Yesterday' },
  { mode: 'custom', label: 'Custom' },
];

const shortDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function VendorRevenueScreenRoute() {
  return (
    <LightThemeScope>
      <VendorRevenueScreen />
    </LightThemeScope>
  );
}

function VendorRevenueScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();
  const isDark = theme === 'dark';
  const { membership } = useAuth();
  const queryClient = useQueryClient();

  const [selectedVendor, setSelectedVendor] = useState<Vendor | null>(null);
  const [vendorCycles, setVendorCycles] = useState<CommissionCycle[]>([]);
  const [currentCycle, setCurrentCycle] = useState<CommissionCycle | null>(null);
  const [isVendorLoading, setIsVendorLoading] = useState(false);
  const [updatingCycleId, setUpdatingCycleId] = useState<string | null>(null);

  // C15: range presets (default This Month), editable custom range.
  const [rangeMode, setRangeMode] = useState<RangePreset>('month');
  const [startDate, setStartDate] = useState(() => presetRange('month').start);
  const [endDate, setEndDate] = useState(() => presetRange('month').end);
  const [picker, setPicker] = useState<null | 'start' | 'end'>(null);

  // C12 / C13
  const [showForm, setShowForm] = useState(false);
  const [vendorToEdit, setVendorToEdit] = useState<Vendor | null>(null);
  const [showExport, setShowExport] = useState(false);

  const canManage = useMemo(() => {
    if (!membership || !propertyId) return false;
    if ((membership as any).isMasterAdmin || (membership as any).is_master_admin) return true;
    const prop = membership.properties.find((p) => p.id === propertyId);
    return prop ? MANAGER_ROLES.includes(String(prop.role || '').toLowerCase()) : false;
  }, [membership, propertyId]);

  const handlePresetChange = (mode: RangePreset) => {
    setRangeMode(mode);
    if (mode !== 'custom') {
      const r = presetRange(mode);
      setStartDate(r.start);
      setEndDate(r.end);
    }
  };

  // All vendors of the property (web includes inactive ones), ordered by shop_name.
  // Errors are surfaced to the query instead of being swallowed into an empty list.
  const fetchVendors = useCallback(async () => {
    if (!propertyId) return [];
    const { data, error } = await serverApi.get<{ vendors: Vendor[] }>(`/api/vendors?propertyId=${propertyId}`);
    if (error) throw new Error(error.message || 'Failed to fetch vendors');
    return data?.vendors ?? [];
  }, [propertyId]);

  // Cycles are read through the vendor endpoint, which checks property access
  // (the generic /api/query read let any user read any vendor's cycles).
  const fetchVendorData = async (vendorId: string) => {
    setIsVendorLoading(true);
    setVendorCycles([]);
    setCurrentCycle(null);
    try {
      const res = await cafeteriaService.fetchCycles(vendorId);
      if (!res.success) throw new Error(res.error || 'Failed to fetch vendor data');
      setVendorCycles((res.data?.cycles || []) as CommissionCycle[]);
      setCurrentCycle((res.data?.current_cycle as CommissionCycle) ?? null);
    } catch (err) {
      console.error('Error fetching vendor data:', err);
    } finally {
      setIsVendorLoading(false);
    }
  };

  const { data: vendors = [], isLoading, refetch, error: vendorsError } = useServerQuery<Vendor[]>(
    queryKeys.property.vendor(propertyId),
    fetchVendors,
    { staleTime: 1000 * 60 * 5 }
  );

  // Revenue entries of the selected range (web filters vendor_daily_revenue by range).
  const { data: rangeRevenues = [], refetch: refetchRevenues, isFetching: revenuesFetching } = useServerQuery<CafeteriaRevenue[]>(
    [...queryKeys.property.vendor(propertyId), 'range', startDate, endDate],
    async () => {
      const res = await cafeteriaService.fetchRevenues(propertyId, { fromDate: startDate, toDate: endDate });
      if (!res.success) throw new Error(res.error || 'Failed to load revenue');
      return res.data ?? [];
    },
    { staleTime: 1000 * 60 * 2 }
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([refetch(), refetchRevenues()]);
  }, [refetch, refetchRevenues]);

  // Pull-to-refresh spinner is driven by the gesture, not by isFetching:
  // bound to isFetching, every background revalidation looked like a full reload.
  const { refreshing: pullRefreshing, onRefresh: onPullRefresh } = usePullToRefresh(refreshAll);

  const entriesByVendor = useMemo(() => {
    const map = new Map<string, CafeteriaRevenue[]>();
    rangeRevenues.forEach((r) => {
      const list = map.get(r.vendor_id) || [];
      list.push(r);
      map.set(r.vendor_id, list);
    });
    return map;
  }, [rangeRevenues]);

  const vendorRange = (v: Vendor) => {
    const entries = entriesByVendor.get(v.id) || [];
    const revenue = entries.reduce((s, r) => s + (Number(r.revenue_amount) || 0), 0);
    return { entries, revenue, commission: revenue * ((Number(v.commission_rate) || 0) / 100) };
  };

  const totals = useMemo(() => {
    let revenue = 0;
    let commission = 0;
    let entries = 0;
    vendors.forEach((v) => {
      const r = vendorRange(v);
      revenue += r.revenue;
      commission += r.commission;
      entries += r.entries.length;
    });
    return { revenue, commission, entries };
  }, [vendors, entriesByVendor]);

  const isSingleDay = startDate === endDate;

  const cycleCommission = (cycle: CommissionCycle) =>
    Number(cycle.commission_due ?? cycle.commission_amount ?? 0) || 0;

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0
    }).format(amount);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      // Light: darker shades so the small status text stays readable on white
      case 'paid': return isDark ? '#10B981' : '#047857';
      case 'payable': return isDark ? '#6366F1' : '#4F46E5';
      case 'in_progress': return isDark ? '#F59E0B' : '#B45309';
      case 'overdue': return isDark ? '#F43F5E' : '#E11D48';
      default: return colors.textSecondary;
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'paid': return 'Paid';
      case 'payable': return 'Ready for Payout';
      case 'in_progress': return 'In Progress';
      case 'overdue': return 'Overdue';
      default: return status;
    }
  };

  const openVendorDetails = (vendor: Vendor) => {
    setSelectedVendor(vendor);
    fetchVendorData(vendor.id);
  };

  const invalidateCafeteria = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.property.vendor(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.cafeteria(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.cafeteriaAnalytics(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.cafeteriaHistory(propertyId) });
  };

  const handleDeleteVendor = (vendor: Vendor) => {
    Alert.alert(
      'Delete Vendor?',
      `Are you sure you want to delete "${vendor.shop_name}"? Its revenue entries, commission cycles and payments are deleted too. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await cafeteriaService.deleteVendor(propertyId, vendor.id);
            if (!res.success) {
              toast.fromError(new Error(String(res.error || '')), "Couldn't delete the vendor.");
              return;
            }
            if (selectedVendor?.id === vendor.id) setSelectedVendor(null);
            invalidateCafeteria();
            toast.success('Vendor deleted', `"${vendor.shop_name}" was removed.`);
          },
        },
      ]
    );
  };

  const handleMarkPaid = (cycle: CommissionCycle) => {
    if (!selectedVendor) return;
    Alert.alert(
      'Mark as Paid?',
      `Mark cycle ${cycle.cycle_number} (${formatCurrency(cycleCommission(cycle))}) as paid?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Mark Paid',
          onPress: async () => {
            setUpdatingCycleId(cycle.id);
            const res = await cafeteriaService.setCycleStatus(selectedVendor.id, cycle.id, 'paid');
            setUpdatingCycleId(null);
            if (!res.success) {
              toast.fromError(new Error(String(res.error || '')), "Couldn't update the cycle.");
              return;
            }
            toast.success(`Cycle ${cycle.cycle_number} marked as paid`);
            fetchVendorData(selectedVendor.id);
          },
        },
      ]
    );
  };

  if (isLoading && vendors.length === 0) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        <View style={{ flex: 1, paddingHorizontal: 16 }}>
          <SkeletonLoader type="list" count={5} />
        </View>
      </View>
    );
  }

  const cardBg = isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';
  // Readable text tokens for light mode (dark keeps the original values)
  const mutedText = isDark ? colors.textTertiary : colors.textSecondary;
  const accentText = isDark ? colors.primary : '#56707A';
  const successText = isDark ? '#10B981' : '#047857';
  const selectedEntries = selectedVendor ? vendorRange(selectedVendor).entries.slice().sort((a, b) => b.revenue_date.localeCompare(a.revenue_date)) : [];

  const renderCycleActions = (cycle: CommissionCycle) =>
    canManage && cycle.status !== 'paid' ? (
      <TouchableOpacity
        style={[styles.markPaidBtn, { borderColor: '#10B981' }]}
        onPress={() => handleMarkPaid(cycle)}
        disabled={updatingCycleId === cycle.id}
      >
        {updatingCycleId === cycle.id ? <ActivityIndicator size="small" color="#10B981" /> : <CheckCircle2 size={14} color="#10B981" />}
        <Text style={[styles.markPaidText, { color: successText }]}>Mark Paid</Text>
      </TouchableOpacity>
    ) : null;

  const listHeader = (
    <View>
      {/* Range presets (web Filter Range) */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
        {PRESETS.map((p) => {
          const active = rangeMode === p.mode;
          return (
            <TouchableOpacity
              key={p.mode}
              onPress={() => handlePresetChange(p.mode)}
              style={[styles.presetBtn, { backgroundColor: active ? colors.primaryFill : cardBg, borderColor: active ? colors.primaryFill : cardBorder }]}
            >
              <Text style={[styles.presetText, { color: active ? '#fff' : colors.text }]}>{p.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
      <View style={[styles.rangeRow, { backgroundColor: cardBg, borderColor: cardBorder }]}>
        <Calendar size={16} color={colors.textSecondary} />
        <TouchableOpacity style={styles.rangeBtn} onPress={() => { setPicker('start'); }}>
          <Text style={[styles.rangeText, { color: colors.text }]}>{shortDate(startDate)}</Text>
        </TouchableOpacity>
        <Text style={{ fontFamily: 'Urbanist-Bold', color: mutedText }}>to</Text>
        <TouchableOpacity style={styles.rangeBtn} onPress={() => { setPicker('end'); }}>
          <Text style={[styles.rangeText, { color: colors.text }]}>{shortDate(endDate)}</Text>
        </TouchableOpacity>
        {revenuesFetching && <ActivityIndicator size="small" color={colors.primary} />}
      </View>
      <CustomDatePicker
        visible={picker !== null}
        selectedDate={picker === 'start' ? startDate : endDate}
        onSelect={(d) => {
          const today = istTodayStr();
          setRangeMode('custom');
          if (picker === 'start') {
            const next = d > today ? today : d;
            setStartDate(next);
            if (next > endDate) setEndDate(next);
          } else {
            let next = d > today ? today : d;
            if (next < startDate) next = startDate;
            setEndDate(next);
          }
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
        colors={colors}
      />

      {/* Stat tiles (web StatCards) */}
      <View style={styles.tilesRow}>
        <View style={[styles.tile, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>
            {isSingleDay ? `REVENUE (${shortDate(startDate)})` : 'TOTAL REVENUE'}
          </Text>
          <Text style={[styles.tileValue, { color: colors.text }]}>{formatCurrency(totals.revenue)}</Text>
        </View>
        <View style={[styles.tile, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>TOTAL COMMISSION</Text>
          <Text style={[styles.tileValue, { color: successText }]}>{formatCurrency(Math.round(totals.commission))}</Text>
        </View>
      </View>
      <View style={styles.tilesRow}>
        <View style={[styles.tile, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>LOGGED DAILY ENTRIES</Text>
          <Text style={[styles.tileValue, { color: colors.text }]}>{totals.entries}</Text>
        </View>
        <View style={[styles.tile, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>VENDORS</Text>
          <Text style={[styles.tileValue, { color: colors.text }]}>{vendors.length}</Text>
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.container, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <LinearGradient colors={isDark ? ['#0f172a', '#1e1b4b', '#0f172a'] : ['#eef2f6', '#f8fafc', '#ffffff']} style={StyleSheet.absoluteFill} />

      <SafeBlurView intensity={80} tint={isDark ? 'dark' : 'light'} style={[styles.header, { paddingTop: insets.top + 16, borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)' }]}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? 'rgba(22,27,40,0.65)' : 'rgba(255,255,255,0.7)' }]} />
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={moduleBack} style={[styles.backBtn, { backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)' }]}>
            <ChevronLeft size={24} color={isDark ? '#FFFFFF' : '#0f172a'} />
          </TouchableOpacity>
          <View style={styles.headerTitleWrap}>
            <Text style={[styles.headerTitle, { color: isDark ? '#FFFFFF' : '#0f172a' }]}>Vendor Revenue</Text>
            <Text style={[styles.headerSubtitle, { color: isDark ? 'rgba(255,255,255,0.5)' : '#64748B' }]}>{vendors.length} Vendors</Text>
          </View>
          <TouchableOpacity
            onPress={() => setShowExport(true)}
            style={[styles.headerAction, { backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)' }]}
            accessibilityLabel="Export revenue"
          >
            <FileDown size={20} color={isDark ? '#FFFFFF' : '#0f172a'} />
          </TouchableOpacity>
          {canManage && (
            <TouchableOpacity
              onPress={() => { setVendorToEdit(null); setShowForm(true); }}
              style={[styles.headerAction, { backgroundColor: colors.primaryFill }]}
              accessibilityLabel="Add vendor"
            >
              <Plus size={20} color="#fff" />
            </TouchableOpacity>
          )}
        </View>
      </SafeBlurView>

      <FlatList
        data={vendors}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={pullRefreshing}
            onRefresh={onPullRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.card}
          />
        }
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={
          vendorsError ? (
            <ErrorState
              error={vendorsError}
              fallback="We couldn't load vendors. Please try again."
              onRetry={() => refetch()}
            />
          ) : (
            <EmptyState
              icon={<Store size={48} color={colors.textTertiary} />}
              title="No vendors found for this property."
            />
          )
        }
        renderItem={({ item: vendor }) => {
          const r = vendorRange(vendor);
          const logged = r.entries.length;
          const logLabel = isSingleDay ? (logged > 0 ? 'Submitted' : 'Pending') : `${logged} day${logged === 1 ? '' : 's'} logged`;
          return (
            <TouchableOpacity
              style={[styles.vendorCard, { backgroundColor: cardBg, borderColor: cardBorder }]}
              onPress={() => openVendorDetails(vendor)}
            >
              <View style={styles.vendorHeader}>
                <View style={[styles.vendorIconWrap, { backgroundColor: colors.primary + '20' }]}>
                  <Store size={20} color={colors.primary} />
                </View>
                <View style={styles.vendorInfo}>
                  <Text style={[styles.vendorName, { color: colors.text }]} numberOfLines={1}>{vendor.shop_name}</Text>
                  <Text style={[styles.vendorType, { color: colors.textSecondary }]} numberOfLines={1}>
                    {vendor.owner_name || vendor.vendor_name || 'Vendor'} · {vendor.commission_rate || 0}% · {vendor.status || '-'}
                  </Text>
                </View>
                {canManage && (
                  <>
                    <TouchableOpacity
                      onPress={() => { setVendorToEdit(vendor); setShowForm(true); }}
                      style={styles.iconBtn}
                      accessibilityLabel="Vendor settings"
                    >
                      <Settings size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => handleDeleteVendor(vendor)} style={styles.iconBtn} accessibilityLabel="Delete vendor">
                      <Trash2 size={18} color="#F43F5E" />
                    </TouchableOpacity>
                  </>
                )}
                <ChevronRight size={20} color={colors.textTertiary} />
              </View>

              <View style={[styles.vendorStats, { borderTopColor: cardBorder }]}>
                <View style={styles.statItem}>
                  <Text style={[styles.statLabel, { color: colors.textSecondary }]}>RANGE REVENUE</Text>
                  <Text style={[styles.statValue, { color: colors.text }]}>₹{r.revenue.toLocaleString('en-IN')}</Text>
                </View>
                <View style={styles.statItem}>
                  <Text style={[styles.statLabel, { color: colors.textSecondary }]}>COMMISSION DUE</Text>
                  <Text style={[styles.statValue, { color: colors.text }]}>₹{Number(r.commission.toFixed(2)).toLocaleString('en-IN')}</Text>
                </View>
                <View style={[styles.logBadge, { backgroundColor: logged > 0 ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.12)' }]}>
                  <Text style={[styles.logBadgeText, { color: logged > 0 ? '#059669' : (isDark ? '#D97706' : '#B45309') }]}>{logLabel}</Text>
                </View>
              </View>
            </TouchableOpacity>
          );
        }}
      />

      {/* Vendor details: AppSheet keeps the last vendor on screen while it slides out. */}
      <AppSheet
        visible={!!selectedVendor}
        onClose={() => setSelectedVendor(null)}
        title={selectedVendor?.shop_name}
        subtitle="Revenue Dashboard"
        height="88%"
        contentContainerStyle={styles.modalScroll}
      >
        {isVendorLoading ? (
          <LoadingState variant="list" count={3} style={{ padding: 0 }} />
        ) : (
          <>
            {currentCycle ? (
              <View style={[styles.activeCycleCard, { backgroundColor: colors.primary + '10', borderColor: colors.primary + '30' }]}>
                <View style={styles.cycleHeaderRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TrendingUp size={16} color={colors.primary} />
                    <Text style={[styles.cycleCardTitle, { color: accentText }]}>Current Cycle (C{currentCycle.cycle_number})</Text>
                  </View>
                  <View style={[styles.statusBadge, { backgroundColor: getStatusColor(currentCycle.status) + '20' }]}>
                    <Text style={[styles.statusText, { color: getStatusColor(currentCycle.status) }]}>{getStatusLabel(currentCycle.status)}</Text>
                  </View>
                </View>
                <View style={styles.cycleDates}>
                  <Calendar size={14} color={colors.textSecondary} />
                  <Text style={[styles.cycleDateText, { color: colors.textSecondary }]}>
                    {format(new Date(currentCycle.cycle_start), 'MMM d, yyyy')} - {format(new Date(currentCycle.cycle_end), 'MMM d, yyyy')}
                  </Text>
                </View>

                <View style={[styles.cycleMoneyRow, !isDark && { backgroundColor: 'rgba(0,0,0,0.03)' }]}>
                  <View style={styles.moneyBox}>
                    <Text style={[styles.moneyLabel, { color: colors.textSecondary }]}>TOTAL REVENUE</Text>
                    <Text style={[styles.moneyValue, { color: colors.text }]}>{formatCurrency(currentCycle.total_revenue || 0)}</Text>
                  </View>
                  <View style={[styles.moneyDivider, { backgroundColor: colors.border }]} />
                  <View style={styles.moneyBox}>
                    <Text style={[styles.moneyLabel, { color: colors.textSecondary }]}>OUR COMMISSION ({currentCycle.commission_rate}%)</Text>
                    <Text style={[styles.moneyValue, { color: accentText }]}>{formatCurrency(cycleCommission(currentCycle))}</Text>
                  </View>
                </View>
                {renderCycleActions(currentCycle)}
              </View>
            ) : (
              <View style={[styles.noCycleCard, { backgroundColor: colors.surface }]}>
                <Text style={[styles.noCycleText, { color: colors.textSecondary }]}>No active commission cycle</Text>
              </View>
            )}

            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              Daily Logs ({shortDate(startDate)} – {shortDate(endDate)})
            </Text>
            {selectedEntries.length === 0 ? (
              <Text style={[styles.emptyText, { color: mutedText, marginBottom: 20 }]}>
                No daily revenue entries recorded for this selected date range.
              </Text>
            ) : (
              <View style={[styles.logTable, { borderColor: colors.border }]}>
                {selectedEntries.map((e, i) => (
                  <View key={e.id} style={[styles.logRow, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}>
                    <Text style={[styles.logDate, { color: colors.text }]}>
                      {new Date(e.revenue_date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </Text>
                    <Text style={[styles.logAmount, { color: colors.text }]}>₹{Number(e.revenue_amount).toLocaleString('en-IN')}</Text>
                    <Text style={[styles.logCommission, { color: colors.textSecondary }]}>
                      C: ₹{((Number(e.revenue_amount) * (Number(selectedVendor?.commission_rate) || 0)) / 100).toLocaleString('en-IN')}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            <Text style={[styles.sectionTitle, { color: colors.text }]}>Cycle History</Text>
            {vendorCycles.filter(c => c.id !== currentCycle?.id).length > 0 ? (
              vendorCycles.filter(c => c.id !== currentCycle?.id).map((cycle) => (
                <View key={cycle.id} style={[styles.historyCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={styles.historyTop}>
                    <Text style={[styles.historyCycleNum, { color: colors.text }]}>Cycle {cycle.cycle_number}</Text>
                    <View style={[styles.statusBadge, { backgroundColor: getStatusColor(cycle.status) + '20' }]}>
                      <Text style={[styles.statusText, { color: getStatusColor(cycle.status) }]}>{getStatusLabel(cycle.status)}</Text>
                    </View>
                  </View>
                  <Text style={[styles.historyDates, { color: colors.textSecondary }]}>
                    {format(new Date(cycle.cycle_start), 'MMM d')} - {format(new Date(cycle.cycle_end), 'MMM d, yyyy')}
                    {cycle.paid_at ? ` · paid ${format(new Date(cycle.paid_at), 'MMM d, yyyy')}` : ''}
                  </Text>
                  <View style={styles.historyMoneyRow}>
                    <Text style={[styles.historyRevenue, { color: colors.textSecondary }]}>Rev: {formatCurrency(cycle.total_revenue || 0)}</Text>
                    <Text style={[styles.historyCommission, { color: colors.text }]}>Fee: {formatCurrency(cycleCommission(cycle))}</Text>
                  </View>
                  {renderCycleActions(cycle)}
                </View>
              ))
            ) : (
              <Text style={[styles.emptyText, { color: mutedText }]}>No previous cycles found.</Text>
            )}
          </>
        )}
      </AppSheet>

      <VendorFormModal
        visible={showForm}
        onClose={() => setShowForm(false)}
        propertyId={propertyId}
        vendorToEdit={vendorToEdit as any}
        onSuccess={({ loginCreated, created }) => {
          invalidateCafeteria();
          if (created) {
            toast.success('Vendor added', loginCreated ? 'The shop and its login account were created.' : 'The shop was created without a login.');
          } else {
            toast.success('Vendor updated');
          }
        }}
        colors={colors}
        isDark={isDark}
      />

      <VendorExportModal
        visible={showExport}
        onClose={() => setShowExport(false)}
        propertyId={propertyId}
        colors={colors}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 18, borderBottomWidth: 1, zIndex: 10 },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  headerAction: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headerTitleWrap: { flex: 1 },
  headerTitle: { fontSize: 22, fontFamily: 'Poppins-SemiBold', letterSpacing: -0.5 },
  headerSubtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 1 },

  listContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40 },
  emptyState: { alignItems: 'center', marginTop: 60 },
  emptyTitle: { marginTop: 16, fontSize: 16, fontFamily: 'Poppins-SemiBold', textAlign: 'center' },
  emptyText: { fontSize: 14, fontFamily: 'Urbanist-Regular', textAlign: 'center', marginTop: 10 },

  presetRow: { gap: 8, paddingBottom: 10 },
  presetBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  presetText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12 },
  rangeBtn: { flex: 1, alignItems: 'center', paddingVertical: 4 },
  rangeText: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  tilesRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  tile: { flex: 1, borderWidth: 1, borderRadius: 14, padding: 14 },
  tileValue: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },

  vendorCard: { borderRadius: 16, borderWidth: 1, padding: 16, marginBottom: 12 },
  vendorHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  vendorIconWrap: { width: 44, height: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  vendorInfo: { flex: 1, minWidth: 0 },
  vendorName: { fontSize: 16, fontFamily: 'Poppins-SemiBold' },
  vendorType: { fontSize: 12, fontFamily: 'Urbanist-Medium', textTransform: 'capitalize' },
  iconBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },

  vendorStats: { flexDirection: 'row', alignItems: 'center', marginTop: 14, paddingTop: 14, borderTopWidth: 1 },
  statItem: { flex: 1 },
  statLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5, marginBottom: 4 },
  statValue: { fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  logBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  logBadgeText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalSheet: { height: '85%', borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', padding: 20, borderBottomWidth: 1 },
  modalTitle: { fontSize: 20, fontFamily: 'Poppins-SemiBold' },
  modalSubtitle: { fontSize: 14, fontFamily: 'Urbanist-Medium' },
  closeBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },

  modalScroll: { padding: 20 },

  activeCycleCard: { borderRadius: 16, borderWidth: 1, padding: 16, marginBottom: 24 },
  cycleHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  cycleCardTitle: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  statusText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase' },
  cycleDates: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 16 },
  cycleDateText: { fontSize: 12, fontFamily: 'Urbanist-Medium' },

  cycleMoneyRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 12, padding: 12 },
  moneyBox: { flex: 1 },
  moneyLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', marginBottom: 4 },
  moneyValue: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  moneyDivider: { width: 1, height: '100%', marginHorizontal: 12 },
  markPaidBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, marginTop: 12 },
  markPaidText: { color: '#10B981', fontSize: 12, fontFamily: 'Urbanist-Bold' },

  noCycleCard: { padding: 20, borderRadius: 12, alignItems: 'center', marginBottom: 24 },
  noCycleText: { fontFamily: 'Urbanist-Medium' },

  sectionTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold', marginBottom: 12 },
  logTable: { borderWidth: 1, borderRadius: 12, marginBottom: 24, overflow: 'hidden' },
  logRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10 },
  logDate: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-Bold' },
  logAmount: { fontSize: 13, fontFamily: 'Poppins-SemiBold', marginRight: 10 },
  logCommission: { fontSize: 12, fontFamily: 'Urbanist-Medium' },

  historyCard: { borderRadius: 12, borderWidth: 1, padding: 14, marginBottom: 10 },
  historyTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  historyCycleNum: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  historyDates: { fontSize: 12, fontFamily: 'Urbanist-Regular', marginBottom: 12 },
  historyMoneyRow: { flexDirection: 'row', justifyContent: 'space-between' },
  historyRevenue: { fontSize: 13, fontFamily: 'Urbanist-Medium' },
  historyCommission: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
});
