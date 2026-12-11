import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Alert, RefreshControl,
} from 'react-native';
import IconButton from '@/components/ui/IconButton';
import { toast } from '@/lib/toast';
import { ChevronLeft, ChevronRight, Zap, Clock, Fuel, Pencil, Save, X, Trash2, CheckSquare, Square } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme } from '@/context';
import { dieselService, type Generator } from '@/services/dieselService';
import { LoadingState } from '@/components/ui/StateViews';
import {
  type ReadingWithGenerator, type EditValues, monthKey, monthRange, shiftMonth, formatMonthLabel,
  isEditableDate, startEditValues, saveReadingEdit, confirmBulkDelete,
} from './dieselReadingEdit';

type ViewTab = 'energy' | 'runhours' | 'fuel';

interface Props {
  propertyId: string;
  generators: Generator[];
  colors: typeof Colors.light;
  canManage?: boolean;
  averages?: Record<string, number>;
  onDataChange?: () => void;
}

const TABS: { key: ViewTab; label: string; Icon: any }[] = [
  { key: 'energy', label: 'Energy', Icon: Zap },
  { key: 'runhours', label: 'Run Hours', Icon: Clock },
  { key: 'fuel', label: 'Fuel', Icon: Fuel },
];

const dayName = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

/**
 * Port of web DieselRegisterView: one generator, one month, three registers (Energy:
 * opening/closing kWh + consumption + cost; Run Hours: opening/closing hours + run;
 * Fuel: opening / added / closing / consumed litres + cost). Today's row can be edited
 * inline (web: isToday && isCurrentMonth); any row can be deleted, plus delete mode with
 * select-all and bulk delete. The web table becomes a compact row list on a phone.
 */
