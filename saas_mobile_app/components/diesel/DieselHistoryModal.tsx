import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  X, ChevronLeft, ChevronRight, Pencil, Save, Trash2, CheckSquare, Square, Download, Upload, Clock, Zap, Fuel, IndianRupee,
} from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme } from '@/context';
import { dieselService, istToday, type Generator } from '@/services/dieselService';
import { downloadServerFile, XLSX_MIME } from '@/components/water/serverFile';
import DieselImportModal from './DieselImportModal';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import {
  type ReadingWithGenerator, type EditValues, monthKey, monthRange, shiftMonth, formatMonthLabel, formatDayLabel,
  isEditableDate, startEditValues, saveReadingEdit, confirmBulkDelete, generatorName,
} from './dieselReadingEdit';

interface Props {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  generators: Generator[];
  colors: typeof Colors.light;
  /** may edit / delete / import (server re-checks) */
  canManage?: boolean;
  /** 30-day average litres per generator, for alert_status on edit */
  averages?: Record<string, number>;
  onDataChange?: () => void;
}

/**
 * Logbook — port of web DieselHistoryModal: month navigator (no future months), generator
 * filter, entries grouped by day, inline edit of TODAY's entries (closing hours / kWh /
 * level, added litres, notes; same validations, saved through the create/update POST),
 * delete mode with select-all / per-day select and bulk delete. Adds the web register's
 * Excel export (diesel-export) and the CSV/XLSX import.
 */
