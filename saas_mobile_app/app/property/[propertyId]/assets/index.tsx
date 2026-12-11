import { LightThemeScope } from '@/context/ThemeContext';
import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  RefreshControl,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import PressableScale from '@/components/ui/PressableScale';
import QRScannerModal from '@/components/shared/QRScannerModal';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { useAuth } from '@/hooks/useAuth';
import AssetLabelsSheet from '@/components/assets/AssetLabelsSheet';
import {
  assetService,
  assetCaps,
  assetTokenFromScan,
  EnrichedAsset,
  AssetCategory,
  AssetGrade,
  GRADE_META,
  STATUS_META,
  type LabelAsset,
} from '@/services/assetService';

const GRADE_FILTERS: Array<{ key: AssetGrade | 'ALL'; label: string; icon: keyof typeof Ionicons.glyphMap; color: string }> = [
  { key: 'ALL', label: 'All Assets', icon: 'hardware-chip-outline', color: '#1D4E56' },
  { key: 'P1', label: 'P1 Healthy', icon: 'checkmark-circle-outline', color: '#10B981' },
  { key: 'P2', label: 'P2 Attention', icon: 'alert-circle-outline', color: '#F59E0B' },
  { key: 'P3', label: 'P3 At Risk', icon: 'warning-outline', color: '#EF4444' },
];

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function AssetRegisterScreenRoute() {
  return (
    <LightThemeScope>
      <AssetRegisterScreen />
    </LightThemeScope>
  );
}

function AssetRegisterScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ propertyId: string }>();
  const propertyId = params.propertyId as string;

  const [activeGrade, setActiveGrade] = useState<AssetGrade | 'ALL'>('ALL');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  // web AssetRegisterView: managers tick assets and print their QR labels
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [labelAssets, setLabelAssets] = useState<LabelAsset[] | null>(null);
  const { membership } = useAuth();
  const { canManage } = assetCaps(membership);
  const propertyName = membership?.properties.find((p) => p.id === propertyId)?.name;

  // 1. Fetch categories
  const categoriesKey = ['assets', 'categories'] as const;
  const { data: catData } = useServerQuery(categoriesKey, () => assetService.getCategories());
  const categories: AssetCategory[] = catData?.categories || [];

  // 2. Fetch assets list (instant cache hydration from MMKV)
  const assetsKey = ['assets', 'list', propertyId, activeGrade, selectedCategoryId || 'all'] as const;
  const {
    data: assetData,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useServerQuery(assetsKey, () =>
    assetService.list({
      property_id: propertyId,
      category_id: selectedCategoryId || undefined,
      grade: activeGrade === 'ALL' ? undefined : activeGrade,
      page_size: 150,
    })
  );

  const assets = assetData?.assets || [];

  const handleRefresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['assets'] });
    await refetch();
  };

  const { refreshing, onRefresh } = usePullToRefresh(handleRefresh);

  // Filtered by local search query
  const filteredAssets = useMemo(() => {
    if (!searchQuery.trim()) return assets;
    const q = searchQuery.toLowerCase().trim();
    return assets.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.asset_code.toLowerCase().includes(q) ||
        (a.serial_number && a.serial_number.toLowerCase().includes(q)) ||
        (a.model && a.model.toLowerCase().includes(q)) ||
        (a.floor && a.floor.toLowerCase().includes(q)) ||
        (a.location && a.location.toLowerCase().includes(q)) ||
        (a.category?.name && a.category.name.toLowerCase().includes(q))
    );
  }, [assets, searchQuery]);

  // Overall metric counts
  const metrics = useMemo(() => {
    const total = assets.length;
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    let amc = 0;
    for (const a of assets) {
      if (a.health.grade === 'P1') p1++;
      else if (a.health.grade === 'P2') p2++;
      else if (a.health.grade === 'P3') p3++;
      if (a.amc_contract_id) amc++;
    }
    return { total, p1, p2, p3, amc };
  }, [assets]);

  const openAsset = (id: string) =>
    router.push({
      pathname: '/property/[propertyId]/assets/[id]',
      params: { propertyId, id },
    } as any);

  /**
   * A printed label holds `<web>/a/<qr_token>` (web assetTokenFromScan) → public QR lookup.
   * Anything else is treated as a printed asset code and looked up through the
   * authenticated, property-scoped register (the public scan route no longer
   * resolves asset codes).
   */
  const handleScanResult = async (raw: string) => {
    setScannerOpen(false);
    const value = raw.trim();
    const token = assetTokenFromScan(value);
    if (token) {
      haptics.success();
      openAsset(token);
      return;
    }
    try {
      const match = await assetService.findByCode(value, propertyId);
      if (match) {
        haptics.success();
        openAsset(match.id);
      } else {
        toast.warning('No asset found', 'This code does not match any asset you can see.');
      }
    } catch (err) {
      toast.fromError(err, 'Could not look up this code.');
    }
  };

  const toggleSelect = (id: string) => {
    haptics.select();
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const printSelected = () => {
    const chosen = assets.filter((a) => selected.has(a.id));
    if (chosen.length === 0) return;
    setLabelAssets(chosen.map((a) => ({ id: a.id, asset_code: a.asset_code, name: a.name, qr_token: a.qr_token })));
  };

  const goTo = (screen: 'reports' | 'categories' | 'import') => {
    haptics.select();
    router.push({ pathname: `/property/[propertyId]/assets/${screen}`, params: { propertyId } } as any);
  };

  const renderItem = ({ item }: { item: EnrichedAsset }) => {
    const gradeMeta = GRADE_META[item.health.grade] || GRADE_META.P2;
    const statusMeta = STATUS_META[item.status] || {
      label: item.status,
      color: '#6B7280',
      bg: 'rgba(107, 114, 128, 0.15)',
    };

    return (
      <PressableScale
        onPress={() => {
          if (selecting) {
            toggleSelect(item.id);
            return;
          }
          haptics.select();
          openAsset(item.id);
        }}
        style={[
          styles.card,
          {
            backgroundColor: isDark ? colors.surface : '#FFFFFF',
            borderColor: selecting && selected.has(item.id) ? colors.primary : isDark ? colors.border : '#E5E7EB',
          },
        ]}
      >
        <View style={styles.cardHeader}>
          <View style={styles.codeRow}>
            {selecting && (
              <Ionicons
                name={selected.has(item.id) ? 'checkbox' : 'square-outline'}
                size={18}
                color={selected.has(item.id) ? colors.primary : colors.textSecondary}
              />
            )}
            <Text style={[styles.assetCode, { color: colors.primary }]}>{item.asset_code}</Text>
            {item.category && (
              <View
                style={[
                  styles.categoryBadge,
                  { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6' },
                ]}
              >
                <View
                  style={[
                    styles.colorDot,
                    { backgroundColor: item.category.color || colors.primary },
                  ]}
                />
                <Text style={[styles.categoryName, { color: colors.textSecondary }]}>
                  {item.category.name}
                </Text>
              </View>
            )}
          </View>
          <View style={[styles.gradeBadge, { backgroundColor: gradeMeta.bg }]}>
            <Text style={[styles.gradeText, { color: gradeMeta.color }]}>{item.health.grade}</Text>
          </View>
        </View>

        <Text style={[styles.assetName, { color: colors.textPrimary }]} numberOfLines={1}>
          {item.name}
        </Text>

        {(item.make || item.model) && (
          <Text style={[styles.specText, { color: colors.textSecondary }]} numberOfLines={1}>
            {[item.make, item.model].filter(Boolean).join(' • ')}
          </Text>
        )}

        <View style={styles.indicatorsRow}>
          {/* Coverage Status */}
          <View
            style={[
              styles.indicatorPill,
              {
                backgroundColor:
                  item.health.coverage === 'amc' || item.health.coverage === 'warranty'
                    ? 'rgba(16, 185, 129, 0.1)'
                    : item.health.coverage === 'expired'
                    ? 'rgba(239, 68, 68, 0.1)'
                    : 'rgba(107, 114, 128, 0.1)',
              },
            ]}
          >
            <Ionicons
              name={
                item.health.coverage === 'amc'
                  ? 'shield-checkmark-outline'
                  : item.health.coverage === 'warranty'
                  ? 'checkmark-outline'
                  : 'shield-outline'
              }
              size={12}
              color={
                item.health.coverage === 'amc' || item.health.coverage === 'warranty'
                  ? '#10B981'
                  : item.health.coverage === 'expired'
                  ? '#EF4444'
                  : '#6B7280'
              }
            />
            <Text
              style={[
                styles.indicatorText,
                {
                  color:
                    item.health.coverage === 'amc' || item.health.coverage === 'warranty'
                      ? '#10B981'
                      : item.health.coverage === 'expired'
                      ? '#EF4444'
                      : '#6B7280',
                },
              ]}
            >
              {item.health.coverage === 'amc'
                ? 'AMC Active'
                : item.health.coverage === 'warranty'
                ? 'Under Warranty'
                : item.health.coverage === 'expired'
                ? 'Coverage Expired'
                : 'No AMC'}
            </Text>
          </View>

          {/* Open Tickets Warning */}
          {item.open_tickets > 0 && (
            <View style={[styles.indicatorPill, { backgroundColor: 'rgba(245, 158, 11, 0.12)' }]}>
              <Ionicons name="ticket-outline" size={12} color="#F59E0B" />
              <Text style={[styles.indicatorText, { color: '#F59E0B' }]}>
                {item.open_tickets} Issue{item.open_tickets > 1 ? 's' : ''}
              </Text>
            </View>
          )}

          {/* Overdue PPM Warning */}
          {item.overdue_ppm > 0 && (
            <View style={[styles.indicatorPill, { backgroundColor: 'rgba(239, 68, 68, 0.12)' }]}>
              <Ionicons name="time-outline" size={12} color="#EF4444" />
              <Text style={[styles.indicatorText, { color: '#EF4444' }]}>
                {item.overdue_ppm} Overdue PPM
              </Text>
            </View>
          )}
        </View>

        <View style={styles.cardFooter}>
          <View style={styles.footerItem}>
            <Ionicons name="location-outline" size={13} color={colors.textSecondary} />
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>
              {[item.floor, item.location].filter(Boolean).join(', ') || 'General Facility'}
            </Text>
          </View>
          {item.health.life_consumed_pct !== null && (
            <View style={styles.footerItem}>
              <Ionicons name="hourglass-outline" size={13} color={colors.textSecondary} />
              <Text style={[styles.footerText, { color: colors.textSecondary }]}>
                {item.health.life_consumed_pct}% Life
              </Text>
            </View>
          )}
        </View>
      </PressableScale>
    );
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={['top', 'left', 'right']}
    >
      {/* Top Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={moduleBack}
          style={[
            styles.iconButton,
            { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' },
          ]}
        >
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerTextWrapper}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Asset Register</Text>
          <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
            Fixed assets & maintenance health
          </Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() => {
              haptics.select();
              setScannerOpen(true);
            }}
            style={[
              styles.iconButton,
              { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' },
            ]}
          >
            <Ionicons name="qr-code-outline" size={20} color={colors.primary} />
          </TouchableOpacity>
          {canManage && (
            <TouchableOpacity
              onPress={() => {
                haptics.select();
                router.push({
                  pathname: '/property/[propertyId]/assets/new',
                  params: { propertyId },
                } as any);
              }}
              style={[styles.newButton, { backgroundColor: colors.primary }]}
            >
              <Ionicons name="add" size={18} color="#FFFFFF" />
              <Text style={styles.newButtonText}>Add</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Module tools (web tabs: Reports, Categories; manager actions: Import, Print labels) */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.toolsRow}>
        {(
          [
            { key: 'reports', label: 'Reports', icon: 'bar-chart-outline', show: true },
            { key: 'categories', label: 'Categories', icon: 'pricetags-outline', show: true },
            { key: 'import', label: 'Import', icon: 'cloud-upload-outline', show: canManage },
          ] as const
        )
          .filter((t) => t.show)
          .map((t) => (
            <TouchableOpacity
              key={t.key}
              onPress={() => goTo(t.key)}
              style={[
                styles.toolChip,
                { backgroundColor: isDark ? colors.surface : '#FFFFFF', borderColor: isDark ? colors.border : '#E5E7EB' },
              ]}
            >
              <Ionicons name={t.icon} size={14} color={colors.primary} />
              <Text style={[styles.toolChipText, { color: colors.textPrimary }]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        {canManage && (
          <TouchableOpacity
            onPress={() => {
              haptics.select();
              setSelecting((v) => !v);
              setSelected(new Set());
            }}
            style={[
              styles.toolChip,
              selecting
                ? { backgroundColor: colors.primary, borderColor: colors.primary }
                : { backgroundColor: isDark ? colors.surface : '#FFFFFF', borderColor: isDark ? colors.border : '#E5E7EB' },
            ]}
          >
            <Ionicons name="qr-code-outline" size={14} color={selecting ? '#FFFFFF' : colors.primary} />
            <Text style={[styles.toolChipText, { color: selecting ? '#FFFFFF' : colors.textPrimary }]}>
              {selecting ? 'Cancel labels' : 'Print labels'}
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Metrics Card */}
      <View style={styles.metricsWrapper}>
        <View
          style={[
            styles.metricsCard,
            {
              backgroundColor: isDark ? colors.surface : '#1D4E56', // dark teal, not black (owner)
              borderColor: isDark ? colors.border : '#1D4E56',
            },
          ]}
        >
          <View style={styles.metricCol}>
            <Text style={styles.metricNum}>{metrics.total}</Text>
            <Text style={styles.metricLabel}>Total Assets</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCol}>
            <Text style={[styles.metricNum, { color: '#10B981' }]}>{metrics.p1}</Text>
            <Text style={styles.metricLabel}>P1 Healthy</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCol}>
            <Text style={[styles.metricNum, { color: '#F59E0B' }]}>{metrics.p2}</Text>
            <Text style={styles.metricLabel}>P2 Attention</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCol}>
            <Text style={[styles.metricNum, { color: '#EF4444' }]}>{metrics.p3}</Text>
            <Text style={styles.metricLabel}>P3 At Risk</Text>
          </View>
        </View>
      </View>

      {/* Grade Selector Tabs */}
      <View style={styles.gradeTabsRow}>
        {GRADE_FILTERS.map((tab) => {
          const isSelected = activeGrade === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              onPress={() => {
                haptics.select();
                setActiveGrade(tab.key);
              }}
              style={[
                styles.gradeTabPill,
                isSelected
                  ? { backgroundColor: tab.color }
                  : {
                      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F3F4F6',
                      borderColor: isDark ? colors.border : '#E5E7EB',
                      borderWidth: 1,
                    },
              ]}
            >
              <Ionicons
                name={tab.icon}
                size={13}
                color={isSelected ? '#FFFFFF' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.gradeTabText,
                  { color: isSelected ? '#FFFFFF' : colors.textPrimary },
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Category Pills Bar */}
      {categories.length > 0 && (
        <View style={styles.categoryBarWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoryScroll}
          >
            <TouchableOpacity
              onPress={() => {
                haptics.select();
                setSelectedCategoryId(null);
              }}
              style={[
                styles.categoryChip,
                !selectedCategoryId
                  ? { backgroundColor: colors.primary, borderColor: colors.primary }
                  : {
                      backgroundColor: isDark ? colors.surface : '#FFFFFF',
                      borderColor: isDark ? colors.border : '#E5E7EB',
                    },
              ]}
            >
              <Text
                style={[
                  styles.categoryChipText,
                  { color: !selectedCategoryId ? '#FFFFFF' : colors.textPrimary },
                ]}
              >
                All Categories
              </Text>
            </TouchableOpacity>

            {categories.map((c) => {
              const active = selectedCategoryId === c.id;
              return (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => {
                    haptics.select();
                    setSelectedCategoryId(active ? null : c.id);
                  }}
                  style={[
                    styles.categoryChip,
                    active
                      ? { backgroundColor: colors.primary, borderColor: colors.primary }
                      : {
                          backgroundColor: isDark ? colors.surface : '#FFFFFF',
                          borderColor: isDark ? colors.border : '#E5E7EB',
                        },
                  ]}
                >
                  {c.color && (
                    <View
                      style={[
                        styles.chipDot,
                        { backgroundColor: active ? '#FFFFFF' : c.color },
                      ]}
                    />
                  )}
                  <Text
                    style={[
                      styles.categoryChipText,
                      { color: active ? '#FFFFFF' : colors.textPrimary },
                    ]}
                  >
                    {c.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Search Input */}
      <View style={styles.searchContainer}>
        <View
          style={[
            styles.searchBox,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Ionicons name="search-outline" size={17} color={colors.textSecondary} />
          <TextInput
            placeholder="Search asset code, name, serial or floor..."
            placeholderTextColor={colors.textSecondary}
            value={searchQuery}
            onChangeText={setSearchQuery}
            style={[styles.searchInput, { color: colors.textPrimary }]}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Asset Content List */}
      {isLoading && assets.length === 0 ? (
        <LoadingState variant="list" />
      ) : isError && assets.length === 0 ? (
        <ErrorState
          error={error instanceof Error ? error.message : 'Could not load asset register'}
          onRetry={handleRefresh}
        />
      ) : filteredAssets.length === 0 ? (
        <EmptyState
          icon="hardware-chip-outline"
          title="No Assets Found"
          message={
            searchQuery
              ? 'No assets match your search keyword'
              : activeGrade !== 'ALL'
              ? `No assets currently evaluated as ${activeGrade}`
              : 'No fixed assets registered in this property yet'
          }
          actionLabel={canManage ? 'Register Equipment' : undefined}
          onAction={
            canManage
              ? () =>
                  router.push({
                    pathname: '/property/[propertyId]/assets/new',
                    params: { propertyId },
                  } as any)
              : undefined
          }
        />
      ) : (
        <FlatList
          data={filteredAssets}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing || isFetching}
              onRefresh={onRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
              progressBackgroundColor={isDark ? colors.surface : '#FFFFFF'}
            />
          }
        />
      )}

      {selecting && (
        <View style={[styles.selectBar, { backgroundColor: isDark ? colors.surface : '#FFFFFF', borderColor: isDark ? colors.border : '#E5E7EB' }]}>
          <Text style={[styles.selectBarText, { color: colors.textSecondary }]}>
            {selected.size === 0 ? 'Tap assets to select' : `${selected.size} selected`}
          </Text>
          <TouchableOpacity
            onPress={printSelected}
            disabled={selected.size === 0}
            style={[styles.newButton, { backgroundColor: colors.primary, opacity: selected.size === 0 ? 0.5 : 1 }]}
          >
            <Ionicons name="print-outline" size={16} color="#FFFFFF" />
            <Text style={styles.newButtonText}>
              Print {selected.size} Label{selected.size === 1 ? '' : 's'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <AssetLabelsSheet
        visible={!!labelAssets}
        assets={labelAssets ?? []}
        propertyName={propertyName}
        onClose={() => setLabelAssets(null)}
      />

      {/* QR Scanner Modal */}
      <QRScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={handleScanResult}
        title="Scan Asset QR Tag"
        instruction="Align the equipment QR code label within the frame"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrapper: {
    flex: 1,
    marginLeft: 12,
  },
  headerTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  newButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
  },
  newButtonText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  toolsRow: {
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 10,
  },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  toolChipText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  selectBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  selectBarText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  metricsWrapper: {
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  metricsCard: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  metricCol: {
    alignItems: 'center',
    flex: 1,
  },
  metricNum: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    color: '#FFFFFF',
  },
  metricLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 10,
    color: '#94A3B8',
    marginTop: 2,
  },
  metricDivider: {
    width: 1,
    height: 24,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  gradeTabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 8,
  },
  gradeTabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: 10,
    gap: 4,
  },
  gradeTabText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  categoryBarWrap: {
    marginBottom: 8,
  },
  categoryScroll: {
    paddingHorizontal: 16,
    gap: 8,
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    gap: 5,
  },
  chipDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  categoryChipText: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
  },
  searchContainer: {
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    padding: 0,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    gap: 12,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  assetCode: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
    letterSpacing: 0.2,
  },
  categoryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    gap: 5,
  },
  colorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  categoryName: {
    fontFamily: 'Urbanist-Medium', fontSize: 11,
  },
  gradeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  gradeText: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
  },
  assetName: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
  },
  specText: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
  },
  indicatorsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  indicatorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  indicatorText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(150, 150, 150, 0.1)',
    paddingTop: 8,
    marginTop: 4,
  },
  footerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  footerText: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
  },
});