export default function DieselRegisterView({ propertyId, generators, colors, canManage, averages, onDataChange }: Props) {
  const { isDark } = useTheme();
  const [tab, setTab] = useState<ViewTab>('energy');
  const [month, setMonth] = useState(monthKey());
  const [genId, setGenId] = useState<string>('');
  const [readings, setReadings] = useState<ReadingWithGenerator[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<EditValues | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const activeGenerators = useMemo(() => generators.filter((g) => g.status !== 'inactive'), [generators]);
  useEffect(() => {
    if (!genId && activeGenerators.length > 0) setGenId(activeGenerators[0].id);
  }, [activeGenerators, genId]);

  const generator = activeGenerators.find((g) => g.id === genId);
  const isCurrentMonth = month === monthKey();

  // A month already seen paints from the query cache at once; the network result replaces it
  // (owner 2026-11-24: pages opened once show their data directly; 'diesel' root is persisted).
  const qc = useQueryClient();
  const load = useCallback(async () => {
    if (!propertyId || !genId) return;
    const key = ['diesel', 'register', propertyId, genId, month];
    const cached = qc.getQueryData(key) as ReadingWithGenerator[] | undefined;
    if (cached) setReadings(cached);
    else setIsLoading(true);
    setError(null);
    const { start, end } = monthRange(month);
    const res = await dieselService.fetchReadings(propertyId, { generatorId: genId, fromDate: start, toDate: end });
    if (!res.success) {
      setError(String(res.error || 'Failed to load readings'));
      if (!cached) setReadings([]);
    } else {
      const rows = (res.data || []) as ReadingWithGenerator[];
      qc.setQueryData(key, rows);
      setReadings(rows);
    }
    setIsLoading(false);
  }, [propertyId, genId, month, qc]);

  useEffect(() => { load(); }, [load]);

  const changed = async () => { await load(); onDataChange?.(); };

  const handleDelete = (id: string) => {
    Alert.alert('Delete entry', 'Are you sure you want to delete this log entry?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          const res = await dieselService.deleteReading(id, propertyId);
          if (!res.success) toast.fromError(res.error, "Couldn't delete the reading.");
          else changed();
        },
      },
    ]);
  };

  const handleBulkDelete = async () => {
    if (await confirmBulkDelete(propertyId, [...selected])) {
      setSelected(new Set());
      setDeleteMode(false);
      changed();
    }
  };

  const handleSave = async (r: ReadingWithGenerator) => {
    if (!editValues) return;
    setIsSaving(true);
    const ok = await saveReadingEdit(r, editValues, { tankCapacity: generator?.tank_capacity_litres, average: averages?.[r.generator_id] });
    setIsSaving(false);
    if (ok) { setEditingId(null); setEditValues(null); changed(); }
  };

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const columns = useMemo(() => {
    if (tab === 'energy') return ['Opening kWh', 'Closing kWh', 'Units', 'Cost'];
    if (tab === 'runhours') return ['Opening h', 'Closing h', 'Run h'];
    return ['Open L', 'Added', 'Close L', 'Used', 'Cost'];
  }, [tab]);

  const cells = (r: ReadingWithGenerator): { text: string; tone?: 'good' | 'muted' | 'cost' }[] => {
    const cost = r.computed_cost ? `₹${Math.round(r.computed_cost).toLocaleString()}` : '-';
    if (tab === 'energy') {
      const units = (r.closing_kwh || 0) - (r.opening_kwh || 0);
      return [
        { text: (r.opening_kwh ?? 0).toLocaleString(), tone: 'muted' },
        { text: (r.closing_kwh ?? 0).toLocaleString() },
        { text: `+${units.toLocaleString()}`, tone: units > 0 ? 'good' : 'muted' },
        { text: cost, tone: 'cost' },
      ];
    }
    if (tab === 'runhours') {
      const run = (r.closing_hours || 0) - (r.opening_hours || 0);
      return [
        { text: (r.opening_hours ?? 0).toFixed(1), tone: 'muted' },
        { text: (r.closing_hours ?? 0).toFixed(1) },
        { text: `+${run.toFixed(1)}`, tone: run > 0 ? 'good' : 'muted' },
      ];
    }
    const consumed = r.computed_consumed_litres ?? ((r.opening_diesel_level || 0) + (r.diesel_added_litres || 0) - (r.closing_diesel_level || 0));
    return [
      { text: String(r.opening_diesel_level ?? 0), tone: 'muted' },
      { text: r.diesel_added_litres > 0 ? `+${r.diesel_added_litres}` : '-', tone: r.diesel_added_litres > 0 ? 'good' : 'muted' },
      { text: String(r.closing_diesel_level ?? 0) },
      { text: String(Math.round(consumed)) },
      { text: cost, tone: 'cost' },
    ];
  };

  const toneColor = (tone?: string) =>
    tone === 'good' ? (isDark ? '#10B981' : '#047857') : tone === 'muted' ? colors.textTertiary : tone === 'cost' ? (isDark ? '#3B82F6' : '#1D4ED8') : colors.text;

  const renderEdit = (r: ReadingWithGenerator) => {
    const fields: { label: string; key: keyof EditValues }[] =
      tab === 'energy' ? [{ label: 'Closing kWh', key: 'closing_kwh' }]
        : tab === 'runhours' ? [{ label: 'Closing Hours', key: 'closing_hours' }]
          : [{ label: 'Added (L)', key: 'diesel_added_litres' }, { label: 'Closing Level (L)', key: 'closing_diesel_level' }];
    return (
      <View style={styles.editRow}>
        {fields.map((f) => (
          <View key={f.key} style={{ flex: 1 }}>
            <Text style={[styles.editLabel, { color: colors.textSecondary }]}>{f.label}</Text>
            <TextInput
              style={[styles.editInput, { color: colors.text, borderColor: colors.border }]}
              keyboardType="decimal-pad"
              value={editValues?.[f.key] ?? ''}
              onChangeText={(t) => setEditValues((v) => (v ? { ...v, [f.key]: t } : v))}
            />
          </View>
        ))}
        <TouchableOpacity onPress={() => handleSave(r)} disabled={isSaving} style={styles.iconBtn}>
          {isSaving ? <ActivityIndicator size="small" color="#10B981" /> : <Save size={18} color="#10B981" />}
        </TouchableOpacity>
        <IconButton accessibilityLabel="Cancel edit" size={18} color={colors.textSecondary} onPress={() => { setEditingId(null); setEditValues(null); }} />
      </View>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      {/* Tabs */}
      <View style={[styles.tabs, { borderColor: colors.border }]}>
        {TABS.map(({ key, label, Icon }) => (
          <TouchableOpacity key={key} onPress={() => { setTab(key); setEditingId(null); }} style={[styles.tab, tab === key && { backgroundColor: colors.primaryFill }]}>
            <Icon size={13} color={tab === key ? '#FFF' : colors.textSecondary} />
            <Text style={[styles.tabText, { color: tab === key ? '#FFF' : colors.textSecondary }]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Generator + month */}
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {activeGenerators.map((g) => (
            <TouchableOpacity key={g.id} onPress={() => { setGenId(g.id); setSelected(new Set()); }}
              style={[styles.chip, { borderColor: colors.border, backgroundColor: genId === g.id ? colors.primaryFill : 'transparent' }]}>
              <Text style={[styles.chipText, { color: genId === g.id ? '#FFF' : colors.textSecondary }]}>{g.name}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
      <View style={[styles.monthNav, { borderColor: colors.border }]}>
        <TouchableOpacity onPress={() => setMonth((m) => shiftMonth(m, -1))} style={styles.iconBtn}><ChevronLeft size={18} color={colors.text} /></TouchableOpacity>
        <Text style={[styles.monthText, { color: colors.text }]}>{formatMonthLabel(month)}</Text>
        <TouchableOpacity onPress={() => !isCurrentMonth && setMonth((m) => shiftMonth(m, 1))} disabled={isCurrentMonth} style={[styles.iconBtn, { opacity: isCurrentMonth ? 0.3 : 1 }]}>
          <ChevronRight size={18} color={colors.text} />
        </TouchableOpacity>
        {canManage && (
          <TouchableOpacity onPress={() => { setDeleteMode((d) => !d); setSelected(new Set()); setEditingId(null); }} style={styles.iconBtn}>
            <Trash2 size={17} color={deleteMode ? '#EF4444' : colors.textSecondary} />
          </TouchableOpacity>
        )}
      </View>

      {deleteMode && (
        <View style={[styles.deleteBar, { borderColor: colors.border }]}>
          <TouchableOpacity style={styles.rowCenter} onPress={() => setSelected(selected.size === readings.length ? new Set() : new Set(readings.map((r) => r.id)))}>
            {readings.length > 0 && selected.size === readings.length ? <CheckSquare size={16} color="#EF4444" /> : <Square size={16} color={colors.textSecondary} />}
            <Text style={{ color: colors.text, fontFamily: 'Urbanist-SemiBold', marginLeft: 6 }}>Select all</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleBulkDelete} disabled={selected.size === 0}
            style={[styles.deleteBtn, { opacity: selected.size === 0 ? 0.5 : 1 }]}>
            <Trash2 size={14} color="#FFF" />
            <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold' }}>Delete {selected.size}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Header row */}
      <View style={[styles.headRow, { borderColor: colors.border }]}>
        <Text style={[styles.headCell, styles.dateCell, { color: colors.textTertiary }]}>Date</Text>
        {columns.map((c) => <Text key={c} style={[styles.headCell, { color: colors.textTertiary }]}>{c}</Text>)}
        <View style={{ width: 52 }} />
      </View>

      {isLoading && !refreshing ? (
        <LoadingState variant="list" count={5} />
      ) : error ? (
        <View style={styles.center}><Text style={{ color: isDark ? '#EF4444' : '#DC2626' }}>{error}</Text></View>
      ) : readings.length === 0 ? (
        <View style={styles.center}>
          <Text style={[styles.empty, { color: colors.textSecondary }]}>
            {activeGenerators.length === 0 ? 'No generators configured' : `No entries for ${formatMonthLabel(month)}`}
          </Text>
          <Text style={{ color: colors.textTertiary, fontSize: 12, marginTop: 4 }}>Log readings from the dashboard to see them here.</Text>
        </View>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 60 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={colors.primary} />}
        >
          {readings.map((r) => {
            const editing = editingId === r.id;
            const canEdit = canManage && isEditableDate(r.reading_date) && isCurrentMonth;
            const isSel = selected.has(r.id);
            return (
              <TouchableOpacity key={r.id} activeOpacity={deleteMode ? 0.6 : 1} onPress={() => deleteMode && toggle(r.id)}
                style={[styles.dataRow, { borderColor: colors.border, backgroundColor: isSel ? '#EF444418' : 'transparent' }]}>
                <View style={styles.rowCenter}>
                  {deleteMode && (isSel ? <CheckSquare size={14} color="#EF4444" /> : <Square size={14} color={colors.textSecondary} />)}
                  <View style={styles.dateCell}>
                    <Text style={[styles.dateNum, { color: colors.text }]}>{Number(r.reading_date.slice(8, 10))}</Text>
                    <Text style={[styles.dayName, { color: colors.textTertiary }]}>{dayName(r.reading_date)}</Text>
                  </View>
                  {cells(r).map((c, i) => (
                    <Text key={i} style={[styles.cell, { color: toneColor(c.tone) }]} numberOfLines={1}>{c.text}</Text>
                  ))}
                  <View style={styles.actions}>
                    {!deleteMode && !editing && canEdit && (
                      <TouchableOpacity onPress={() => { setEditingId(r.id); setEditValues(startEditValues(r)); }} style={styles.iconBtnSm}>
                        <Pencil size={14} color={colors.textSecondary} />
                      </TouchableOpacity>
                    )}
                    {!deleteMode && !editing && canManage && (
                      <TouchableOpacity onPress={() => handleDelete(r.id)} style={styles.iconBtnSm}>
                        <Trash2 size={14} color={colors.textTertiary} />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
                {editing && renderEdit(r)}
                {r.notes && !editing ? <Text style={[styles.notes, { color: colors.textTertiary }]} numberOfLines={1}>{r.notes}</Text> : null}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', margin: 16, marginBottom: 4, borderWidth: 1, borderRadius: 12, padding: 3, gap: 3 },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 8, borderRadius: 9 },
  tabText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  chipRow: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1 },
  chipText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  monthNav: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, borderWidth: 1, borderRadius: 12 },
  monthText: { flex: 1, textAlign: 'center', fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  iconBtn: { padding: 8 },
  iconBtnSm: { padding: 4 },
  deleteBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', margin: 16, marginBottom: 0, padding: 8, borderWidth: 1, borderRadius: 10 },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EF4444', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  headRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, marginTop: 10, borderBottomWidth: 1 },
  headCell: { flex: 1, fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', textAlign: 'right' },
  dateCell: { width: 40 },
  dataRow: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dateNum: { fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  dayName: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
  cell: { flex: 1, fontSize: 12, fontFamily: 'Urbanist-Bold', textAlign: 'right' },
  actions: { width: 52, flexDirection: 'row', justifyContent: 'flex-end' },
  notes: { fontSize: 10, fontFamily: 'Urbanist-Medium', marginTop: 4, marginLeft: 44 },
  editRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 8 },
  editLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', marginBottom: 3 },
  editInput: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 40 },
  empty: { fontSize: 14, fontFamily: 'Urbanist-Bold' },
});
