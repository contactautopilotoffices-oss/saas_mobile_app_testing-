import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  RefreshControl,
  Share,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { haptics } from '@/lib/haptics';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import AssetLabelsSheet from '@/components/assets/AssetLabelsSheet';
import { LoadingState } from '@/components/ui/StateViews';
import {
  assetService,
  assetCaps,
  GRADE_META,
  STATUS_META,
  EVENT_TYPE_META,
  formatINR,
} from '@/services/assetService';

const EVENT_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  created: 'add-circle-outline',
  imported: 'cloud-upload-outline',
  updated: 'create-outline',
  ticket_work: 'construct-outline',
  ppm: 'calendar-outline',
  amc: 'shield-checkmark-outline',
  warranty: 'ribbon-outline',
  cost: 'cash-outline',
  status_change: 'sync-outline',
  note: 'document-text-outline',
  scan: 'qr-code-outline',
};

type TabKey = 'timeline' | 'tickets' | 'ppm';

export default function AssetDetailScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ propertyId: string; id: string }>();

  const propertyId = params.propertyId as string;
  const assetIdOrToken = params.id as string;

  const [activeTab, setActiveTab] = useState<TabKey>('timeline');
  const [verifyingAudit, setVerifyingAudit] = useState(false);
  const [showLabels, setShowLabels] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { membership } = useAuth();
  const { canManage } = assetCaps(membership);

  // Cached server query - paints immediately from MMKV dehydrate cache
  const assetQueryKey = ['assets', 'detail', assetIdOrToken] as const;
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useServerQuery(assetQueryKey, async () => {
    // A UUID is an asset id (authenticated, property-scoped); anything else is a QR token,
    // resolved by qr_token only (web GET /api/assets/scan/[token]).
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assetIdOrToken);
    if (isUuid) {
      return assetService.get(assetIdOrToken);
    } else {
      return assetService.scanLookup(assetIdOrToken);
    }
  });

  const asset = data?.asset;
  const events = data?.events || [];
  const tickets = data?.tickets || [];
  const ppmSchedules = data?.ppmSchedules || [];

  const handleAuditVerification = async () => {
    if (!asset) return;
    Alert.alert(
      'Verify Asset (Audit Tag)?',
      `Record that you have physically inspected ${asset.asset_code} (${asset.name}) on site?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Physical Audit',
          onPress: async () => {
            try {
              setVerifyingAudit(true);
              haptics.tap();
              // Logged as a 'note' — 'audit' is not an asset_events.event_type (it was rejected by the DB).
              await assetService.logEvent(asset.id, {
                event_type: 'note',
                title: 'Physical Audit Verified',
                description: 'Asset verified present and inspected on site.',
              });
              haptics.success();
              toast.success('Audit logged', `Physical verification recorded for ${asset.asset_code}.`);
              await queryClient.invalidateQueries({ queryKey: ['assets'] });
              await refetch();
            } catch (err) {
              toast.fromError(err, 'Could not log the audit.');
            } finally {
              setVerifyingAudit(false);
            }
          },
        },
      ]
    );
  };

  // web AssetDetailDrawer: remove from the register (soft delete; history is kept)
  const handleDelete = () => {
    if (!asset || deleting) return;
    Alert.alert('Remove asset', 'Remove this asset from the register? Its history is kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setDeleting(true);
          try {
            await assetService.delete(asset.id);
            await queryClient.invalidateQueries({ queryKey: ['assets'] });
            toast.success('Asset removed');
            router.back();
          } catch (err) {
            toast.fromError(err, "Couldn't remove the asset.");
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  };

  const handleShareAsset = async () => {
    if (!asset) return;
    try {
      await Share.share({
        message: `Asset: ${asset.name} (${asset.asset_code})\nLocation: ${asset.floor || 'N/A'}, ${asset.location || 'N/A'}\nHealth: ${asset.health.grade}\nSerial: ${asset.serial_number || 'N/A'}`,
      });
    } catch (err) {
      // ignored
    }
  };

  // Only show full loading spinner when there is NO cached data at all
  if (isLoading && !data) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <LoadingState variant="detail" />
      </SafeAreaView>
    );
  }

  if (isError && !data) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: colors.textPrimary }]}>
            {error instanceof Error ? error.message : 'Could not find asset'}
          </Text>
          <TouchableOpacity onPress={() => refetch()} style={styles.backButton}>
            <Text style={{ fontFamily: 'Urbanist-SemiBold', color: '#FFFFFF' }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!asset) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: colors.textPrimary }]}>Asset not found</Text>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <Text style={{ fontFamily: 'Urbanist-SemiBold', color: '#FFFFFF' }}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const gradeMeta = GRADE_META[asset.health.grade] || GRADE_META.P2;
  const statusMeta = STATUS_META[asset.status] || {
    label: asset.status,
    color: '#6B7280',
    bg: 'rgba(107, 114, 128, 0.15)',
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={['top', 'bottom', 'left', 'right']}
    >
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[
            styles.iconBtn,
            { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' },
          ]}
        >
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            {asset.asset_code}
          </Text>
          <Text style={[styles.headerSub, { color: colors.textSecondary }]}>
            {asset.category?.name || 'General'} • {asset.property?.name || 'Property'}
          </Text>
        </View>
        {canManage && (
          <>
            <IconButton accessibilityLabel="Print QR label" icon="qr-code-outline" size={19} onPress={() => setShowLabels(true)} />
            <IconButton
              accessibilityLabel="Edit asset"
              icon="create-outline"
              size={19}
              onPress={() =>
                router.push({
                  pathname: '/property/[propertyId]/assets/new',
                  params: { propertyId, assetId: asset.id },
                } as any)
              }
            />
            <IconButton
              accessibilityLabel="Remove asset"
              icon="trash-outline"
              size={19}
              color="#EF4444"
              disabled={deleting}
              onPress={handleDelete}
            />
          </>
        )}
        <TouchableOpacity
          onPress={handleShareAsset}
          style={[
            styles.iconBtn,
            { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' },
          ]}
        >
          <Ionicons name="share-outline" size={18} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isFetching}
            onRefresh={async () => {
              await queryClient.invalidateQueries({ queryKey: ['assets'] });
              await refetch();
            }}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={isDark ? colors.surface : '#FFFFFF'}
          />
        }
      >
        {/* Hero Title & Health Grade */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <View style={styles.titleRow}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.mainName, { color: colors.textPrimary }]}>{asset.name}</Text>
              {(asset.make || asset.model) && (
                <Text style={[styles.modelText, { color: colors.textSecondary }]}>
                  {[asset.make, asset.model].filter(Boolean).join(' • ')}
                </Text>
              )}
            </View>
            <View style={[styles.statusPill, { backgroundColor: statusMeta.bg }]}>
              <Text style={[styles.statusText, { color: statusMeta.color }]}>{statusMeta.label}</Text>
            </View>
          </View>

          {/* Health Grade Hero Banner */}
          <View style={[styles.healthBanner, { backgroundColor: gradeMeta.bg }]}>
            <View style={styles.gradeCircle}>
              <Text style={[styles.gradeNumber, { color: gradeMeta.color }]}>
                {asset.health.grade}
              </Text>
            </View>
            <View style={styles.healthTextCol}>
              <Text style={[styles.healthTitle, { color: gradeMeta.color }]}>
                {gradeMeta.label}
              </Text>
              <Text style={[styles.healthDesc, { color: colors.textSecondary }]}>
                {gradeMeta.description}
              </Text>
            </View>
          </View>

          {/* Health Checkpoints Checklist */}
          <View style={styles.checkpointsWrap}>
            <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
              HEALTH CHECKPOINTS
            </Text>
            {asset.health.checkpoints.map((cp) => (
              <View key={cp.key} style={styles.checkpointRow}>
                <Ionicons
                  name={cp.ok ? 'checkmark-circle' : 'alert-circle'}
                  size={16}
                  color={cp.ok ? '#10B981' : '#F59E0B'}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.checkpointLabel, { color: colors.textPrimary }]}>
                    {cp.label}
                  </Text>
                  <Text style={[styles.checkpointDetail, { color: colors.textSecondary }]}>
                    {cp.detail}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Quick Action Buttons */}
        <View style={styles.quickActionsRow}>
          <TouchableOpacity
            onPress={() => {
              haptics.select();
              router.push({
                pathname: '/property/[propertyId]/assets/log-work',
                params: {
                  propertyId,
                  assetId: asset.id,
                  assetCode: asset.asset_code,
                  assetName: asset.name,
                },
              } as any);
            }}
            style={[styles.actionBtn, { backgroundColor: colors.primary }]}
          >
            <Ionicons name="construct-outline" size={17} color="#FFFFFF" />
            <Text style={styles.actionBtnText}>Log Maintenance</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleAuditVerification}
            disabled={verifyingAudit}
            style={[
              styles.actionBtn,
              {
                backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#F3F4F6',
                borderColor: isDark ? colors.border : '#E5E7EB',
                borderWidth: 1,
              },
            ]}
          >
            {verifyingAudit ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <>
                <Ionicons name="shield-checkmark-outline" size={17} color={colors.primary} />
                <Text style={[styles.actionBtnText, { color: colors.textPrimary }]}>
                  Audit Verify
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Technical Specs Card */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Text style={[styles.cardSectionTitle, { color: colors.textSecondary }]}>
            EQUIPMENT SPECIFICATIONS
          </Text>

          <View style={styles.specGrid}>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Asset Code</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>{asset.asset_code}</Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Serial Number</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {asset.serial_number || '—'}
              </Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Floor / Level</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {asset.floor || '—'}
              </Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Location</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {asset.location || '—'}
              </Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Installation Date</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {asset.installation_date || '—'}
              </Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Expected Life</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {asset.lifecycle_years ? `${asset.lifecycle_years} Years` : '—'}
              </Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Purchase Cost</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {formatINR(asset.purchase_cost)}
              </Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Total Maintenance Spend</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {formatINR(asset.total_cost)}
              </Text>
            </View>
          </View>
        </View>

        {/* Warranty & AMC Coverage Card */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Text style={[styles.cardSectionTitle, { color: colors.textSecondary }]}>
            COVERAGE & SERVICE CONTRACTS
          </Text>

          <View style={styles.specGrid}>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>Warranty End</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {asset.warranty_end || 'No warranty'}
              </Text>
            </View>
            <View style={styles.specItem}>
              <Text style={[styles.specLabel, { color: colors.textSecondary }]}>AMC Required</Text>
              <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                {asset.amc_required ? 'Yes' : 'No'}
              </Text>
            </View>
            {asset.amc && (
              <>
                <View style={styles.specItem}>
                  <Text style={[styles.specLabel, { color: colors.textSecondary }]}>AMC Contract</Text>
                  <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                    {asset.amc.system_name}
                  </Text>
                </View>
                <View style={styles.specItem}>
                  <Text style={[styles.specLabel, { color: colors.textSecondary }]}>AMC Vendor</Text>
                  <Text style={[styles.specValue, { color: colors.textPrimary }]}>
                    {asset.amc.vendor_name}
                  </Text>
                </View>
              </>
            )}
          </View>
        </View>

        {/* Tabs: Timeline / Tickets / PPM */}
        <View style={styles.tabsRow}>
          <TouchableOpacity
            onPress={() => {
              haptics.select();
              setActiveTab('timeline');
            }}
            style={[
              styles.tabPill,
              activeTab === 'timeline'
                ? { backgroundColor: colors.primary }
                : {
                    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                    borderWidth: 1,
                  },
            ]}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: activeTab === 'timeline' ? '#FFFFFF' : colors.textPrimary },
              ]}
            >
              Timeline ({events.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              haptics.select();
              setActiveTab('tickets');
            }}
            style={[
              styles.tabPill,
              activeTab === 'tickets'
                ? { backgroundColor: colors.primary }
                : {
                    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                    borderWidth: 1,
                  },
            ]}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: activeTab === 'tickets' ? '#FFFFFF' : colors.textPrimary },
              ]}
            >
              Issues ({tickets.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              haptics.select();
              setActiveTab('ppm');
            }}
            style={[
              styles.tabPill,
              activeTab === 'ppm'
                ? { backgroundColor: colors.primary }
                : {
                    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                    borderWidth: 1,
                  },
            ]}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: activeTab === 'ppm' ? '#FFFFFF' : colors.textPrimary },
              ]}
            >
              PPM ({ppmSchedules.length})
            </Text>
          </TouchableOpacity>
        </View>

        {/* Tab Content */}
        {activeTab === 'timeline' && (
          <View style={styles.tabContentList}>
            {events.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="time-outline" size={32} color={colors.textSecondary} />
                <Text style={[styles.emptyBoxText, { color: colors.textSecondary }]}>
                  No lifecycle events recorded yet
                </Text>
              </View>
            ) : (
              events.map((ev) => (
                <View
                  key={ev.id}
                  style={[
                    styles.eventCard,
                    {
                      backgroundColor: isDark ? colors.surface : '#FFFFFF',
                      borderColor: isDark ? colors.border : '#E5E7EB',
                    },
                  ]}
                >
                  <View style={styles.eventHeader}>
                    <View style={styles.eventTitleRow}>
                      <Ionicons
                        name={EVENT_ICONS[ev.event_type] || 'document-text-outline'}
                        size={15}
                        color={EVENT_TYPE_META[ev.event_type]?.color || colors.primary}
                      />
                      <Text style={[styles.eventTitle, { color: colors.textPrimary }]}>
                        {ev.title}
                      </Text>
                    </View>
                    {ev.amount !== null && (
                      <Text style={[styles.eventAmount, { color: colors.primary }]}>
                        {formatINR(ev.amount)}
                      </Text>
                    )}
                  </View>

                  {ev.description && (
                    <Text style={[styles.eventDesc, { color: colors.textSecondary }]}>
                      {ev.description}
                    </Text>
                  )}

                  <View style={styles.eventFooter}>
                    <Text style={[styles.eventMeta, { color: colors.textSecondary }]}>
                      {EVENT_TYPE_META[ev.event_type]?.label ? `${EVENT_TYPE_META[ev.event_type].label} • ` : ''}
                      {ev.created_by_user?.full_name || 'System'} •{' '}
                      {new Date(ev.occurred_at).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
        )}

        {activeTab === 'tickets' && (
          <View style={styles.tabContentList}>
            {tickets.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="checkmark-done-circle-outline" size={32} color="#10B981" />
                <Text style={[styles.emptyBoxText, { color: colors.textSecondary }]}>
                  No active or historical tickets linked to this equipment
                </Text>
              </View>
            ) : (
              tickets.map((t) => (
                <View
                  key={t.id}
                  style={[
                    styles.ticketCard,
                    {
                      backgroundColor: isDark ? colors.surface : '#FFFFFF',
                      borderColor: isDark ? colors.border : '#E5E7EB',
                    },
                  ]}
                >
                  <View style={styles.ticketTopRow}>
                    <Text style={[styles.ticketNo, { color: colors.primary }]}>
                      {t.ticket_number}
                    </Text>
                    <View style={styles.ticketStatusPill}>
                      <Text style={styles.ticketStatusText}>{t.status}</Text>
                    </View>
                  </View>
                  <Text style={[styles.ticketTitle, { color: colors.textPrimary }]}>
                    {t.title}
                  </Text>
                  <Text style={[styles.ticketDate, { color: colors.textSecondary }]}>
                    Created{' '}
                    {new Date(t.created_at).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </Text>
                </View>
              ))
            )}
          </View>
        )}

        {activeTab === 'ppm' && (
          <View style={styles.tabContentList}>
            {ppmSchedules.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="calendar-outline" size={32} color={colors.textSecondary} />
                <Text style={[styles.emptyBoxText, { color: colors.textSecondary }]}>
                  No preventive maintenance schedules assigned
                </Text>
              </View>
            ) : (
              ppmSchedules.map((p) => (
                <View
                  key={p.id}
                  style={[
                    styles.ppmCard,
                    {
                      backgroundColor: isDark ? colors.surface : '#FFFFFF',
                      borderColor: isDark ? colors.border : '#E5E7EB',
                    },
                  ]}
                >
                  <View style={styles.ppmTop}>
                    <Text style={[styles.ppmFreq, { color: colors.primary }]}>
                      {p.frequency.toUpperCase()} PPM
                    </Text>
                    <Text
                      style={[
                        styles.ppmStatus,
                        { color: p.status === 'completed' ? '#10B981' : '#F59E0B' },
                      ]}
                    >
                      {p.status.toUpperCase()}
                    </Text>
                  </View>
                  <Text style={[styles.ppmScope, { color: colors.textPrimary }]}>
                    {p.scope || 'Standard Inspection & Servicing'}
                  </Text>
                  <Text style={[styles.ppmDate, { color: colors.textSecondary }]}>
                    Planned Date: {p.planned_date}
                  </Text>
                </View>
              ))
            )}
          </View>
        )}
      </ScrollView>

      <AssetLabelsSheet
        visible={showLabels}
        assets={[{ id: asset.id, asset_code: asset.asset_code, name: asset.name, qr_token: asset.qr_token }]}
        propertyName={asset.property?.name}
        onClose={() => setShowLabels(false)}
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
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
    marginHorizontal: 12,
  },
  headerTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 17,
  },
  headerSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    gap: 12,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  mainName: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
  },
  modelText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  statusText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  healthBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    padding: 12,
    gap: 12,
  },
  gradeCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradeNumber: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
  },
  healthTextCol: {
    flex: 1,
  },
  healthTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  healthDesc: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 2,
  },
  checkpointsWrap: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(150, 150, 150, 0.12)',
    paddingTop: 10,
    gap: 8,
  },
  sectionHeading: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    letterSpacing: 0.5,
  },
  checkpointRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  checkpointLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 13,
  },
  checkpointDetail: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
    marginTop: 1,
  },
  quickActionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    gap: 6,
  },
  actionBtnText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
    color: '#FFFFFF',
  },
  cardSectionTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    letterSpacing: 0.5,
  },
  specGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  specItem: {
    width: '47%',
    gap: 2,
  },
  specLabel: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
  },
  specValue: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  tabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  tabPillText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  tabContentList: {
    gap: 10,
  },
  eventCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  eventHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  eventTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  eventTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  eventAmount: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  eventDesc: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    lineHeight: 16,
  },
  eventFooter: {
    marginTop: 4,
  },
  eventMeta: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
  },
  ticketCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  ticketTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ticketNo: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
  },
  ticketStatusPill: {
    backgroundColor: 'rgba(107, 114, 128, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  ticketStatusText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 10,
    color: '#6B7280',
    textTransform: 'uppercase',
  },
  ticketTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  ticketDate: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
  },
  ppmCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  ppmTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ppmFreq: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
  },
  ppmStatus: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  ppmScope: {
    fontFamily: 'Urbanist-Medium', fontSize: 13,
  },
  ppmDate: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    gap: 8,
  },
  emptyBoxText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    textAlign: 'center',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
  loadingText: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  errorText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
    textAlign: 'center',
  },
  backButton: {
    backgroundColor: '#3B82F6',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 8,
  },
});
