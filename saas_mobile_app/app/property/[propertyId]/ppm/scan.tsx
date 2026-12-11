// @ts-nocheck
import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ScrollView,
} from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ppmService, todayIST } from '@/services/ppmService';
import type { PPMSchedule, ScannedAsset } from '@/services/ppmService';
import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import ScannerView from '@/components/shared/ScannerView';
import { useTenantGlass, readableTone, type TenantGlass } from '@/components/tenant/tenantGlass';
import {
  Calendar,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Clock,
  MapPin,
} from 'lucide-react-native';

/**
 * PPM QR scan — same lookup as web GET /api/assets/scan/[token]:
 * the printed asset QR carries assets.qr_token; the asset's PPM schedules are
 * the ppm_schedules rows linked by asset_id.
 */

type ScreenState = 'scanning' | 'found';

// Real ppm_schedules statuses (same as web STATUS_CONFIG)
const STATUS_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  pending: { label: 'Pending', color: '#F59E0B', bg: 'rgba(245,158,11,0.15)' },
  done: { label: 'Done', color: '#10B981', bg: 'rgba(16,185,129,0.15)' },
  postponed: { label: 'Postponed', color: '#F43F5E', bg: 'rgba(244,63,94,0.15)' },
  skipped: { label: 'Skipped', color: '#94A3B8', bg: 'rgba(148,163,184,0.15)' },
};

