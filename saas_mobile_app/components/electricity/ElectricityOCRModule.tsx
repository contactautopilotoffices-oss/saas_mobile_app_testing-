import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView, TextInput, ActivityIndicator,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import IconButton from '@/components/ui/IconButton';
import { toast } from '@/lib/toast';
import { AppToast } from '@/components/ui/AppToast';
import { X, Search, ShieldCheck, Zap, Target, AlertCircle, BarChart3, ChevronLeft, CheckCircle2, RotateCcw } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme } from '@/context';
import { electricityService, istToday, localDateFromYmd } from '@/services/electricityService';
import { cleanServerError } from '@/components/water/serverFile';

/**
 * OCR Control Center — port of web ElectricityOCRModule (opened from the
 * analytics "OCR Insights" button with the month's readings): readings that carry
 * a photo, KPI tiles (today, accuracy, mismatches, avg confidence), status filter,
 * search, property filter (org view), and a detail view with Verify / Retake.
 * Verify sends closing_reading = ocr_reading like web; Retake WhatsApps the logger
 * (server). Both go to PATCH /api/electricity/readings.
 */

export interface OcrReading {
  id: string;
  meter_id: string;
  property_id: string;
  reading_date: string;
  created_at?: string;
  opening_reading: number;
  closing_reading: number;
  photo_url?: string | null;
  ocr_reading?: number | null;
  ocr_confidence?: number | null;
  ocr_status?: string | null;
  meter?: { name?: string; meter_number?: string | null } | null;
  property?: { id: string; name?: string } | null;
  created_by_user?: { full_name?: string } | null;
  user?: { full_name?: string } | null;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  readings: OcrReading[];
  properties?: { id: string; name: string }[];
  meterNames?: Record<string, string>;
  colors: typeof Colors.light;
  onChanged?: () => void;
}

const FILTERS = ['all', 'verified', 'mismatch', 'review', 'retake', 'pending'] as const;
const STATUS_COLORS: Record<string, string> = {
  verified: '#10b981', mismatch: '#ef4444', review: '#f59e0b', retake: '#94a3b8', pending: '#3b82f6',
};
/** Light mode: deeper shades of the status colours so text/icons stay readable on white. */
const DEEP: Record<string, string> = {
  '#10b981': '#047857', '#ef4444': '#DC2626', '#f59e0b': '#B45309', '#94a3b8': '#64748B', '#3b82f6': '#1D4ED8',
};
const label = (s?: string | null) => {
  const k = s || 'pending';
  return k.charAt(0).toUpperCase() + k.slice(1);
};

