// @ts-nocheck
'use client';

import React, { useState, useCallback, useMemo } from 'react';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  Alert
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/utils/supabase/client';
import { serverApi } from '@/lib/serverApi';
import { GlassTile } from './DashboardComponents';
import WeatherBackground from './WeatherBackground';
import GlobalNavigationDrawer from '@/components/shared/GlobalNavigationDrawer';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { Colors } from '@/constants/Colors';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { cafeteriaService, istTodayStr } from '@/services/cafeteriaService';
import { VendorFormModal } from '@/components/cafeteria/VendorFormModal';
import { VendorExportModal } from '@/components/cafeteria/VendorExportModal';
import { VendorPaymentModal } from '@/components/cafeteria/VendorPaymentModal';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
import { LoadingState } from '@/components/ui/StateViews';
interface VendorProfile {
  id: string;
  shop_name: string;
  owner_name: string | null;
  commission_rate: number;
  property_id: string;
}

interface CommissionCycle {
  id: string;
  cycle_number: number;
  cycle_start: string;
  cycle_end: string;
  total_revenue: number;
  commission_due: number;
  status: string;
}

type Tab = 'portal' | 'history' | 'shops';

const monthStartStr = () => `${istTodayStr().slice(0, 7)}-01`;
const entryDay = (e: any) => e.revenue_date || e.entry_date;
const fmtLong = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtShort = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const NO_VENDORS: VendorProfile[] = [];
const NO_ENTRIES: any[] = [];