function statusStyle(status: string) {
  return STATUS_STYLE[status] || { label: status || 'Unknown', color: '#94A3B8', bg: 'rgba(148,163,184,0.15)' };
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const day = String(dateStr).slice(0, 10);
  return new Date(day + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Whole days from today (IST) to the given YYYY-MM-DD. */
function daysUntil(dateStr?: string | null): number {
  if (!dateStr) return 999;
  const target = Date.parse(String(dateStr).slice(0, 10) + 'T00:00:00Z');
  const today = Date.parse(todayIST() + 'T00:00:00Z');
  return Math.round((target - today) / 86400000);
}

export default function PPMScanScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);

  const [state, setState] = useState<ScreenState>('scanning');
  const [asset, setAsset] = useState<ScannedAsset | null>(null);
  const [schedules, setSchedules] = useState<PPMSchedule[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const lookupAsset = useCallback(async (code: string) => {
    if (!code || isLoading) return;
    setIsLoading(true);
    try {
      const res = await ppmService.scanAsset(code.trim(), propertyId);
      if (!res.success) throw new Error(String(res.error || 'Lookup failed'));

      if (!res.data?.asset) {
        Alert.alert('Not found', 'This QR code does not match any asset');
        return;
      }
      setAsset(res.data.asset);
      setSchedules(res.data.schedules || []);
      setState('found');
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to look up asset');
    } finally {
      setIsLoading(false);
    }
  }, [propertyId, isLoading]);

  const handleReset = () => {
    setState('scanning');
    setAsset(null);
    setSchedules([]);
  };

  if (state === 'scanning') {
    return (
      <ScannerView
        title="PPM Scanner"
        subtitle="Scan the asset QR label"
        onScan={lookupAsset}
        onClose={() => router.back()}
        isLoading={isLoading}
      />
    );
  }

  const assetName = asset?.name || 'Unknown Asset';
  const assetMeta = [asset?.asset_code, asset?.floor, asset?.location].filter(Boolean).join(' · ');

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <LinearGradient colors={g.isDark ? ['#0f172a', '#1e1b4b', '#0f172a'] : ['#eef2f6', '#f8fafc', '#ffffff']} style={StyleSheet.absoluteFill} />

      {/* Header */}
      <SafeBlurView intensity={40} tint={g.blurTint} style={[styles.header, { borderColor: g.line(0.08) }]}>
        <LinearGradient colors={g.isDark ? ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.1)'] : ['rgba(255,255,255,0.7)', 'rgba(255,255,255,0.5)', 'rgba(15,23,42,0.02)']} style={StyleSheet.absoluteFill} />
        <TouchableOpacity style={styles.headerBtn} onPress={() => router.back()}>
          <Text style={{ color: g.pick('#E6EBEE', '#1D1D1F'), fontSize: 22 }}>✕</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{assetName}</Text>
        <View style={{ width: 40 }} />
      </SafeBlurView>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {!!assetMeta && (
          <View style={styles.metaItem}>
            <MapPin size={12} color={g.pick('#94A3B8', '#64748B')} />
            <Text style={styles.metaItemText}>{assetMeta}</Text>
          </View>
        )}

        <Text style={styles.sectionLabel}>Maintenance Schedules</Text>

        {schedules.length === 0 && (
          <Text style={styles.scheduleDesc}>No PPM schedules are linked to this asset.</Text>
        )}

        {schedules.map((s) => {
          const st = statusStyle(s.status);
          const days = daysUntil(s.planned_date);
          const overdue = s.status !== 'done' && days < 0;
          return (
            <SafeBlurView
              key={s.id}
              intensity={40}
              tint={g.blurTint}
              style={[styles.scheduleCard, { borderColor: g.line(0.08) }]}
            >
              <LinearGradient
                colors={g.isDark ? ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.08)'] : ['rgba(255,255,255,0.9)', 'rgba(255,255,255,0.75)', 'rgba(15,23,42,0.02)']}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.scheduleInner}>
                <View style={styles.scheduleTop}>
                  <View style={styles.scheduleLeft}>
                    <Text style={styles.scheduleType}>{s.system_name}</Text>
                    <Text style={styles.scheduleDesc} numberOfLines={2}>
                      {[s.detail_name || s.scope_of_work, s.frequency].filter(Boolean).join(' · ') || 'No details'}
                    </Text>
                  </View>
                  <View style={[styles.statusBadge, { backgroundColor: st.bg }]}>
                    <Text style={[styles.statusText, { color: readableTone(st.color, g.isDark) }]}>{st.label}</Text>
                  </View>
                </View>

                <View style={styles.scheduleMeta}>
                  <View style={styles.metaItem}>
                    <Calendar size={12} color={g.pick('#94A3B8', '#64748B')} />
                    <Text style={styles.metaItemText}>Planned: {formatDate(s.planned_date)}</Text>
                  </View>
                  {s.status === 'done' ? (
                    <View style={styles.metaItem}>
                      <CheckCircle2 size={12} color="#10B981" />
                      <Text style={[styles.metaItemText, { color: readableTone('#10B981', g.isDark) }]}>
                        Done {s.done_date ? formatDate(s.done_date) : ''}
                      </Text>
                    </View>
                  ) : overdue ? (
                    <View style={styles.metaItem}>
                      <AlertTriangle size={12} color="#EF4444" />
                      <Text style={[styles.metaItemText, { color: readableTone('#EF4444', g.isDark) }]}>
                        {Math.abs(days)} days overdue
                      </Text>
                    </View>
                  ) : s.status === 'pending' ? (
                    <View style={styles.metaItem}>
                      <Clock size={12} color={g.pick('#94A3B8', '#64748B')} />
                      <Text style={styles.metaItemText}>
                        {days === 0 ? 'Due today' : `${days} days left`}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </SafeBlurView>
          );
        })}

        <TouchableOpacity style={styles.rescanBtn} onPress={handleReset}>
          <RotateCcw size={14} color="#64748B" />
          <Text style={styles.rescanText}>Scan Another Asset</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 16, paddingTop: 8, paddingBottom: 100, gap: 10 },

  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, marginBottom: 8, borderBottomWidth: 1, borderRadius: 0 },
  headerBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: g.glass(0.08), justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: g.pick('#E6EBEE', '#1D1D1F'), flex: 1, textAlign: 'center', marginHorizontal: 8 },

  sectionLabel: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },

  scheduleCard: { borderRadius: 18, borderWidth: 1, overflow: 'hidden', backgroundColor: g.pick(undefined, '#FFFFFF') },
  scheduleInner: { padding: 16, position: 'relative', zIndex: 1 },
  scheduleTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 },
  scheduleLeft: { flex: 1, paddingRight: 8 },
  scheduleType: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: g.pick('#E6EBEE', '#1D1D1F'), textTransform: 'capitalize' },
  scheduleDesc: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569'), marginTop: 2 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  statusText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'capitalize' },

  scheduleMeta: { flexDirection: 'row', gap: 16 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaItemText: { fontSize: 11, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569') },

  rescanBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 14 },
  rescanText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: '#64748B' },
});