export default function ElectricityOCRModule({ visible, onClose, readings, properties = [], meterNames = {}, colors, onChanged }: Props) {
  const [local, setLocal] = useState<OcrReading[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [search, setSearch] = useState('');
  const [propertyId, setPropertyId] = useState('all');
  const [selected, setSelected] = useState<OcrReading | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => { setLocal(readings.filter((r) => r.photo_url)); }, [readings]);
  useEffect(() => { if (!visible) { setSelected(null); setFullscreen(false); } }, [visible]);

  const meterName = (r: OcrReading) => r.meter?.name || meterNames[r.meter_id] || 'Meter';

  const stats = useMemo(() => {
    const today = istToday();
    const verified = local.filter((r) => r.ocr_status === 'verified').length;
    return {
      todayCount: local.filter((r) => r.reading_date === today).length,
      accuracy: local.length > 0 ? Math.round((verified / local.length) * 100) : 100,
      mismatches: local.filter((r) => r.ocr_status === 'mismatch').length,
      avgConfidence: local.length > 0 ? Math.round(local.reduce((a, r) => a + (Number(r.ocr_confidence) || 0), 0) / local.length) : 0,
    };
  }, [local]);

  const filtered = useMemo(() => local.filter((r) => {
    const q = search.trim().toLowerCase();
    const matchesSearch = !q || meterName(r).toLowerCase().includes(q) || r.id.toLowerCase().includes(q);
    const matchesStatus = filter === 'all' || (r.ocr_status || 'pending') === filter;
    const matchesProperty = propertyId === 'all' || r.property_id === propertyId;
    return matchesSearch && matchesStatus && matchesProperty;
  }), [local, search, filter, propertyId]);

  const updateStatus = async (r: OcrReading, status: 'verified' | 'retake') => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await electricityService.updateReading(r.property_id, r.id, {
        ocr_status: status,
        ...(status === 'verified' && r.ocr_reading ? { closing_reading: Number(r.ocr_reading) } : {}),
      });
      if (!res.success) throw new Error(cleanServerError(res.error?.message) || 'Failed to update reading status');
      const updated = res.data ? { ...r, ...res.data } : { ...r, ocr_status: status };
      setLocal((prev) => prev.map((x) => (x.id === r.id ? { ...x, ...updated } : x)));
      setSelected((prev) => (prev?.id === r.id ? { ...prev, ...updated } : prev));
      toast.success(status === 'verified' ? 'Reading verified' : 'Flagged for re-capture');
      onChanged?.();
    } catch (e: any) {
      toast.fromError(e, "Couldn't update the reading.");
    } finally {
      setBusy(false);
    }
  };

  const { isDark } = useTheme();
  const tx = (c: string) => (isDark ? c : DEEP[c] ?? c);
  const s = makeStyles(colors);
  const chip = (status?: string | null) => {
    const c = STATUS_COLORS[status || 'pending'] || STATUS_COLORS.pending;
    return (
      <View style={[s.chip, { backgroundColor: c + '1A', borderColor: c + '40' }]}>
        <Text style={[s.chipText, { color: tx(c) }]}>{label(status)}</Text>
      </View>
    );
  };

  const renderDetail = (r: OcrReading) => {
    const diff = r.ocr_reading != null ? Number(r.closing_reading) - Number(r.ocr_reading) : null;
    return (
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40 }}>
        <TouchableOpacity style={s.backRow} onPress={() => setSelected(null)}>
          <ChevronLeft size={18} color={colors.textSecondary} /><Text style={s.backText}>All readings</Text>
        </TouchableOpacity>
        <View style={s.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>{meterName(r)}</Text>
            <Text style={s.meta}>
              {localDateFromYmd(r.reading_date.slice(0, 10)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              {r.property?.name ? ` · ${r.property.name}` : ''}
              {(r.created_by_user?.full_name || r.user?.full_name) ? ` · ${r.created_by_user?.full_name || r.user?.full_name}` : ''}
            </Text>
          </View>
          {chip(r.ocr_status)}
        </View>
        {r.photo_url ? (
          <TouchableOpacity onPress={() => setFullscreen(true)} activeOpacity={0.9}>
            <Image source={{ uri: r.photo_url }} style={s.photo} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          </TouchableOpacity>
        ) : null}
        <View style={s.compareRow}>
          <View style={s.compareBox}><Text style={s.compareLabel}>ENTERED</Text><Text style={s.compareVal}>{Number(r.closing_reading).toFixed(2)}</Text></View>
          <View style={s.compareBox}><Text style={s.compareLabel}>AI READ</Text><Text style={s.compareVal}>{r.ocr_reading != null ? Number(r.ocr_reading).toFixed(2) : '—'}</Text></View>
          <View style={s.compareBox}><Text style={s.compareLabel}>CONFIDENCE</Text><Text style={s.compareVal}>{r.ocr_confidence != null ? `${r.ocr_confidence}%` : '—'}</Text></View>
        </View>
        {diff != null && Math.abs(diff) >= 0.01 && (
          <Text style={[s.meta, { color: tx('#f59e0b'), marginTop: 8 }]}>Difference: {diff > 0 ? '+' : ''}{diff.toFixed(2)} kWh</Text>
        )}
        <Text style={[s.meta, { marginTop: 8 }]}>Opening {Number(r.opening_reading).toFixed(2)}</Text>
        <View style={[s.rowBetween, { gap: 10, marginTop: 20 }]}>
          <TouchableOpacity style={[s.actionBtn, { backgroundColor: '#10b981' }, busy && { opacity: 0.6 }]} disabled={busy} onPress={() => updateStatus(r, 'verified')}>
            {busy ? <ActivityIndicator color="#fff" /> : <><CheckCircle2 size={16} color="#fff" /><Text style={s.actionText}>Verify</Text></>}
          </TouchableOpacity>
          <TouchableOpacity style={[s.actionBtn, { backgroundColor: '#64748b' }, busy && { opacity: 0.6 }]} disabled={busy} onPress={() => updateStatus(r, 'retake')}>
            <RotateCcw size={16} color="#fff" /><Text style={s.actionText}>Retake</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[s.container, { paddingTop: insets.top + 8 }]}>
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.headerTitle}>OCR Control Center</Text>
            <View style={[s.row, { marginTop: 2 }]}>
              <ShieldCheck size={12} color={tx('#10b981')} />
              <Text style={s.meta}>AI validation layer for meter readings</Text>
            </View>
          </View>
          <IconButton accessibilityLabel="Close" variant="tinted" size={20} color={colors.textSecondary} onPress={onClose} />
        </View>

        {selected ? renderDetail(selected) : (
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
            <View style={s.kpiGrid}>
              {[
                { label: 'Readings Today', value: String(stats.todayCount), Icon: Zap, color: '#3b82f6' },
                { label: 'OCR Accuracy', value: `${stats.accuracy}%`, Icon: Target, color: '#10b981' },
                { label: 'Mismatches', value: String(stats.mismatches), Icon: AlertCircle, color: '#ef4444' },
                { label: 'Avg. Confidence', value: `${stats.avgConfidence}%`, Icon: BarChart3, color: '#f59e0b' },
              ].map((k) => (
                <View key={k.label} style={s.kpi}>
                  <k.Icon size={16} color={tx(k.color)} />
                  <Text style={s.kpiLabel}>{k.label}</Text>
                  <Text style={s.kpiValue}>{k.value}</Text>
                </View>
              ))}
            </View>

            <View style={s.searchBox}>
              <Search size={16} color={colors.textTertiary} />
              <TextInput style={s.searchInput} placeholder="Search meter or reading id" placeholderTextColor={colors.textTertiary} value={search} onChangeText={setSearch} />
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 10 }}>
              {FILTERS.map((f) => (
                <TouchableOpacity key={f} style={[s.filter, filter === f && s.filterActive]} onPress={() => setFilter(f)}>
                  <Text style={[s.filterText, filter === f && { color: '#fff' }]}>{f === 'all' ? 'All' : label(f)}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {properties.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 10 }}>
                {[{ id: 'all', name: 'All Properties' }, ...properties].map((p) => (
                  <TouchableOpacity key={p.id} style={[s.filter, propertyId === p.id && s.filterActive]} onPress={() => setPropertyId(p.id)}>
                    <Text style={[s.filterText, propertyId === p.id && { color: '#fff' }]}>{p.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}

            {filtered.length === 0 ? (
              <Text style={[s.meta, { textAlign: 'center', marginTop: 30 }]}>No photo readings match.</Text>
            ) : filtered.map((r) => (
              <TouchableOpacity key={r.id} style={s.item} onPress={() => setSelected(r)}>
                {r.photo_url ? <Image source={{ uri: r.photo_url }} style={s.thumb} contentFit="cover" cachePolicy="memory-disk" transition={150} /> : <View style={s.thumb} />}
                <View style={{ flex: 1 }}>
                  <Text style={s.itemTitle} numberOfLines={1}>{meterName(r)}</Text>
                  <Text style={s.meta} numberOfLines={1}>
                    {r.reading_date} · {Number(r.closing_reading).toFixed(1)} vs AI {r.ocr_reading != null ? Number(r.ocr_reading).toFixed(1) : '—'}
                    {r.ocr_confidence != null ? ` (${r.ocr_confidence}%)` : ''}
                  </Text>
                </View>
                {chip(r.ocr_status)}
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        <Modal visible={fullscreen && !!selected?.photo_url} transparent animationType="fade" onRequestClose={() => setFullscreen(false)}>
          <TouchableOpacity style={s.fullscreen} activeOpacity={1} onPress={() => setFullscreen(false)}>
            {selected?.photo_url ? <Image source={{ uri: selected.photo_url }} style={{ width: '100%', height: '80%' }} contentFit="contain" cachePolicy="memory-disk" transition={150} /> : null}
          </TouchableOpacity>
        </Modal>
      </View>
      <AppToast />
    </Modal>
  );
}

function makeStyles(colors: typeof Colors.light) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
    headerTitle: { fontSize: 20, fontFamily: 'Poppins-SemiBold', color: colors.text },
    closeBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
    row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    meta: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary },
    title: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: colors.text },
    kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    kpi: { width: '47.5%', padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, gap: 4 },
    kpiLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase' },
    kpiValue: { fontSize: 20, fontFamily: 'Poppins-SemiBold', color: colors.text },
    searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    searchInput: { flex: 1, paddingVertical: 10, color: colors.text, fontFamily: 'Urbanist-SemiBold' },
    filter: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    filterActive: { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill },
    filterText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.textSecondary },
    item: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginBottom: 8 },
    thumb: { width: 48, height: 48, borderRadius: 10, backgroundColor: colors.border },
    itemTitle: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1 },
    chipText: { fontSize: 10, fontFamily: 'Poppins-SemiBold' },
    backRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 12 },
    backText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.textSecondary },
    photo: { width: '100%', height: 260, borderRadius: 16, marginTop: 14, backgroundColor: colors.border },
    compareRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
    compareBox: { flex: 1, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    compareLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary },
    compareVal: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: colors.text, marginTop: 2 },
    actionBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 14 },
    actionText: { color: '#fff', fontSize: 15, fontFamily: 'Poppins-SemiBold' },
    fullscreen: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  });
}