export default function FoodVendorDashboard({ propertyId }: { propertyId?: string }) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const { user } = useAuth();
  const supabase = createClient();
  const insets = useSafeAreaInsets();
  const pickerColors = Colors.dark;

  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const [tab, setTab] = useState<Tab>('portal');

  const [activeShopId, setActiveShopId] = useState<string | null>(null);

  const [revenue, setRevenue] = useState('');
  // Entry date is the IST calendar day; "Record Missing Date" picks an earlier one.
  const [entryDate, setEntryDate] = useState(() => istTodayStr());
  const [showEntryPicker, setShowEntryPicker] = useState(false);


  // History tab: date range with filtered totals (web isFiltered startDate/endDate).
  const [rangeStart, setRangeStart] = useState(monthStartStr);
  const [rangeEnd, setRangeEnd] = useState(() => istTodayStr());
  const [rangePicker, setRangePicker] = useState<null | 'start' | 'end'>(null);

  const [showDrawer, setShowDrawer] = useState(false);
  const [showAddShop, setShowAddShop] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showPayment, setShowPayment] = useState(false);

  // -- Queries (all rooted at 'food-vendor') --
  const vendorsKey = ['food-vendor', user?.id, 'shops'] as const;
  const vendorsQuery = useServerQuery<VendorProfile[]>(
    vendorsKey as any,
    async () => {
      const { data: vendorsData, error } = await supabase
        .from('vendors')
        .select('*')
        .eq('user_id', user?.id)
        .order('shop_name', { ascending: true });
      if (error) {
        console.error('Error fetching vendors:', error);
        throw error;
      }
      return (vendorsData ?? []) as VendorProfile[];
    },
    { enabled: !!user?.id }
  );
  const vendors = vendorsQuery.data ?? NO_VENDORS;
  // Keep the chosen shop while it still exists, otherwise fall back to the first.
  const vendor: VendorProfile | null = vendors.find((v) => v.id === activeShopId) ?? vendors[0] ?? null;
  const loading = !user || vendorsQuery.isLoading;

  // Cycle through the vendor endpoint (checks the vendor owns the shop).
  const cycleQuery = useServerQuery<CommissionCycle | null>(
    ['food-vendor', vendor?.id, 'cycle'] as any,
    async () => {
      const res = await cafeteriaService.fetchCycles(vendor!.id);
      if (!res.success) {
        console.error('Error fetching cycle:', res.error);
        throw new Error(res.error || 'Failed to load commission cycle');
      }
      return (res.data?.current_cycle as any) ?? null;
    },
    { enabled: !!vendor?.id }
  );
  const currentCycle = cycleQuery.data ?? null;

  const historyQuery = useServerQuery<any[]>(
    ['food-vendor', vendor?.id, 'revenues', vendor?.property_id, rangeStart, rangeEnd] as any,
    async () => {
      const res = await cafeteriaService.fetchRevenues(vendor!.property_id, {
        vendorId: vendor!.id,
        fromDate: rangeStart,
        toDate: rangeEnd,
      });
      if (!res.success) {
        console.error('Error fetching history:', res.error);
        throw new Error(res.error || 'Failed to load revenue history');
      }
      return (res.data ?? []).slice().sort((a, b) => String(entryDay(b)).localeCompare(String(entryDay(a))));
    },
    // Changing the date range keeps the current list visible until the new one lands.
    { enabled: !!vendor?.id && !!vendor?.property_id, placeholderData: keepPreviousData }
  );
  const history = historyQuery.data ?? NO_ENTRIES;
  const historyLoading = historyQuery.isLoading;
  const historyError = historyQuery.error?.message;

  const { refetch: refetchVendors } = vendorsQuery;
  const { refetch: refetchCycle } = cycleQuery;
  const { refetch: refetchHistory } = historyQuery;
  const refreshAll = useCallback(async () => {
    const jobs: Promise<unknown>[] = [refetchVendors()];
    if (vendor?.id) jobs.push(refetchCycle(), refetchHistory());
    await Promise.all(jobs);
  }, [refetchVendors, refetchCycle, refetchHistory, vendor?.id]);
  const { refreshing, onRefresh } = usePullToRefresh(refreshAll);

  const rangeTotals = useMemo(() => {
    const total = history.reduce((s, e) => s + (Number(e.revenue_amount) || 0), 0);
    return { total, commission: total * ((Number(vendor?.commission_rate) || 0) / 100), count: history.length };
  }, [history, vendor]);

  const handleSubmitRevenue = async () => {
    if (!revenue || isNaN(Number(revenue)) || Number(revenue) <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid revenue amount.');
      return;
    }

    if (!vendor) return;

    setSubmitting(true);
    try {
      // No "already submitted" block: like the web, a second entry for the same
      // day overwrites it (the server upserts on vendor + entry_date and moves the
      // cycle total by the difference).
      // Through the mobile server: it checks the vendor owns this row, fills
      // organization/property and updates the running commission cycle
      const { error } = await serverApi.post('/api/cafeteria/revenue', {
        property_id: vendor.property_id,
        vendor_id: vendor.id,
        revenue_amount: Number(revenue),
        revenue_date: entryDate,
      });

      if (error) throw new Error(error.message);

      Alert.alert('Success', 'Revenue recorded successfully!');
      setRevenue('');
      setEntryDate(istTodayStr());
      // Revenue moves the running cycle total and the history list.
      queryClient.invalidateQueries({ queryKey: ['food-vendor', vendor.id] });
    } catch (err) {
      console.error('Submit error:', err);
      Alert.alert('Error', 'Failed to record revenue.');
    } finally {
      setSubmitting(false);
    }
  };

  // Web VendorPaymentModal -> handlePaymentComplete (payments POST against the cycle).
  const handlePay = async ({ method, amount }: { method: string; amount: number }) => {
    if (!vendor || !currentCycle) throw new Error('No active commission cycle');
    const res = await cafeteriaService.recordPayment(vendor.id, { cycle_id: currentCycle.id, amount, gateway_name: method });
    if (!res.success) throw new Error(res.error || 'Payment recording failed');
    queryClient.invalidateQueries({ queryKey: ['food-vendor', vendor.id, 'cycle'] });
  };

  if (loading) {
    return (
      <View style={{ flex: 1 }}>
        <LoadingState variant="cards" count={4} />
      </View>
    );
  }

  const today = istTodayStr();
  const commissionDue = Number(currentCycle?.commission_due) || 0;
  const shopPropertyId = vendor?.property_id || propertyId;

  const renderEntry = (entry: any, idx: number) => (
    <GlassTile key={entry.id || idx} style={styles.historyRow}>
      <View style={styles.historyLeft}>
        <View style={styles.historyIcon}>
          <Ionicons name="receipt-outline" size={20} color={tp.text} />
        </View>
        <View>
          <Text style={styles.historyDate}>{fmtShort(entryDay(entry))}</Text>
          <Text style={styles.historyStatus}>
            {entry.created_at
              ? `Submitted ${new Date(entry.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
              : entry.status || 'recorded'}
          </Text>
        </View>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={styles.historyAmount}>₹{Number(entry.revenue_amount).toLocaleString('en-IN')}</Text>
        <Text style={styles.historyStatus}>
          C: ₹{((Number(entry.revenue_amount) * (Number(vendor?.commission_rate) || 10)) / 100).toLocaleString('en-IN')}
        </Text>
      </View>
    </GlassTile>
  );

  return (
    <View style={styles.container}>
      <WeatherBackground condition="clear" />

      <View style={[styles.header, { paddingTop: Math.max(insets.top, 20) }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={() => setShowDrawer(true)} style={styles.menuBtn}>
            <Ionicons name="menu" size={28} color={tp.text} />
          </TouchableOpacity>
          <View>
            <Text style={styles.greeting}>Food Vendor</Text>
            <Text style={styles.shopName}>
              {vendor?.shop_name || (vendorsQuery.error ? 'Could not load shops' : 'No Shop Found')}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setShowExport(true)} style={styles.menuBtn} disabled={!vendor} accessibilityLabel="Export revenue">
            <Ionicons name="download-outline" size={22} color={vendor ? tp.text : tp.icon(0.3)} />
          </TouchableOpacity>
        </View>

        <View style={styles.tabRow}>
          {(['portal', 'history', 'shops'] as Tab[]).map(t => (
            <TouchableOpacity key={t} style={[styles.tabBtn, tab === t && styles.tabBtnActive]} onPress={() => setTab(t)}>
              <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
                {t === 'portal' ? 'Portal' : t === 'history' ? 'History' : 'My Shops'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tp.text} />
        }
        keyboardShouldPersistTaps="handled"
      >
        {tab === 'portal' && (
          <>
            <Animated.View entering={FadeInUp.delay(100).springify()}>
              <GlassTile style={styles.entryCard}>
                <Text style={styles.cardTitle}>{entryDate === today ? "Record Today's Revenue" : 'Record Revenue'}</Text>
                <TouchableOpacity onPress={() => setShowEntryPicker(!showEntryPicker)} style={styles.dateChip}>
                  <Ionicons name="calendar-outline" size={14} color={tp.icon(0.8)} />
                  <Text style={styles.dateChipText}>{fmtLong(entryDate)}</Text>
                  <Ionicons name="chevron-down" size={14} color={tp.icon(0.8)} />
                </TouchableOpacity>
                <View style={{ width: '100%' }}>
                  <CustomDatePicker
                    visible={showEntryPicker}
                    selectedDate={entryDate}
                    onSelect={(d) => { setEntryDate(d > today ? today : d); setShowEntryPicker(false); }}
                    onClose={() => setShowEntryPicker(false)}
                    colors={pickerColors}
                  />
                </View>

                <View style={styles.inputContainer}>
                  <Text style={styles.currencySymbol}>₹</Text>
                  <TextInput
                    style={styles.revenueInput}
                    value={revenue}
                    onChangeText={setRevenue}
                    keyboardType="numeric"
                    placeholder="0.00"
                    placeholderTextColor={tp.dk('#ffffff50', '#9CA3AF')}
                  />
                </View>

                <TouchableOpacity
                  style={[styles.submitBtn, (submitting || !vendor) && { opacity: 0.7 }]}
                  onPress={handleSubmitRevenue}
                  disabled={submitting || !vendor}
                >
                  {submitting ? (
                    <ActivityIndicator color={tp.text} />
                  ) : (
                    <Text style={styles.submitBtnText}>Submit Revenue</Text>
                  )}
                </TouchableOpacity>
              </GlassTile>
            </Animated.View>

            <Animated.View entering={FadeInUp.delay(200).springify()}>
              <GlassTile style={styles.cycleCard}>
                <View style={styles.cycleHeader}>
                  <Ionicons name="calendar-outline" size={20} color={tp.accent('#60A5FA')} />
                  <Text style={styles.cycleTitle}>
                    Current Commission Cycle{currentCycle ? ` (C${currentCycle.cycle_number})` : ''}
                  </Text>
                </View>

                {currentCycle ? (
                  <>
                    <Text style={[styles.historyStatus, { marginBottom: 12 }]}>
                      {fmtShort(currentCycle.cycle_start)} – {fmtShort(currentCycle.cycle_end)}
                    </Text>
                    <View style={styles.cycleStats}>
                      <View style={styles.statBox}>
                        <Text style={styles.statLabel}>Revenue so far</Text>
                        <Text style={styles.statValue}>₹{(Number(currentCycle.total_revenue) || 0).toLocaleString('en-IN')}</Text>
                      </View>
                      <View style={styles.divider} />
                      <View style={styles.statBox}>
                        <Text style={styles.statLabel}>Commission ({vendor?.commission_rate}%)</Text>
                        <Text style={[styles.statValue, { color: tp.accent('#F87171') }]}>
                          ₹{commissionDue.toLocaleString('en-IN')}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      style={[styles.payBtn, !(commissionDue > 0) && { opacity: 0.4 }]}
                      disabled={!(commissionDue > 0)}
                      onPress={() => setShowPayment(true)}
                    >
                      <Ionicons name="wallet-outline" size={18} color={tp.text} />
                      <Text style={styles.submitBtnText}>Pay Commission</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <Text style={styles.noCycleText}>{cycleQuery.error ? cycleQuery.error.message : 'No active cycle'}</Text>
                )}
              </GlassTile>
            </Animated.View>

            <Animated.View entering={FadeInUp.delay(300).springify()}>
              <View style={styles.sectionRow}>
                <Text style={styles.historySectionTitle}>Recent Entries</Text>
                <TouchableOpacity onPress={() => setTab('history')}>
                  <Text style={styles.linkText}>View History</Text>
                </TouchableOpacity>
              </View>
              {history.length > 0 ? (
                history.slice(0, 5).map(renderEntry)
              ) : (
                <Text style={styles.noHistoryText}>{historyError || 'No revenue entries this period.'}</Text>
              )}
            </Animated.View>
          </>
        )}

        {tab === 'history' && (
          <>
            <GlassTile style={styles.filterCard}>
              <Text style={styles.statLabel}>Period</Text>
              <View style={styles.rangeRow}>
                <TouchableOpacity style={styles.rangeBtn} onPress={() => setRangePicker('start')}>
                  <Text style={styles.rangeText}>{fmtShort(rangeStart)}</Text>
                </TouchableOpacity>
                <Text style={styles.statLabel}>to</Text>
                <TouchableOpacity style={styles.rangeBtn} onPress={() => setRangePicker('end')}>
                  <Text style={styles.rangeText}>{fmtShort(rangeEnd)}</Text>
                </TouchableOpacity>
                {(rangeStart !== monthStartStr() || rangeEnd !== today) && (
                  <TouchableOpacity
                    onPress={() => { setRangeStart(monthStartStr()); setRangeEnd(istTodayStr()); }}
                    accessibilityLabel="Reset filter"
                  >
                    <Ionicons name="close-circle" size={20} color={tp.icon(0.7)} />
                  </TouchableOpacity>
                )}
              </View>
              <CustomDatePicker
                visible={rangePicker !== null}
                selectedDate={rangePicker === 'start' ? rangeStart : rangeEnd}
                onSelect={(d) => {
                  const capped = d > today ? today : d;
                  if (rangePicker === 'start') {
                    setRangeStart(capped);
                    if (capped > rangeEnd) setRangeEnd(capped);
                  } else {
                    setRangeEnd(capped < rangeStart ? rangeStart : capped);
                  }
                  setRangePicker(null);
                }}
                onClose={() => setRangePicker(null)}
                colors={pickerColors}
              />
              <View style={[styles.cycleStats, { marginTop: 16 }]}>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>Revenue ({rangeTotals.count} days)</Text>
                  <Text style={styles.statValue}>₹{rangeTotals.total.toLocaleString('en-IN')}</Text>
                </View>
                <View style={styles.divider} />
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>Commission ({vendor?.commission_rate ?? 0}%)</Text>
                  <Text style={[styles.statValue, { color: tp.accent('#F87171') }]}>
                    ₹{Number(rangeTotals.commission.toFixed(2)).toLocaleString('en-IN')}
                  </Text>
                </View>
              </View>
            </GlassTile>

            <View style={styles.actionRow}>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => { setTab('portal'); setShowEntryPicker(true); }}
                disabled={!vendor}
              >
                <Ionicons name="add" size={18} color={tp.text} />
                <Text style={styles.secondaryText}>Record Missing Date</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => setShowExport(true)} disabled={!vendor}>
                <Ionicons name="download-outline" size={18} color={tp.text} />
                <Text style={styles.secondaryText}>Export</Text>
              </TouchableOpacity>
            </View>

            {historyLoading ? (
              <LoadingState variant="list" count={3} style={{ paddingHorizontal: 0 }} />
            ) : history.length > 0 ? (
              history.map(renderEntry)
            ) : (
              <Text style={styles.noHistoryText}>{historyError || 'No history entries found.'}</Text>
            )}
          </>
        )}

        {tab === 'shops' && (
          <>
            <View style={styles.sectionRow}>
              <Text style={styles.historySectionTitle}>My Shops</Text>
              <TouchableOpacity onPress={() => setShowAddShop(true)} disabled={!shopPropertyId}>
                <Text style={styles.linkText}>+ Add Shop</Text>
              </TouchableOpacity>
            </View>
            {vendors.length === 0 ? (
              <Text style={styles.noHistoryText}>
                {vendorsQuery.error ? 'Could not load shops: ' + vendorsQuery.error.message : 'No shop is linked to your account yet.'}
              </Text>
            ) : (
              vendors.map(v => {
                const active = v.id === vendor?.id;
                return (
                  <TouchableOpacity key={v.id} onPress={() => { setActiveShopId(v.id); setTab('portal'); }}>
                    <GlassTile style={StyleSheet.flatten([styles.historyRow, active && { borderColor: '#818CF8', borderWidth: 1 }])}>
                      <View style={styles.historyLeft}>
                        <View style={styles.historyIcon}>
                          <Ionicons name="storefront-outline" size={20} color={tp.text} />
                        </View>
                        <View>
                          <Text style={styles.historyDate}>{v.shop_name}</Text>
                          <Text style={styles.historyStatus}>{v.commission_rate}% commission</Text>
                        </View>
                      </View>
                      {active ? (
                        <Ionicons name="checkmark-circle" size={22} color={tp.accent('#818CF8')} />
                      ) : (
                        <Ionicons name="chevron-forward" size={20} color={tp.icon(0.5)} />
                      )}
                    </GlassTile>
                  </TouchableOpacity>
                );
              })
            )}
          </>
        )}

        <View style={{ height: 100 }} />
      </ScrollView>

      <GlobalNavigationDrawer
        visible={showDrawer}
        onClose={() => setShowDrawer(false)}
        propertyId={propertyId}
      />

      {shopPropertyId && (
        <VendorFormModal
          visible={showAddShop}
          onClose={() => setShowAddShop(false)}
          propertyId={shopPropertyId}
          isVendorMode
          onSuccess={() => queryClient.invalidateQueries({ queryKey: vendorsKey as any })}
          colors={pickerColors}
          isDark
        />
      )}

      {vendor && (
        <VendorExportModal
          visible={showExport}
          onClose={() => setShowExport(false)}
          propertyId={vendor.property_id}
          vendorId={vendor.id}
          colors={pickerColors}
        />
      )}

      <VendorPaymentModal
        visible={showPayment}
        onClose={() => setShowPayment(false)}
        amountDue={commissionDue}
        vendorName={vendor?.shop_name || ''}
        onPay={handlePay}
      />
    </View>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: tp.screen('#07090e'),
  },
  centerContainer: {
    flex: 1,
    backgroundColor: tp.screen('#07090e'),
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    zIndex: 10,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  menuBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: tp.fill(0.1),
    justifyContent: 'center',
    alignItems: 'center',
  },
  greeting: {
    color: tp.ink(0.7),
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    textAlign: 'center',
  },
  shopName: {
    color: tp.text,
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    textAlign: 'center',
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: tp.fill(0.08),
    borderRadius: 14,
    padding: 4,
    marginTop: 16,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#4F46E5',
  },
  tabText: {
    color: tp.ink(0.6),
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  scrollContent: {
    padding: 20,
  },
  entryCard: {
    padding: 24,
    marginBottom: 20,
    alignItems: 'center',
  },
  cardTitle: {
    color: tp.text,
    fontFamily: 'Poppins-SemiBold', fontSize: 22,
    marginBottom: 8,
  },
  dateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: tp.fill(0.08),
    marginBottom: 20,
  },
  dateChipText: {
    color: tp.ink(0.85),
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: tp.fill(0.05),
    borderRadius: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: tp.line(0.1),
    width: '100%',
  },
  currencySymbol: {
    color: tp.text,
    fontFamily: 'Poppins-SemiBold', fontSize: 32,
    marginRight: 10,
  },
  revenueInput: {
    flex: 1,
    color: tp.text,
    fontFamily: 'Poppins-Bold', fontSize: 40,
  },
  submitBtn: {
    backgroundColor: '#4F46E5',
    width: '100%',
    paddingVertical: 16,
    borderRadius: 16,
    alignItems: 'center',
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold', fontSize: 17,
  },
  payBtn: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#059669',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
  cycleCard: {
    padding: 20,
    marginBottom: 24,
  },
  cycleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  cycleTitle: {
    color: tp.text,
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
    marginLeft: 8,
  },
  cycleStats: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statBox: {
    flex: 1,
  },
  statLabel: {
    color: tp.ink(0.6),
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    marginBottom: 4,
  },
  statValue: {
    color: tp.text,
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
  },
  divider: {
    width: 1,
    height: 40,
    backgroundColor: tp.fill(0.1),
    marginHorizontal: 16,
  },
  noCycleText: {
    color: tp.ink(0.5),
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    fontStyle: 'italic',
  },
  sectionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  linkText: {
    color: tp.accent('#A5B4FC'),
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  historySectionTitle: {
    color: tp.text,
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    marginLeft: 4,
  },
  filterCard: {
    padding: 18,
    marginBottom: 16,
  },
  rangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rangeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: tp.fill(0.08),
    alignItems: 'center',
  },
  rangeText: {
    color: tp.text,
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(79,70,229,0.6)',
  },
  secondaryText: {
    color: tp.text,
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    marginBottom: 12,
  },
  historyLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  historyIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: tp.fill(0.1),
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  historyDate: {
    color: tp.text,
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
    marginBottom: 2,
  },
  historyStatus: {
    color: tp.ink(0.5),
    fontFamily: 'Urbanist-Regular', fontSize: 12,
  },
  historyAmount: {
    color: tp.text,
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
  },
  noHistoryText: {
    color: tp.ink(0.5),
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    textAlign: 'center',
    marginTop: 20,
  }
});
const useStyles = createThemedStyles(makeStyles);
