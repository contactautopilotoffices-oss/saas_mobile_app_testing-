// @ts-nocheck
import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  RefreshControl,
  Alert,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import {
  waterService,
  WaterReading,
  computeReadingCost,
  istToday,
  addDaysToDateStr,
  monthLabel,
  unitLabel,
} from '@/services/waterService';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { Trash2, ChevronDown, Calendar, Download, CheckSquare, Square } from 'lucide-react-native';
import { LoadingState, ErrorState, EmptyState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { shareTextFile } from '@/components/water/serverFile';

const pad = (n: number) => String(n).padStart(2, '0');

/** "02:30 pm" in IST (web: toLocaleTimeString('en-IN', { hour, minute: '2-digit' })). */
function istTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
  const h24 = ist.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${pad(h12)}:${pad(ist.getUTCMinutes())} ${h24 < 12 ? 'am' : 'pm'}`;
}

const fmtDay = (dateStr: string) =>
  new Date(dateStr + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

export default function WaterHistoryScreen() {
  const { propertyId, sourceId: initialSourceId } = useGlobalSearchParams<{ propertyId: string; sourceId?: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [selectedSourceId, setSelectedSourceId] = useState<string>(initialSourceId || 'all');
  const [showSourcePicker, setShowSourcePicker] = useState(false);

  // Web: date range, default the last 30 days, "to" capped at today (IST here).
  const todayStr = istToday();
  const [fromDate, setFromDate] = useState(() => addDaysToDateStr(istToday(), -30));
  const [toDate, setToDate] = useState(() => istToday());
  const [showFromPicker, setShowFromPicker] = useState(false);
  const [showToPicker, setShowToPicker] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string>('all');

  // Bulk delete (web delete mode)
  const [deleteMode, setDeleteMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const {
    data,
    isLoading,
    isFetching,
    refetch,
  } = useServerQuery(
    [...queryKeys.property.water(propertyId), 'sources'],
    async () => {
      const res = await waterService.fetchSources(propertyId);
      if (!res.success) throw new Error(String(res.error || 'Failed to load water sources'));
      return { sources: res.data ?? [] };
    },
    { staleTime: 1000 * 60 * 2, refetchOnMount: true }
  );

  const sources = data?.sources ?? [];

  const {
    data: readings,
    isLoading: readingsLoading,
    isFetching: readingsFetching,
    isError: readingsError,
    error: readingsErr,
    refetch: refetchReadings,
  } = useServerQuery(
    [...queryKeys.property.water(propertyId), 'history', selectedSourceId, fromDate, toDate],
    async () => {
      const res = await waterService.fetchReadings(propertyId, {
        sourceId: selectedSourceId === 'all' ? undefined : selectedSourceId,
        fromDate,
        toDate,
      });
      if (!res.success || !res.data) throw new Error(String(res.error || 'Failed to load readings'));
      return res.data;
    },
    { staleTime: 1000 * 60 * 2, refetchOnMount: true }
  );

  const refreshAll = useCallback(() => Promise.all([refetch(), refetchReadings()]), [refetch, refetchReadings]);
  const { refreshing, onRefresh } = usePullToRefresh(refreshAll);

  const sortedReadings = useMemo(() => {
    return (readings ?? []).slice().sort((a, b) =>
      (b.reading_date || '').localeCompare(a.reading_date || '')
    );
  }, [readings]);

  // Months present in the loaded range, newest first, with counts (web availableMonths).
  const availableMonths = useMemo(() => {
    const map = new Map<string, number>();
    sortedReadings.forEach(r => {
      const key = (r.reading_date || '').slice(0, 7);
      if (key) map.set(key, (map.get(key) || 0) + 1);
    });
    return Array.from(map.entries()).map(([key, count]) => ({ key, count, label: monthLabel(key) }));
  }, [sortedReadings]);

  const filteredReadings = useMemo(() => {
    if (selectedMonth === 'all') return sortedReadings;
    return sortedReadings.filter(r => (r.reading_date || '').startsWith(selectedMonth));
  }, [sortedReadings, selectedMonth]);

  const totals = useMemo(() => filteredReadings.reduce(
    (acc, r) => ({ qty: acc.qty + (Number(r.quantity) || 0), cost: acc.cost + computeReadingCost(r) }),
    { qty: 0, cost: 0 }
  ), [filteredReadings]);

  const sourceOf = (r: WaterReading) => {
    const s = sources.find(x => x.id === r.source_id);
    return { name: r.source?.name || s?.name || 'Unknown', type: r.source?.source_type || s?.source_type };
  };

  const invalidateAll = () => {
    refetchReadings();
    refetch();
    // A deleted reading changes the dashboard and analytics totals too.
    queryClient.invalidateQueries({ queryKey: queryKeys.property.water(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
  };

  const handleDelete = (reading: WaterReading) => {
    Alert.alert(
      'Delete Reading?',
      'Are you sure you want to delete this reading entry?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await waterService.deleteReading(reading.id);
            if (!res.success) toast.fromError(res.error, "Couldn't delete the reading.");
            invalidateAll();
          }
        }
      ]
    );
  };

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const allFilteredSelected = filteredReadings.length > 0 && filteredReadings.every(r => selected.has(r.id));
  const toggleSelectAll = () => {
    setSelected(allFilteredSelected ? new Set() : new Set(filteredReadings.map(r => r.id)));
  };

  const handleBulkDelete = () => {
    if (selected.size === 0) return;
    Alert.alert(
      'Delete Readings?',
      `Delete ${selected.size} selected reading(s)? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setIsBulkDeleting(true);
            let deleted = 0;
            let failed = 0;
            for (const id of Array.from(selected)) {
              const res = await waterService.deleteReading(id);
              if (res.success) deleted++; else failed++;
            }
            setSelected(new Set());
            setDeleteMode(false);
            setIsBulkDeleting(false);
            invalidateAll();
            if (failed > 0) toast.warning(`Deleted ${deleted} reading(s)`, `${failed} couldn't be deleted.`);
            else toast.success(`Deleted ${deleted} reading(s)`);
          },
        },
      ]
    );
  };

  // Same columns as web handleExportCSV.
  const handleExportCSV = async () => {
    if (filteredReadings.length === 0) {
      toast.info('Nothing to export', 'There are no readings in the current view.');
      return;
    }
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = ['Date', 'Source Name', 'Type', 'Quantity', 'Cost (INR)', 'Logged By', 'Log Time'];
    const rows = filteredReadings.map(r => {
      const src = sourceOf(r);
      return [
        r.reading_date,
        q(src.name),
        src.type === 'jar' ? 'Jars' : 'Tanker Loads',
        Number(r.quantity) || 0,
        computeReadingCost(r),
        q((r as any).user?.full_name || 'System'),
        istTime(r.created_at),
      ];
    });
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    try {
      await shareTextFile(csv, `Water_History_${fromDate}_to_${toDate}.csv`);
    } catch (e: any) {
      toast.fromError(e, "Couldn't create the CSV file.");
    }
  };

  const renderItem = ({ item }: { item: WaterReading }) => {
    const src = sourceOf(item);
    // Stored cost, as the web shows it (0 when no tariff was effective on that date).
    const displayCost = computeReadingCost(item);
    const isSelected = selected.has(item.id);
    const RowWrap: any = deleteMode ? TouchableOpacity : View;
    return (
      <RowWrap
        onPress={deleteMode ? () => toggleSelect(item.id) : undefined}
        style={[
          styles.row,
          { backgroundColor: colors.card, borderColor: colors.border },
          isSelected && { borderColor: '#ef4444', backgroundColor: isDark ? 'rgba(239,68,68,0.1)' : '#fef2f2' },
        ]}
      >
        {deleteMode && (
          <View style={{ marginRight: 10 }}>
            {isSelected ? <CheckSquare size={20} color="#ef4444" /> : <Square size={20} color={colors.textTertiary} />}
          </View>
        )}
        <View style={styles.rowLeft}>
          <Text style={[styles.rowDate, { color: colors.text }]}>{fmtDay(item.reading_date)}</Text>
          <Text style={[styles.rowSource, { color: colors.textSecondary }]}>
            {src.name}
            {(item as any).user?.full_name ? ` · ${(item as any).user.full_name}` : ''}
            {item.created_at ? ` · ${istTime(item.created_at)}` : ''}
          </Text>
        </View>
        <View style={styles.rowRight}>
          <View style={styles.rowMeta}>
            <Text style={[styles.rowQty, { color: colors.text }]}>
              {(Number(item.quantity) || 0).toLocaleString()} {unitLabel(src.type)}
            </Text>
            <Text style={[styles.rowCost, { color: (isDark ? '#10B981' : '#047857') }]}>{displayCost ? `₹${displayCost.toLocaleString()}` : '-'}</Text>
          </View>
          {!deleteMode && (
            <TouchableOpacity onPress={() => handleDelete(item)} style={styles.deleteBtn} accessibilityLabel="Delete entry">
              <Trash2 size={16} color="#ef4444" />
            </TouchableOpacity>
          )}
        </View>
      </RowWrap>
    );
  };

  const chipStyle = (active: boolean) => [
    styles.chip,
    { borderColor: active ? '#0EA5E9' : colors.border, backgroundColor: active ? '#0EA5E9' : colors.card },
  ];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.header, { paddingTop: insets.top + 12, borderBottomColor: colors.border }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Water History</Text>
          <TouchableOpacity onPress={handleExportCSV} style={styles.backBtn} accessibilityLabel="Export CSV">
            <Download size={20} color={colors.text} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.filterWrap}>
        <TouchableOpacity
          style={[styles.sourcePicker, { backgroundColor: colors.card, borderColor: colors.border }]}
          onPress={() => setShowSourcePicker(!showSourcePicker)}
        >
          <Text style={[styles.sourcePickerText, { color: colors.text }]}>
            {selectedSourceId === 'all' ? 'All Sources' : sources.find(s => s.id === selectedSourceId)?.name || 'Select Source'}
          </Text>
          <ChevronDown size={16} color={colors.textSecondary} />
        </TouchableOpacity>
        {showSourcePicker && (
          <View style={[styles.pickerDropdown, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <TouchableOpacity
              style={[styles.pickerOption, selectedSourceId === 'all' && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }]}
              onPress={() => { setSelectedSourceId('all'); setShowSourcePicker(false); setSelected(new Set()); }}
            >
              <Text style={[styles.pickerOptionText, { color: colors.text }]}>All Sources</Text>
            </TouchableOpacity>
            {sources.map(s => (
              <TouchableOpacity
                key={s.id}
                style={[styles.pickerOption, selectedSourceId === s.id && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }]}
                onPress={() => { setSelectedSourceId(s.id); setShowSourcePicker(false); setSelected(new Set()); }}
              >
                <Text style={[styles.pickerOptionText, { color: colors.text }]}>{s.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Date range */}
        <View style={[styles.rangeRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Calendar size={16} color={colors.textSecondary} />
          <TouchableOpacity onPress={() => { setShowToPicker(false); setShowFromPicker(true); }} style={styles.rangeBtn}>
            <Text style={[styles.rangeText, { color: colors.text }]}>{fmtDay(fromDate)}</Text>
          </TouchableOpacity>
          <Text style={{ fontFamily: 'Urbanist-Bold', color: isDark ? colors.textTertiary : colors.textSecondary }}>to</Text>
          <TouchableOpacity onPress={() => { setShowFromPicker(false); setShowToPicker(true); }} style={styles.rangeBtn}>
            <Text style={[styles.rangeText, { color: colors.text }]}>{fmtDay(toDate)}</Text>
          </TouchableOpacity>
        </View>

        <CustomDatePicker
          visible={showFromPicker}
          selectedDate={fromDate}
          onSelect={(date) => {
            const next = date > toDate ? toDate : date;
            setFromDate(next);
            setSelectedMonth('all');
            setSelected(new Set());
            setShowFromPicker(false);
          }}
          onClose={() => setShowFromPicker(false)}
          colors={colors}
        />
        <CustomDatePicker
          visible={showToPicker}
          selectedDate={toDate}
          onSelect={(date) => {
            let next = date > todayStr ? todayStr : date;
            if (next < fromDate) next = fromDate;
            setToDate(next);
            setSelectedMonth('all');
            setSelected(new Set());
            setShowToPicker(false);
          }}
          onClose={() => setShowToPicker(false)}
          colors={colors}
        />

        {/* Month filter */}
        {availableMonths.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <TouchableOpacity style={chipStyle(selectedMonth === 'all')} onPress={() => { setSelectedMonth('all'); setSelected(new Set()); }}>
              <Text style={[styles.chipText, { color: selectedMonth === 'all' ? '#fff' : colors.text }]}>All</Text>
            </TouchableOpacity>
            {availableMonths.map(m => (
              <TouchableOpacity
                key={m.key}
                style={chipStyle(selectedMonth === m.key)}
                onPress={() => { setSelectedMonth(m.key); setSelected(new Set()); }}
              >
                <Text style={[styles.chipText, { color: selectedMonth === m.key ? '#fff' : colors.text }]}>
                  {m.label} ({m.count})
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Bulk delete bar */}
        <View style={styles.bulkRow}>
          <TouchableOpacity
            style={[styles.bulkBtn, { borderColor: deleteMode ? '#ef4444' : colors.border, backgroundColor: deleteMode ? '#ef4444' : colors.card }]}
            onPress={() => { setDeleteMode(!deleteMode); setSelected(new Set()); }}
          >
            <Trash2 size={14} color={deleteMode ? '#fff' : colors.text} />
            <Text style={[styles.bulkText, { color: deleteMode ? '#fff' : colors.text }]}>{deleteMode ? 'Cancel' : 'Select'}</Text>
          </TouchableOpacity>
          {deleteMode && (
            <TouchableOpacity style={[styles.bulkBtn, { borderColor: colors.border, backgroundColor: colors.card }]} onPress={toggleSelectAll}>
              {allFilteredSelected ? <CheckSquare size={14} color={colors.text} /> : <Square size={14} color={colors.text} />}
              <Text style={[styles.bulkText, { color: colors.text }]}>
                {selectedMonth === 'all' ? 'All' : monthLabel(selectedMonth)}
              </Text>
            </TouchableOpacity>
          )}
          {deleteMode && selected.size > 0 && (
            <TouchableOpacity
              style={[styles.bulkBtn, { borderColor: '#dc2626', backgroundColor: '#dc2626' }]}
              onPress={handleBulkDelete}
              disabled={isBulkDeleting}
            >
              {isBulkDeleting ? <ActivityIndicator size="small" color="#fff" /> : <Trash2 size={14} color="#fff" />}
              <Text style={[styles.bulkText, { color: '#fff' }]}>Delete {selected.size}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {(isLoading && !data) || (readingsLoading && !readings) ? (
        <LoadingState variant="list" count={6} />
      ) : readingsError && !readings ? (
        <ErrorState
          error={readingsErr}
          fallback="We couldn't load water readings. Please try again."
          onRetry={() => refreshAll()}
          retrying={readingsFetching}
        />
      ) : (
        <FlashList
          data={filteredReadings}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          extraData={{ deleteMode, size: selected.size, selected }}
          contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 120 }}
          estimatedItemSize={80}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
            />
          }
          ListHeaderComponent={
            <Text style={[styles.emptyText, { color: colors.textSecondary, marginBottom: 8 }]}>
              {filteredReadings.length} entries · {totals.qty.toLocaleString()} units · ₹{totals.cost.toLocaleString()}
            </Text>
          }
          ListEmptyComponent={
            <EmptyState icon="water-outline" title="No readings found" message="Try a different date range or source." compact />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1 },
  headerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backBtn: { width: 36, height: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  filterWrap: { padding: 16, paddingBottom: 8, zIndex: 10, gap: 10 },
  sourcePicker: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderRadius: 14, borderWidth: 1 },
  sourcePickerText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  pickerDropdown: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  pickerOption: { padding: 12, paddingHorizontal: 16 },
  pickerOptionText: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  rangeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: 1 },
  rangeBtn: { flex: 1, paddingVertical: 4, alignItems: 'center' },
  rangeText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  chipText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  bulkRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  bulkBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  bulkText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderRadius: 16, borderWidth: 1, marginBottom: 10 },
  rowLeft: { flex: 1 },
  rowDate: { fontFamily: 'Urbanist-Bold', fontSize: 15, marginBottom: 4 },
  rowSource: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowMeta: { alignItems: 'flex-end' },
  rowQty: { fontFamily: 'Urbanist-Bold', fontSize: 13, marginBottom: 2 },
  rowCost: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  deleteBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(239,68,68,0.1)', justifyContent: 'center', alignItems: 'center' },
  empty: { paddingVertical: 60, alignItems: 'center' },
  emptyText: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
});
