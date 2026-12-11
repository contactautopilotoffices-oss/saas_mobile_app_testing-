// @ts-nocheck
import { LightThemeScope } from '@/context/ThemeContext';
import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { LoadingState, ErrorState, EmptyState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import { Colors } from '@/constants/Colors';
import { cafeteriaService } from '@/services/cafeteriaService';
import { CafeteriaRevenueCard } from '@/components/cafeteria/CafeteriaRevenueCard';
import OrgVendorSummaryCard from '@/components/cafeteria/OrgVendorSummaryCard';
import * as haptics from '@/lib/haptics';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { Ionicons } from '@expo/vector-icons';
import { UtensilsCrossed, TrendingUp, Clock, Store, Building2 } from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';

// Org-wide summary (web OrgDashboard VendorSummary): same gate as the server route (canManageOrganization).
const ORG_ADMIN_ROLES = ['org_super_admin', 'org_admin', 'admin', 'owner'];

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function CafeteriaRevenueScreenRoute() {
  return (
    <LightThemeScope>
      <CafeteriaRevenueScreen />
    </LightThemeScope>
  );
}

function CafeteriaRevenueScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user, membership } = useAuth();

  const [month, setMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [showMonthPicker, setShowMonthPicker] = useState(false);

  const monthOptions = useMemo(() => {
    const opts: { label: string; value: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      opts.push({
        value,
        label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      });
    }
    return opts;
  }, []);

  // Resolve user's role for this property
  const userRole = useMemo(() => {
    if (!membership || !propertyId) return '';
    const prop = membership.properties.find((p) => p.id === propertyId);
    return prop?.role?.toLowerCase() || '';
  }, [membership, propertyId]);

  // food_vendor users are vendors too (web always isolates them by user_id).
  const isVendor = userRole === 'vendor' || userRole === 'food_vendor';

  // "This Property / All Properties" for org admins
  const orgId: string | null = membership?.org_id ?? null;
  const canViewOrg = !!orgId && !isVendor
    && (!!membership?.is_master_admin || ORG_ADMIN_ROLES.includes(String(membership?.org_role || '').toLowerCase()));
  const [scope, setScope] = useState<'property' | 'org'>('property');
  const isOrgScope = canViewOrg && scope === 'org';

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useServerQuery(
    [...queryKeys.property.cafeteria(propertyId), month],
    async () => {
      const res = await cafeteriaService.fetchAll(propertyId, month);
      if (!res.success || !res.data) throw new Error(String(res.error || 'Failed to load cafeteria data'));
      return res.data;
    },
    { staleTime: 1000 * 60 * 2, refetchOnMount: true }
  );
  // In the org view a pull refreshes the org summary (OrgVendorSummaryCard's query) instead.
  const refreshScreen = useCallback(
    () => (isOrgScope && orgId
      ? queryClient.refetchQueries({ queryKey: ['org', orgId, 'vendor-summary'] })
      : refetch()),
    [isOrgScope, orgId, queryClient, refetch],
  );
  const { refreshing, onRefresh } = usePullToRefresh(refreshScreen);

  const revenues = data?.revenues ?? [];

  // Vendor role: show only the vendor linked to current user
  const visibleVendors = useMemo(() => {
    const vendors = data?.vendors ?? [];
    if (!isVendor) return vendors;
    return vendors.filter((v) => v.user_id === user?.id);
  }, [data?.vendors, isVendor, user?.id]);

  const mtdRevenue = useMemo(() => {
    const revenues = data?.revenues ?? [];
    return revenues.reduce((sum, r) => sum + (r.revenue_amount || 0), 0);
  }, [data?.revenues]);

  const mtdCommission = useMemo(() => {
    const revenues = data?.revenues ?? [];
    return visibleVendors.reduce((sum, v) => {
      const vendorRevenue = revenues
        .filter((r) => r.vendor_id === v.id)
        .reduce((s, r) => s + (r.revenue_amount || 0), 0);
      return sum + (vendorRevenue * (v.commission_rate || 0)) / 100;
    }, 0);
  }, [data?.revenues, visibleVendors]);

  const handleSaveRevenue = useCallback(async (payload: { vendor_id: string; revenue_date: string; revenue_amount: number }) => {
    const res = await cafeteriaService.submitRevenue({
      property_id: propertyId,
      vendor_id: payload.vendor_id,
      revenue_date: payload.revenue_date,
      revenue_amount: payload.revenue_amount,
    });
    if (!res.success) throw new Error(String(res.error || 'Failed to save'));
    queryClient.invalidateQueries({ queryKey: queryKeys.property.cafeteria(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.cafeteriaAnalytics(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.cafeteriaHistory(propertyId) });
  }, [propertyId, queryClient]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12, borderBottomColor: colors.border }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={moduleBack} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Cafeteria Revenue</Text>
          <TouchableOpacity
            style={[styles.analyticsBtn, { backgroundColor: isDark ? 'rgba(245,158,11,0.15)' : '#fffbeb' }]}
            onPress={() => router.push(`/property/${propertyId}/cafeteria/analytics` as never)}
          >
            <TrendingUp size={18} color="#F59E0B" />
          </TouchableOpacity>
        </View>

        <View style={styles.headerMeta}>
          <TouchableOpacity
            style={[styles.monthPicker, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => setShowMonthPicker(!showMonthPicker)}
          >
            <Ionicons name="calendar-outline" size={16} color={colors.textSecondary} />
            <Text style={[styles.monthText, { color: colors.text }]}>
              {monthOptions.find(m => m.value === month)?.label || month}
            </Text>
            <Ionicons name={showMonthPicker ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
          </TouchableOpacity>
          {showMonthPicker && (
            <View style={[styles.monthDropdown, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {monthOptions.map((opt) => (
                <TouchableOpacity
                  key={opt.value}
                  style={[styles.monthOption, opt.value === month && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }]}
                  onPress={() => { setMonth(opt.value); setShowMonthPicker(false); }}
                >
                  <Text style={[styles.monthOptionText, { color: colors.text }]}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <Text style={[styles.mtdLabel, { color: colors.textSecondary }]}>
            MTD: ₹{Math.round(mtdRevenue).toLocaleString()}
          </Text>
        </View>
      </View>

      <ScrollView
        style={styles.content}
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.card}
          />
        }
      >
        {canViewOrg && (
          <View style={styles.scopeRow}>
            {([['property', 'This Property', UtensilsCrossed], ['org', 'All Properties', Building2]] as const).map(([key, label, Icon]) => {
              const active = scope === key;
              return (
                <TouchableOpacity
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => { if (!active) { haptics.select(); setScope(key); } }}
                  style={[
                    styles.scopeBtn,
                    { backgroundColor: active ? (isDark ? 'rgba(245,158,11,0.18)' : '#fffbeb') : colors.card, borderColor: active ? '#F59E0B' : colors.border },
                  ]}
                >
                  <Icon size={14} color={active ? '#F59E0B' : colors.textSecondary} />
                  <Text style={[styles.scopeText, { color: active ? '#F59E0B' : colors.textSecondary }]}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {isOrgScope && orgId ? (
          <OrgVendorSummaryCard orgId={orgId} />
        ) : (
        <>
        {/* Revenue Widget */}
        <View style={[styles.widget, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.widgetIconWrap}>
            <UtensilsCrossed size={28} color="#F59E0B" />
          </View>
          <View style={styles.widgetContent}>
            <Text style={[styles.widgetLabel, { color: colors.textSecondary }]}>Month to Date Revenue</Text>
            <Text style={[styles.widgetValue, { color: colors.text }]}>₹{Math.round(mtdRevenue).toLocaleString()}</Text>
            <Text style={[styles.widgetSub, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>
              Commission: ₹{Math.round(mtdCommission).toLocaleString()}
            </Text>
          </View>
        </View>

        {/* Action Buttons */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => router.push(`/property/${propertyId}/cafeteria/history` as never)}
          >
            <Clock size={16} color="#F59E0B" />
            <Text style={[styles.actionBtnText, { color: colors.text }]}>History</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => router.push(`/property/${propertyId}/cafeteria/analytics` as never)}
          >
            <TrendingUp size={16} color="#0EA5E9" />
            <Text style={[styles.actionBtnText, { color: colors.text }]}>Analytics</Text>
          </TouchableOpacity>
          {!isVendor && (
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
              onPress={() => router.push(`/property/${propertyId}/vendor` as never)}
            >
              <Store size={16} color={colors.primary || '#708F96'} />
              <Text style={[styles.actionBtnText, { color: colors.text }]}>Vendors</Text>
            </TouchableOpacity>
          )}
        </View>

        {isLoading && !data ? (
          <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
        ) : isError && !data ? (
          <ErrorState
            error={error}
            fallback="We couldn't load cafeteria data. Please try again."
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        ) : !isVendor ? (
          <EmptyState
            icon={<TrendingUp size={40} color={colors.textTertiary} />}
            title="Cafeteria Analytics"
            message="Use the Analytics and History buttons above to view cafeteria insights."
            actionLabel="Manage Vendors & Revenue"
            onAction={() => router.push(`/property/${propertyId}/vendor` as never)}
          />
        ) : visibleVendors.length === 0 ? (
          <EmptyState
            icon={<UtensilsCrossed size={40} color={colors.textTertiary} />}
            title="No shop assigned to you"
            message="Contact your property admin to link your vendor account."
          />
        ) : (
          visibleVendors.map((vendor) => (
            <CafeteriaRevenueCard
              key={vendor.id}
              vendor={vendor}
              revenues={revenues}
              onSaveRevenue={handleSaveRevenue}
              colors={colors}
              isDark={theme === 'dark'}
            />
          ))
        )}
        </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    flex: 1,
    textAlign: 'center',
  },
  analyticsBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    position: 'relative',
    zIndex: 50,
  },
  monthPicker: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  monthText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  monthDropdown: {
    position: 'absolute',
    top: 44,
    left: 16,
    right: 16,
    borderRadius: 14,
    borderWidth: 1,
    zIndex: 100,
    overflow: 'hidden',
  },
  monthOption: {
    padding: 12,
    paddingHorizontal: 16,
  },
  monthOptionText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  mtdLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  content: {
    flex: 1,
  },
  widget: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    padding: 18,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 16,
  },
  widgetIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: 'rgba(245,158,11,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  widgetContent: {
    flex: 1,
  },
  widgetLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  widgetValue: {
    fontFamily: 'Poppins-SemiBold', fontSize: 26,
    marginBottom: 2,
  },
  widgetSub: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  scopeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  scopeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: 44,
  },
  scopeText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 20,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  actionBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    borderRadius: 20,
    borderWidth: 1,
    borderStyle: 'dashed',
    marginTop: 20,
  },
  emptyTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
    marginTop: 16,
    marginBottom: 6,
  },
  manageBtn: {
    marginTop: 16,
    backgroundColor: '#4F6E75',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 14,
  },
  manageBtnText: {
    color: '#fff',
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  emptySub: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
    textAlign: 'center',
  },
});