export default function DieselHistoryModal({
  visible, onClose, propertyId, generators, colors, canManage, averages, onDataChange,
}: Props) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const [month, setMonth] = useState(monthKey());
  const [genFilter, setGenFilter] = useState<string>('all');
  const [readings, setReadings] = useState<ReadingWithGenerator[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<EditValues | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const isCurrentMonth = month === monthKey();

  const load = useCallback(async () => {
    if (!propertyId) return;
    setIsLoading(true);
    setError(null);
    const { start, end } = monthRange(month);
    const res = await dieselService.fetchReadings(propertyId, {
      fromDate: start,
      toDate: end,
      generatorId: genFilter === 'all' ? undefined : genFilter,
    });
    if (!res.success) setError(String(res.error || 'Failed to load history'));
    setReadings((res.data || []) as ReadingWithGenerator[]);
    setIsLoading(false);
  }, [propertyId, month, genFilter]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  useEffect(() => {
    if (!visible) {
      setEditingId(null);
      setDeleteMode(false);
      setSelected(new Set());
    }
  }, [visible]);

  const grouped = useMemo(() => {
    const map: Record<string, ReadingWithGenerator[]> = {};
    readings.forEach((r) => {
      (map[r.reading_date] = map[r.reading_date] || []).push(r);
    });
    return Object.keys(map).sort((a, b) => (a < b ? 1 : -1)).map((date) => ({ date, items: map[date] }));
  }, [readings]);

  const totals = useMemo(() => readings.reduce(
    (acc, r) => ({
      litres: acc.litres + (r.computed_consumed_litres || 0),
      hours: acc.hours + Math.max(0, (r.closing_hours || 0) - (r.opening_hours || 0)),
      kwh: acc.kwh + Math.max(0, (r.closing_kwh || 0) - (r.opening_kwh || 0)),
      cost: acc.cost + (r.computed_cost || 0),
    }),
    { litres: 0, hours: 0, kwh: 0, cost: 0 },
  ), [readings]);

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const toggleAll = () => setSelected(selected.size === readings.length ? new Set() : new Set(readings.map((r) => r.id)));
  const toggleDay = (items: ReadingWithGenerator[]) => setSelected((prev) => {
    const next = new Set(prev);
    const all = items.every((r) => next.has(r.id));
    items.forEach((r) => (all ? next.delete(r.id) : next.add(r.id)));
    return next;
  });

  const handleBulkDelete = async () => {
    setIsDeleting(true);
    const ok = await confirmBulkDelete(propertyId, [...selected]);
    setIsDeleting(false);
    if (ok) {
      setSelected(new Set());
      setDeleteMode(false);
      await load();
      onDataChange?.();
    }
  };

  const handleSave = async (r: ReadingWithGenerator) => {
    if (!editValues) return;
    setIsSaving(true);
    const tank = r.generator?.tank_capacity_litres ?? generators.find((g) => g.id === r.generator_id)?.tank_capacity_litres;
    const ok = await saveReadingEdit(r, editValues, { tankCapacity: tank, average: averages?.[r.generator_id] });
    setIsSaving(false);
    if (ok) {
      setEditingId(null);
      setEditValues(null);
      await load();
      onDataChange?.();
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const { start, end } = monthRange(month);
      const qs = new URLSearchParams({ propertyId, startDate: start, endDate: end });
      if (genFilter !== 'all') qs.set('generatorId', genFilter);
      await downloadServerFile(`/api/diesel/export?${qs.toString()}`, `Diesel_Report_${month}_${istToday()}.xlsx`, XLSX_MIME);
    } catch (e: any) {
      toast.fromError(e, "Couldn't export the readings.");
    } finally {
      setIsExporting(false);
    }
  };

  const chip = (active: boolean) => [styles.chip, { borderColor: colors.border, backgroundColor: active ? colors.primaryFill : 'transparent' }];

  const renderEdit = (r: ReadingWithGenerator) => {
    const field = (label: string, key: keyof EditValues, numeric = true) => (
      <View style={styles.editField} key={key}>
        <Text style={[styles.editLabel, { color: colors.textSecondary }]}>{label}</Text>
        <TextInput
          style={[styles.editInput, { color: colors.text, borderColor: colors.border }]}
          keyboardType={numeric ? 'decimal-pad' : 'default'}
          value={editValues?.[key] ?? ''}
          onChangeText={(t) => setEditValues((v) => (v ? { ...v, [key]: t } : v))}
          placeholderTextColor={colors.textTertiary}
        />
      </View>
    );
    return (
      <View style={styles.editGrid}>
        {field('Closing Run Hours', 'closing_hours')}
        {field('Closing kWh', 'closing_kwh')}
        {field('Closing Level (L)', 'closing_diesel_level')}
        {field('Added (L)', 'diesel_added_litres')}
        <View style={[styles.editField, { width: '100%' }]}>
          <Text style={[styles.editLabel, { color: colors.textSecondary }]}>Notes</Text>
          <TextInput
            style={[styles.editInput, { color: colors.text, borderColor: colors.border }]}
            value={editValues?.notes ?? ''}
            onChangeText={(t) => setEditValues((v) => (v ? { ...v, notes: t } : v))}
          />
        </View>
        <View style={styles.editActions}>
          <TouchableOpacity style={[styles.btn, { borderColor: colors.border }]} onPress={() => { setEditingId(null); setEditValues(null); }}>
            <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Bold' }}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]} onPress={() => handleSave(r)} disabled={isSaving}>
            {isSaving ? <ActivityIndicator size="small" color="#FFF" /> : <><Save size={14} color="#FFF" /><Text style={styles.btnTextLight}>Save</Text></>}
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={[styles.container, { backgroundColor: colors.background, paddingBottom: insets.bottom }]}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.text }]}>Logbook</Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Daily Diesel Entries</Text>
          </View>
          <TouchableOpacity onPress={handleExport} style={styles.iconBtn} disabled={isExporting}>
            {isExporting ? <ActivityIndicator size="small" color={colors.primary} /> : <Download size={18} color={colors.text} />}
          </TouchableOpacity>
          {canManage && (
            <TouchableOpacity onPress={() => setShowImport(true)} style={styles.iconBtn}>
              <Upload size={18} color={colors.text} />
            </TouchableOpacity>
          )}
          {canManage && (
            <TouchableOpacity onPress={() => { setDeleteMode((d) => !d); setSelected(new Set()); setEditingId(null); }} style={styles.iconBtn}>
              <Trash2 size={18} color={deleteMode ? '#EF4444' : colors.text} />
            </TouchableOpacity>
          )}
          <IconButton accessibilityLabel="Close" size={20} color={colors.text} onPress={onClose} />
        </View>

        {/* Month navigator */}
        <View style={[styles.monthNav, { borderColor: colors.border }]}>
          <TouchableOpacity onPress={() => setMonth((m) => shiftMonth(m, -1))} style={styles.iconBtn}>
            <ChevronLeft size={18} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.monthText, { color: colors.text }]}>{formatMonthLabel(month)}</Text>
          <TouchableOpacity onPress={() => !isCurrentMonth && setMonth((m) => shiftMonth(m, 1))} style={[styles.iconBtn, { opacity: isCurrentMonth ? 0.3 : 1 }]} disabled={isCurrentMonth}>
            <ChevronRight size={18} color={colors.text} />
          </TouchableOpacity>
        </View>

        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <TouchableOpacity style={chip(genFilter === 'all')} onPress={() => setGenFilter('all')}>
              <Text style={[styles.chipText, { color: genFilter === 'all' ? '#FFF' : colors.textSecondary }]}>All DGs</Text>
            </TouchableOpacity>
            {generators.map((g) => (
              <TouchableOpacity key={g.id} style={chip(genFilter === g.id)} onPress={() => setGenFilter(g.id)}>
                <Text style={[styles.chipText, { color: genFilter === g.id ? '#FFF' : colors.textSecondary }]}>{g.name}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {/* Month totals */}
        <View style={styles.totalsRow}>
          {[
            { icon: <Fuel size={12} color="#F59E0B" />, text: `${Math.round(totals.litres).toLocaleString()} L` },
            { icon: <Clock size={12} color="#3B82F6" />, text: `${totals.hours.toFixed(1)} h` },
            { icon: <Zap size={12} color="#F97316" />, text: `${Math.round(totals.kwh).toLocaleString()} kWh` },
            { icon: <IndianRupee size={12} color="#10B981" />, text: `₹${Math.round(totals.cost).toLocaleString()}` },
          ].map((t, i) => (
            <View key={i} style={[styles.totalPill, { borderColor: colors.border }]}>
              {t.icon}
              <Text style={[styles.totalText, { color: colors.text }]}>{t.text}</Text>
            </View>
          ))}
        </View>

        {deleteMode && (
          <View style={[styles.deleteBar, { borderColor: colors.border }]}>
            <TouchableOpacity onPress={toggleAll} style={styles.row}>
              {selected.size > 0 && selected.size === readings.length ? <CheckSquare size={16} color="#EF4444" /> : <Square size={16} color={colors.textSecondary} />}
              <Text style={[styles.deleteBarText, { color: colors.text }]}>Select all ({readings.length})</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, { backgroundColor: '#EF4444', borderColor: '#EF4444', opacity: selected.size === 0 ? 0.5 : 1 }]}
              disabled={selected.size === 0 || isDeleting}
              onPress={handleBulkDelete}
            >
              {isDeleting ? <ActivityIndicator size="small" color="#FFF" /> : <><Trash2 size={14} color="#FFF" /><Text style={styles.btnTextLight}>Delete {selected.size}</Text></>}
            </TouchableOpacity>
          </View>
        )}

        {isLoading && readings.length === 0 ? (
          <LoadingState variant="list" count={6} style={{ padding: 16 }} />
        ) : error ? (
          <ErrorState message={error} onRetry={load} retrying={isLoading} />
        ) : grouped.length === 0 ? (
          <View style={styles.center}>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No entries for {formatMonthLabel(month)}</Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
            {grouped.map(({ date, items }) => (
              <View key={date} style={{ marginBottom: 16 }}>
                <TouchableOpacity disabled={!deleteMode} onPress={() => toggleDay(items)} style={styles.dayHeader}>
                  {deleteMode && (items.every((r) => selected.has(r.id)) ? <CheckSquare size={14} color="#EF4444" /> : <Square size={14} color={colors.textSecondary} />)}
                  <Text style={[styles.dayText, { color: colors.textSecondary }]}>{formatDayLabel(date)}</Text>
                </TouchableOpacity>
                {items.map((r) => {
                  const editing = editingId === r.id;
                  const runHours = Math.max(0, (r.closing_hours || 0) - (r.opening_hours || 0));
                  const kwh = Math.max(0, (r.closing_kwh || 0) - (r.opening_kwh || 0));
                  const isSel = selected.has(r.id);
                  return (
                    <TouchableOpacity
                      key={r.id}
                      activeOpacity={deleteMode ? 0.7 : 1}
                      onPress={() => deleteMode && toggle(r.id)}
                      style={[styles.card, { backgroundColor: colors.card, borderColor: isSel ? '#EF4444' : editing ? colors.primary : colors.border }]}
                    >
                      <View style={styles.cardTop}>
                        <View style={[styles.row, { flex: 1 }]}>
                          {deleteMode && (isSel ? <CheckSquare size={16} color="#EF4444" /> : <Square size={16} color={colors.textSecondary} />)}
                          <Text style={[styles.genName, { color: colors.text }]}>{generatorName(generators, r)}</Text>
                          {editing && <Text style={[styles.editingTag, { color: colors.primary }]}>EDITING</Text>}
                          {r.alert_status === 'warning' && <Text style={[styles.warnTag, !isDark && { color: '#B45309' }]}>HIGH</Text>}
                        </View>
                        {!deleteMode && !editing && canManage && isEditableDate(r.reading_date) && (
                          <TouchableOpacity onPress={() => { setEditingId(r.id); setEditValues(startEditValues(r)); }} style={styles.iconBtn}>
                            <Pencil size={15} color={colors.textSecondary} />
                          </TouchableOpacity>
                        )}
                      </View>
                      {editing ? renderEdit(r) : (
                        <>
                          <View style={styles.statsRow}>
                            <Stat label="Run Hours" value={`${(r.opening_hours ?? 0).toFixed(1)} → ${(r.closing_hours ?? 0).toFixed(1)}`} sub={`${runHours.toFixed(1)} h`} colors={colors} />
                            <Stat label="kWh" value={`${(r.opening_kwh ?? 0).toLocaleString()} → ${(r.closing_kwh ?? 0).toLocaleString()}`} sub={`+${kwh.toLocaleString()}`} colors={colors} />
                          </View>
                          <View style={styles.statsRow}>
                            <Stat label="Diesel (L)" value={`${r.opening_diesel_level ?? 0} → ${r.closing_diesel_level ?? 0}`} sub={r.diesel_added_litres ? `+${r.diesel_added_litres} added` : undefined} colors={colors} />
                            <Stat label="Consumed / Cost" value={`${Math.round(r.computed_consumed_litres || 0)} L`} sub={r.computed_cost ? `₹${Math.round(r.computed_cost).toLocaleString()}` : '-'} colors={colors} />
                          </View>
                          {(r.notes || r.user?.full_name) ? (
                            <Text style={[styles.notes, { color: colors.textTertiary }]} numberOfLines={2}>
                              {[r.notes, r.user?.full_name ? `by ${r.user.full_name}` : null].filter(Boolean).join(' · ')}
                            </Text>
                          ) : null}
                        </>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      <DieselImportModal
        visible={showImport}
        onClose={() => setShowImport(false)}
        propertyId={propertyId}
        generators={generators}
        colors={colors}
        onSuccess={() => { load(); onDataChange?.(); }}
      />
      <AppToast />
    </Modal>
  );
}

function Stat({ label, value, sub, colors }: { label: string; value: string; sub?: string; colors: typeof Colors.light }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={[styles.statLabel, { color: colors.textTertiary }]}>{label}</Text>
      <Text style={[styles.statValue, { color: colors.text }]} numberOfLines={1}>{value}</Text>
      {sub ? <Text style={[styles.statSub, { color: colors.textSecondary }]}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, gap: 4 },
  title: { fontSize: 20, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  iconBtn: { padding: 8 },
  monthNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 12, borderWidth: 1, borderRadius: 14, paddingHorizontal: 4 },
  monthText: { fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  chipRow: { paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1 },
  chipText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  totalsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 16 },
  totalPill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4 },
  totalText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
  deleteBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 10, padding: 10, borderWidth: 1, borderRadius: 12 },
  deleteBarText: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', marginLeft: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 14, fontFamily: 'Urbanist-SemiBold' },
  dayHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  dayText: { fontSize: 12, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.5 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 8 },
  cardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  genName: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  editingTag: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
  warnTag: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#F59E0B' },
  statsRow: { flexDirection: 'row', gap: 12, marginTop: 6 },
  statLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase' },
  statValue: { fontSize: 13, fontFamily: 'Urbanist-Bold' },
  statSub: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  notes: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 8 },
  editGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  editField: { width: '47%' },
  editLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', marginBottom: 4 },
  editInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  editActions: { width: '100%', flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  btnTextLight: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
