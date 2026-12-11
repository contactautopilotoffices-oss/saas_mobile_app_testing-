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
  Alert,
  ActivityIndicator,
} from 'react-native';
import { LoadingState, ErrorState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { waterService, WaterSource, WaterTariff, computeReadingCost, monthLabel } from '@/services/waterService';
import { MonthPickerModal } from '@/components/water/MonthPickerModal';
import { downloadServerFile, pickSpreadsheet, uploadServerFile, XLSX_MIME } from '@/components/water/serverFile';
import { WaterLoggerCard } from '@/components/water/WaterLoggerCard';
import { WaterSourceModal } from '@/components/water/WaterSourceModal';
import { WaterTariffModal } from '@/components/water/WaterTariffModal';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { Ionicons } from '@expo/vector-icons';
import { Droplets, TrendingUp, Plus, Coins, Clock, Upload, FileDown, Download } from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { LiveWaterSphere } from '@/components/dashboard/DashboardComponents';

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function WaterLoggerScreenRoute() {
  return (
    <LightThemeScope>
      <WaterLoggerScreen />
    </LightThemeScope>
  );
}

function WaterLoggerScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [month, setMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [showSourceModal, setShowSourceModal] = useState(false);
  const [editingSource, setEditingSource] = useState<WaterSource | null>(null);
  const [showTariffModal, setShowTariffModal] = useState(false);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('all');
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [fileBusy, setFileBusy] = useState<null | 'import' | 'template' | 'export'>(null);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useServerQuery(
    [...queryKeys.property.water(propertyId), month],
    async () => {
      const res = await waterService.fetchAll(propertyId, month);
      if (!res.success || !res.data) throw new Error(String(res.error || 'Failed to load water data'));
      return res.data;
    },
    { staleTime: 1000 * 60 * 2, refetchOnMount: true }
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  // Extract tariffs from sources (embedded) + flatten
  const sources = data?.sources ?? [];
  const readings = data?.readings ?? [];
  const tariffs = useMemo<WaterTariff[]>(() => {
    const list: WaterTariff[] = [];
    sources.forEach((s: WaterSource) => {
      if (s.water_tariffs) list.push(...s.water_tariffs);
    });
    return list;
  }, [sources]);

  const filteredReadings = useMemo(() => {
    if (selectedSourceId === 'all') return readings;
    return readings.filter(r => r.source_id === selectedSourceId);
  }, [readings, selectedSourceId]);

  const visibleSources = useMemo(() => {
    if (selectedSourceId === 'all') return sources;
    return sources.filter(s => s.id === selectedSourceId);
  }, [sources, selectedSourceId]);

  const mtdExpense = useMemo(() => {
    return filteredReadings.reduce((sum, r) => sum + computeReadingCost(r, tariffs), 0);
  }, [filteredReadings, tariffs]);

  const mtdQuantity = useMemo(() => {
    return filteredReadings.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
  }, [filteredReadings]);

  const handleSaveReading = useCallback(async (payload: { source_id: string; reading_date: string; quantity: number }) => {
    const res = await waterService.submitReading({
      property_id: propertyId,
      source_id: payload.source_id,
      reading_date: payload.reading_date,
      quantity: payload.quantity,
    });
    if (!res.success) throw new Error(String(res.error || 'Failed to save'));
    queryClient.invalidateQueries({ queryKey: queryKeys.property.water(propertyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
  }, [propertyId, queryClient]);

  const handleSaveSource = async (payload: Partial<WaterSource> & { initial_rate?: number | null }) => {
    const { initial_rate, ...sourcePayload } = payload;
    if (editingSource) {
      const res = await waterService.updateSource(editingSource.id, sourcePayload);
      if (!res.success) throw new Error(String(res.error));
      toast.success('Source updated');
    } else {
      const res = await waterService.createSource({ ...sourcePayload, property_id: propertyId });
      if (!res.success) throw new Error(String(res.error));
      // Web: an initial rate creates the first tariff right away (effective today).
      if (initial_rate !== null && initial_rate !== undefined && res.data?.id) {
        const tariffRes = await waterService.createTariff({
          property_id: propertyId,
          source_id: res.data.id,
          rate_per_unit: initial_rate,
        });
        if (!tariffRes.success) {
          toast.warning('Source added', "The initial rate couldn't be saved. Add it in Water Costs.");
        } else {
          toast.success('Source added');
        }
      } else {
        toast.success('Source added');
      }
    }
    setEditingSource(null);
    setShowSourceModal(false);
    refetch();
    queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
  };

  const handleDeleteSource = (sourceId: string) => {
    Alert.alert(
      'Delete Source?',
      'This will deactivate the water source. Existing readings will remain.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await waterService.deleteSource(sourceId);
            if (!res.success) toast.fromError(res.error, "Couldn't delete the source.");
            refetch();
            queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
          }
        }
      ]
    );
  };

  const handleSaveTariff = async (payload: { source_id: string; rate_per_unit: number; effective_from: string; property_id: string }) => {
    const res = await waterService.createTariff(payload);
    if (!res.success) throw new Error(String(res.error));
    await refetch();
    queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
  };

  const handleDeleteTariff = async (tariffId: string) => {
    const res = await waterService.deleteTariff(tariffId);
    if (!res.success) throw new Error(String(res.error));
    await refetch();
    queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
  };

  // ── Import / template / export (web WaterDashboard action bar) ────────────
  const handleImport = async () => {
    try {
      const file = await pickSpreadsheet({ extensions: ['csv', 'xlsx'], maxBytes: 5 * 1024 * 1024 });
      if (!file) return;
      setFileBusy('import');
      const result = await uploadServerFile('/api/water/import', file, { propertyId });
      const skipped = Number(result?.skippedRows) || 0;
      toast.success(
        'Import complete',
        `Imported ${result?.count ?? 0} records${skipped ? `. ${skipped} row(s) skipped (unreadable date).` : '.'}`
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.property.water(propertyId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.property.waterAnalytics(propertyId) });
    } catch (e: any) {
      toast.fromError(e, "Couldn't import the file.");
    } finally {
      setFileBusy(null);
    }
  };

  const handleDownloadTemplate = async () => {
    setFileBusy('template');
    try {
      await downloadServerFile(`/api/water/import-template?propertyId=${propertyId}`, 'Water_Import_Template.xlsx', XLSX_MIME);
    } catch (e: any) {
      toast.fromError(e, "Couldn't download the template.");
    } finally {
      setFileBusy(null);
    }
  };

  const handleExport = async () => {
    setFileBusy('export');
    try {
      await downloadServerFile(`/api/water/export?propertyId=${propertyId}&month=${month}`, `Water_Export_${month}.xlsx`, XLSX_MIME);
    } catch (e: any) {
      toast.fromError(e, "Couldn't export the data.");
    } finally {
      setFileBusy(null);
    }
  };

  const openAddSource = () => {
    setEditingSource(null);
    setShowSourceModal(true);
  };

  const openEditSource = (source: WaterSource) => {
    setEditingSource(source);
    setShowSourceModal(true);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12, borderBottomColor: colors.border }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={moduleBack} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Water Logger</Text>
          <TouchableOpacity
            style={[styles.analyticsBtn, { backgroundColor: isDark ? 'rgba(14,165,233,0.15)' : '#e0f2fe' }]}
            onPress={() => router.push(`/property/${propertyId}/water/analytics` as any)}
          >
            <TrendingUp size={18} color="#0EA5E9" />
          </TouchableOpacity>
        </View>

        <View style={styles.headerMeta}>
          <TouchableOpacity
            style={[styles.monthPicker, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => setShowMonthPicker(!showMonthPicker)}
          >
            <Ionicons name="calendar-outline" size={16} color={colors.textSecondary} />
            <Text style={[styles.monthText, { color: colors.text }]}>
              {monthLabel(month)}
            </Text>
            <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
          </TouchableOpacity>

          {/* Source Filter */}
          <TouchableOpacity
            style={[styles.monthPicker, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => setShowSourcePicker(!showSourcePicker)}
          >
            <Ionicons name="filter-outline" size={16} color={colors.textSecondary} />
            <Text style={[styles.monthText, { color: colors.text }]}>
              {selectedSourceId === 'all' ? 'All Sources' : sources.find(s => s.id === selectedSourceId)?.name || 'Source'}
            </Text>
            <Ionicons name={showSourcePicker ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
          </TouchableOpacity>
          {showSourcePicker && (
            <View style={[styles.sourceDropdown, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <TouchableOpacity
                style={[styles.monthOption, selectedSourceId === 'all' && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }]}
                onPress={() => { setSelectedSourceId('all'); setShowSourcePicker(false); }}
              >
                <Text style={[styles.monthOptionText, { color: colors.text }]}>All Sources</Text>
              </TouchableOpacity>
              {sources.map((s) => (
                <TouchableOpacity
                  key={s.id}
                  style={[styles.monthOption, selectedSourceId === s.id && { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }]}
                  onPress={() => { setSelectedSourceId(s.id); setShowSourcePicker(false); }}
                >
                  <Text style={[styles.monthOptionText, { color: colors.text }]}>{s.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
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
        {/* Expense Widget */}
        <View style={[styles.widget, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <LiveWaterSphere level={50} />
          <View style={styles.widgetContent}>
            <Text style={[styles.widgetLabel, { color: colors.textSecondary }]}>
              {selectedSourceId === 'all' ? 'Month to Date Expense' : `${sources.find(s => s.id === selectedSourceId)?.name || 'Source'} Expense`}
            </Text>
            <Text style={[styles.widgetValue, { color: colors.text }]}>₹{mtdExpense.toLocaleString()}</Text>
            <Text style={[styles.widgetSub, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>
              {mtdQuantity.toLocaleString()} units logged
            </Text>
          </View>
        </View>

        {/* Action Buttons */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={openAddSource}
          >
            <Plus size={16} color="#0EA5E9" />
            <Text style={[styles.actionBtnText, { color: colors.text }]}>Source</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => setShowTariffModal(true)}
          >
            <Coins size={16} color="#10B981" />
            <Text style={[styles.actionBtnText, { color: colors.text }]}>Costs</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => router.push(`/property/${propertyId}/water/history` as any)}
          >
            <Clock size={16} color="#F59E0B" />
            <Text style={[styles.actionBtnText, { color: colors.text }]}>History</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.actionRow, { marginTop: -10 }]}>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={handleImport}
            disabled={!!fileBusy}
          >
            {fileBusy === 'import' ? <ActivityIndicator size="small" color={colors.primary} /> : <Upload size={16} color={colors.primary} />}
            <Text style={[styles.actionBtnText, { color: colors.text }]}>Import</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={handleDownloadTemplate}
            disabled={!!fileBusy}
          >
            {fileBusy === 'template' ? <ActivityIndicator size="small" color="#2563EB" /> : <FileDown size={16} color="#2563EB" />}
            <Text style={[styles.actionBtnText, { color: colors.text }]}>Template</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={handleExport}
            disabled={!!fileBusy}
          >
            {fileBusy === 'export' ? <ActivityIndicator size="small" color="#10B981" /> : <Download size={16} color="#10B981" />}
            <Text style={[styles.actionBtnText, { color: colors.text }]}>Export</Text>
          </TouchableOpacity>
        </View>

        {/* Loading / Empty */}
        {isLoading && !data ? (
          <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
        ) : isError && !data ? (
          <ErrorState
            error={error}
            fallback="We couldn't load water data. Please try again."
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        ) : sources.length === 0 ? (
          <View style={[styles.emptyState, { borderColor: colors.border }]}>
            <Droplets size={40} color={colors.textTertiary} />
            <Text style={[styles.emptyTitle, { color: colors.text }]}>No water sources configured</Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
              Add a source to start logging daily water entries.
            </Text>
            <TouchableOpacity style={[styles.emptyBtn, { backgroundColor: '#0EA5E9' }]} onPress={openAddSource}>
              <Text style={styles.emptyBtnText}>Add Water Source</Text>
            </TouchableOpacity>
          </View>
        ) : (
          visibleSources.map((source) => (
            <WaterLoggerCard
              key={source.id}
              source={source}
              readings={readings}
              tariffs={tariffs}
              onSaveReading={handleSaveReading}
              onDelete={handleDeleteSource}
              onEdit={openEditSource}
              colors={colors}
              isDark={theme === 'dark'}
            />
          ))
        )}
      </ScrollView>

      <WaterSourceModal
        visible={showSourceModal}
        onClose={() => { setShowSourceModal(false); setEditingSource(null); }}
        propertyId={propertyId}
        source={editingSource}
        onSave={handleSaveSource}
        colors={colors}
        isDark={theme === 'dark'}
      />

      <WaterTariffModal
        visible={showTariffModal}
        onClose={() => setShowTariffModal(false)}
        propertyId={propertyId}
        sources={sources}
        onSave={handleSaveTariff}
        onDelete={handleDeleteTariff}
        colors={colors}
        isDark={theme === 'dark'}
      />

      <MonthPickerModal
        visible={showMonthPicker}
        value={month}
        onSelect={setMonth}
        onClose={() => setShowMonthPicker(false)}
        colors={colors}
      />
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
  sourceDropdown: {
    position: 'absolute',
    top: 44,
    right: 0,
    minWidth: 180,
    maxWidth: 260,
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
    backgroundColor: 'rgba(14,165,233,0.1)',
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
  loader: {
    paddingVertical: 60,
    justifyContent: 'center',
    alignItems: 'center',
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
  emptySub: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
    textAlign: 'center',
    marginBottom: 20,
  },
  emptyBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 14,
  },
  emptyBtnText: {
    color: '#fff',
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
});
