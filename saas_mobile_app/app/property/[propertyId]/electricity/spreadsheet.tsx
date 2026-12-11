import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { Stack, useGlobalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarDays, ChevronLeft, ChevronRight, Save, MoreVertical, Plus, Pencil } from 'lucide-react-native';
import AppSheet from '@/components/ui/AppSheet';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import { electricityService, istToday, addDaysYmd } from '@/services/electricityService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { cleanServerError } from '@/components/water/serverFile';
import { LoadingState, EmptyState, ErrorState } from '@/components/ui/StateViews';
import DieselScreenHeader from '@/components/diesel/DieselScreenHeader';
import {
  applyValue, applyMeterConstant, buildMonthState, clearMeterColumn, savePayload,
  type GridMeter, type GridReading, type MonthState,
} from '@/components/electricity/spreadsheetGrid';

/**
 * Electricity spreadsheet logger — phone version of web ElectricitySpreadsheetLogger
 * (ElectricityStaffDashboard "Spreadsheet" view). Same data and rules:
 *  - sheets → locations → meters from the facility layout; one sheet at a time;
 *  - the month's facility readings with web's carry-forward (last FINAL becomes next INITIAL);
 *  - consumption = (final − initial) × meter constant; a final below the initial is flagged
 *    as a rollover, exactly as web auto-detects it;
 *  - one Save posts every row of the month with both INITIAL and FINAL in one batch
 *    (POST facility-readings, which also dual-writes electricity_readings).
 * A phone shows one day of the grid at a time (all meters of the sheet for that date) instead
 * of the 31-row table; the month state underneath is web's.
 * Layout management is web's too: add / rename / delete sheets, locations and meters, update a
 * meter constant (web prompts and validation), and "Migrate Old Data" on an empty spreadsheet.
 * Excel paste and drag-select copy/cut are desktop-only and not offered on the phone.
 */

interface PromptField { name: string; label: string; numeric?: boolean; defaultValue?: string; placeholder?: string }
interface PromptConfig { title: string; fields: PromptField[]; submitLabel?: string; onSubmit: (v: Record<string, string>) => Promise<void> | void }

const blank = (v: unknown) => v === null || v === undefined || v === '';
const fmtNum = (v: unknown) => (blank(v) ? '' : String(v));

export default function ElectricitySpreadsheetScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);

  const [layout, setLayout] = useState<{ categories: any[]; groups: any[]; meters: any[] } | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [date, setDate] = useState(istToday());
  const month = date.slice(0, 7);
  const [state, setState] = useState<MonthState>({});
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [monthError, setMonthError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [showPicker, setShowPicker] = useState(false);
  const [prompt, setPrompt] = useState<PromptConfig | null>(null);
  const [promptValues, setPromptValues] = useState<Record<string, string>>({});
  const [promptBusy, setPromptBusy] = useState(false);
  const [migrating, setMigrating] = useState(false);
  // Option menus as a sheet: Android's Alert shows at most three buttons.
  const [menu, setMenu] = useState<{ title: string; items: { label: string; destructive?: boolean; onPress: () => void }[] } | null>(null);

  const loadLayout = useCallback(async () => {
    setLayoutError(null);
    const res = await electricityService.fetchFacilityLayout(propertyId as string);
    if (!res.success) { setLayoutError(cleanServerError(res.error?.message) || 'Could not load the spreadsheet'); return; }
    setLayout(res.data);
    const cats = res.data.categories || [];
    setActiveTabId((prev) => (prev && cats.some((c: any) => c.id === prev) ? prev : cats[0]?.id ?? null));
  }, [propertyId]);

  useEffect(() => { void loadLayout(); }, [loadLayout]);

  // Meters of the active sheet in sheet order (web activeMeters).
  const activeMeters: GridMeter[] = useMemo(() => {
    if (!layout || !activeTabId) return [];
    const groups = (layout.groups || []).filter((g: any) => g.category_id === activeTabId);
    const out: GridMeter[] = [];
    groups.forEach((g: any) => {
      (layout.meters || []).filter((m: any) => m.group_id === g.id).forEach((m: any) => {
        out.push({ id: m.id, name: m.name, unit: m.unit, meter_constant: Number(m.meter_constant) || 1, groupName: g.name, groupId: g.id });
      });
    });
    return out;
  }, [layout, activeTabId]);

  const loadMonth = useCallback(async () => {
    if (!activeTabId) return;
    setLoadingMonth(true);
    setMonthError(null);
    const res = await electricityService.fetchFacilityReadings(propertyId as string, month, activeTabId);
    if (!res.success) {
      setMonthError(cleanServerError(res.error?.message) || 'Could not load readings');
    } else {
      setState(buildMonthState(res.data as GridReading[], month, activeMeters));
      setDirty(false);
    }
    setLoadingMonth(false);
  }, [propertyId, month, activeTabId, activeMeters]);

  useEffect(() => { void loadMonth(); }, [loadMonth]);

  /** Switching sheet or month reloads the month; unsaved edits are lost, so ask first. */
  const guard = (go: () => void) => {
    if (!dirty) { go(); return; }
    Alert.alert('Discard unsaved readings?', 'You have readings that are not saved yet.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: go },
    ]);
  };
  const changeDate = (next: string) => {
    if (next.slice(0, 7) === month) { setDate(next); return; }
    guard(() => setDate(next));
  };

  const onChange = (meter: GridMeter, field: 'initial_reading' | 'final_reading', text: string) => {
    const clean = text.replace(/,/g, '');
    if (clean !== '' && !/^\d*\.?\d*$/.test(clean)) return;
    setState((prev) => applyValue(prev, date, meter.id, field, clean, meter.meter_constant));
    setDirty(true);
  };

  const onClearColumn = (meter: GridMeter) => {
    Alert.alert(`Clear all readings for ${meter.name} in ${month}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear', style: 'destructive', onPress: () => {
          setState((prev) => clearMeterColumn(prev, meter.id));
          setDirty(true);
          toast.success(`Cleared readings for ${meter.name}`);
        },
      },
    ]);
  };

  const payload = useMemo(() => savePayload(state), [state]);

  const onSave = async () => {
    if (savingRef.current) return;
    if (payload.length === 0) { toast.info('No data to save.'); return; }
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await electricityService.saveFacilityReadings(propertyId as string, payload);
      if (!res.success) throw new Error(cleanServerError(res.error?.message) || 'Error saving data');
      setDirty(false);
      toast.success('Saved successfully!', `${res.data?.count ?? payload.length} readings`);
    } catch (e: any) {
      toast.error(e?.message || 'Error saving data');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const dayRows = state[date] || {};
  const dayTotal = activeMeters.reduce((sum, m) => sum + (Number(dayRows[m.id]?.consumption) || 0), 0);
  const categories = layout?.categories || [];

  // Rows grouped by location, in sheet order.
  const grouped = useMemo(() => {
    if (!layout || !activeTabId) return [] as { id: string; name: string; meters: GridMeter[] }[];
    return (layout.groups || [])
      .filter((g: any) => g.category_id === activeTabId)
      .map((g: any) => ({ id: g.id as string, name: g.name as string, meters: activeMeters.filter((m) => m.groupId === g.id) }));
  }, [layout, activeTabId, activeMeters]);

  // ── Layout management (web facility-meters POST / PUT / DELETE) ──────────────
  const openPrompt = (cfg: PromptConfig) => {
    const init: Record<string, string> = {};
    cfg.fields.forEach((f) => { init[f.name] = f.defaultValue ?? ''; });
    setPromptValues(init);
    setPrompt(cfg);
  };

  const submitPrompt = async () => {
    if (!prompt || promptBusy) return;
    setPromptBusy(true);
    try {
      await prompt.onSubmit(promptValues);
    } finally {
      setPromptBusy(false);
    }
  };

  const fail = (res: { error?: { message?: string } | null }, fallback: string) => {
    throw new Error(cleanServerError(res.error?.message) || fallback);
  };

  const run = async (fn: () => Promise<void>, fallback: string) => {
    try {
      await fn();
      setPrompt(null);
      await loadLayout();
    } catch (e: any) {
      toast.error(e?.message || fallback);
    }
  };

  const addSheet = () => openPrompt({
    title: 'Create New Sheet',
    fields: [{ name: 'sheetName', label: 'Sheet Name', placeholder: 'e.g., Gas Meters' }],
    onSubmit: (v) => {
      if (!v.sheetName?.trim()) return;
      return run(async () => {
        const res = await electricityService.addFacilityEntity(propertyId as string, { action: 'add_sheet', sheetName: v.sheetName.trim() });
        if (!res.success) fail(res, 'Error adding sheet.');
      }, 'Error adding sheet.');
    },
  });

  const addLocation = () => {
    const cat = (layout?.categories || []).find((c: any) => c.id === activeTabId);
    if (!cat) return;
    openPrompt({
      title: `Add Location to '${cat.name}'`,
      fields: [{ name: 'locationName', label: 'Location Name', placeholder: 'e.g., North Wing' }],
      onSubmit: (v) => {
        if (!v.locationName?.trim()) return;
        return run(async () => {
          const res = await electricityService.addFacilityEntity(propertyId as string, { action: 'add_location', categoryId: cat.id, locationName: v.locationName.trim() });
          if (!res.success) fail(res, 'Error adding location.');
        }, 'Error adding location.');
      },
    });
  };

  const addMeter = (groupId: string, groupName: string) => openPrompt({
    title: `Add Meter to '${groupName}'`,
    fields: [
      { name: 'meterName', label: 'Meter Name', placeholder: 'e.g., HVAC Chiller' },
      { name: 'meterConstant', label: 'Meter Constant (MF)', numeric: true, defaultValue: '1' },
    ],
    onSubmit: (v) => {
      if (!v.meterName?.trim()) return;
      const meterConstant = parseFloat(v.meterConstant || '1');
      if (isNaN(meterConstant) || meterConstant <= 0) { toast.error('Invalid meter constant.'); return; }
      return run(async () => {
        const res = await electricityService.addFacilityEntity(propertyId as string, { action: 'add_meter', groupId, meterName: v.meterName.trim(), meterConstant });
        if (!res.success) fail(res, 'Error adding meter.');
      }, 'Error adding meter.');
    },
  });

  const rename = (type: 'sheet' | 'group' | 'meter', id: string, currentName: string) => openPrompt({
    title: `Rename ${type === 'group' ? 'location' : type}`,
    fields: [{ name: 'newName', label: 'Name', defaultValue: currentName }],
    onSubmit: (v) => {
      const newName = (v.newName || '').trim();
      if (!newName || newName === currentName) { setPrompt(null); return; }
      const action = type === 'sheet' ? 'rename_sheet' : type === 'group' ? 'rename_group' : 'rename_meter';
      return run(async () => {
        const res = await electricityService.updateFacilityEntity(propertyId as string, { action, targetId: id, newName });
        if (!res.success) fail(res, 'Error renaming.');
      }, 'Error renaming.');
    },
  });

  const updateConstant = (meter: GridMeter) => openPrompt({
    title: `Update Constant for ${meter.name}`,
    fields: [{ name: 'meterConstant', label: 'New Meter Constant', numeric: true, defaultValue: String(meter.meter_constant) }],
    onSubmit: (v) => {
      const parsed = parseFloat(v.meterConstant);
      if (isNaN(parsed) || parsed <= 0) { toast.error('Invalid meter constant.'); return; }
      return run(async () => {
        const res = await electricityService.updateFacilityEntity(propertyId as string, { meterId: meter.id, meterConstant: parsed });
        if (!res.success) fail(res, 'Error updating meter constant.');
        setState((prev) => applyMeterConstant(prev, meter.id, parsed));
      }, 'Error updating meter constant.');
    },
  });

  const remove = (action: 'delete_sheet' | 'delete_location' | 'delete_meter', id: string, name: string) => {
    Alert.alert('Delete permanently?', `Are you sure you want to permanently delete '${name}'? This will also remove any underlying data.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          const res = await electricityService.deleteFacilityEntity(propertyId as string, action, id);
          if (!res.success) { toast.error(cleanServerError(res.error?.message) || `Failed to delete ${name}`); return; }
          await loadLayout();
        },
      },
    ]);
  };

  const sheetMenu = (c: any) => setMenu({
    title: c.name,
    items: [
      { label: 'Rename sheet', onPress: () => rename('sheet', c.id, c.name) },
      { label: 'Delete sheet', destructive: true, onPress: () => remove('delete_sheet', c.id, c.name) },
    ],
  });

  const groupMenu = (g: { id: string; name: string }) => setMenu({
    title: g.name,
    items: [
      { label: 'Add meter', onPress: () => addMeter(g.id, g.name) },
      { label: 'Rename location', onPress: () => rename('group', g.id, g.name) },
      { label: 'Delete location', destructive: true, onPress: () => remove('delete_location', g.id, g.name) },
    ],
  });

  const meterMenu = (m: GridMeter) => setMenu({
    title: m.name,
    items: [
      { label: 'Update meter constant', onPress: () => updateConstant(m) },
      { label: 'Rename meter', onPress: () => rename('meter', m.id, m.name) },
      { label: `Clear ${month} readings`, onPress: () => onClearColumn(m) },
      { label: 'Delete meter', destructive: true, onPress: () => remove('delete_meter', m.id, m.name) },
    ],
  });

  const migrateLegacy = () => {
    Alert.alert('Migrate old data?', 'This will automatically copy all your existing electricity meters and historical readings into the new spreadsheet. Continue?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Migrate', onPress: async () => {
          setMigrating(true);
          try {
            const res = await electricityService.migrateLegacyMeters(propertyId as string);
            if (!res.success) throw new Error(cleanServerError(res.error?.message) || 'Migration failed');
            toast.success(res.data?.message || `Migrated ${res.data?.count ?? 0} meters and ${res.data?.readingCount ?? 0} readings`);
            await loadLayout();
          } catch (e: any) {
            toast.error(e?.message || 'Migration failed');
          } finally {
            setMigrating(false);
          }
        },
      },
    ]);
  };

  const dateLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

  let body: React.ReactNode;
  if (layoutError) body = <ErrorState message={layoutError} onRetry={loadLayout} />;
  else if (!layout) body = <LoadingState />;
  else if (categories.length === 0) {
    body = (
      <View style={{ padding: 16 }}>
        <EmptyState title="No spreadsheet set up" message="Import a configuration CSV (electricity screen → Import) to set up the facility meters, or automatically migrate your existing loggers." />
        <TouchableOpacity style={[s.saveBtn, migrating && { opacity: 0.6 }]} disabled={migrating} onPress={migrateLegacy}>
          {migrating ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>Migrate Old Data</Text>}
        </TouchableOpacity>
        <TouchableOpacity style={[s.outlineBtn, { marginTop: 10, alignSelf: 'center' }]} onPress={addSheet}>
          <Plus size={14} color={colors.text} /><Text style={s.chipText}>Create a sheet</Text>
        </TouchableOpacity>
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
          {categories.map((c: any) => {
            const active = c.id === activeTabId;
            return (
              <TouchableOpacity
                key={c.id}
                onPress={() => { if (!active) guard(() => { haptics.select(); setActiveTabId(c.id); }); else sheetMenu(c); }}
                onLongPress={() => sheetMenu(c)}
                style={[s.chip, active && { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]}
              >
                <Text style={[s.chipText, active && { color: '#FFFFFF' }]}>{c.name}</Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity accessibilityLabel="Add sheet" onPress={addSheet} style={[s.chip, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
            <Plus size={13} color={colors.text} /><Text style={s.chipText}>Sheet</Text>
          </TouchableOpacity>
        </ScrollView>

        <View style={s.dateRow}>
          <TouchableOpacity accessibilityLabel="Previous day" style={s.dayBtn} onPress={() => changeDate(addDaysYmd(date, -1))}>
            <ChevronLeft size={18} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity style={s.dateCenter} onPress={() => setShowPicker(true)}>
            <CalendarDays size={16} color={colors.primary} />
            <Text style={s.dateValue}>{dateLabel}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityLabel="Next day" style={s.dayBtn} onPress={() => changeDate(addDaysYmd(date, 1))}>
            <ChevronRight size={18} color={colors.text} />
          </TouchableOpacity>
        </View>
        <Text style={s.meta}>
          Day total {dayTotal ? Number(dayTotal.toFixed(2)) : '—'} · {payload.length} complete reading{payload.length === 1 ? '' : 's'} this month{dirty ? ' · unsaved changes' : ''}
        </Text>

        {monthError ? (
          <ErrorState message={monthError} onRetry={loadMonth} />
        ) : loadingMonth ? (
          <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
        ) : (
          grouped.map((g) => (
            <View key={g.id} style={{ marginTop: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                <Text style={[s.groupTitle, { flex: 1, marginBottom: 0 }]}>{g.name}</Text>
                <TouchableOpacity accessibilityLabel={`Add meter to ${g.name}`} onPress={() => addMeter(g.id, g.name)} style={s.clearBtn}>
                  <Plus size={15} color={colors.textTertiary} />
                </TouchableOpacity>
                <TouchableOpacity accessibilityLabel={`${g.name} options`} onPress={() => groupMenu(g)} style={s.clearBtn}>
                  <Pencil size={14} color={colors.textTertiary} />
                </TouchableOpacity>
              </View>
              {g.meters.length === 0 ? <Text style={s.metaSmall}>No meters yet — tap + to add one.</Text> : null}
              {g.meters.map((m) => {
                const r = dayRows[m.id];
                return (
                  <View key={m.id} style={[s.card, r?.is_rollover && { borderColor: '#F97316' }]}>
                    <View style={s.cardHead}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.meterName} numberOfLines={1}>{m.name}</Text>
                        <Text style={s.metaSmall}>×{m.meter_constant}{m.unit ? ` · ${m.unit}` : ''}</Text>
                      </View>
                      <TouchableOpacity accessibilityLabel={`${m.name} options`} onPress={() => meterMenu(m)} style={s.clearBtn}>
                        <MoreVertical size={16} color={colors.textTertiary} />
                      </TouchableOpacity>
                    </View>
                    <View style={s.inputs}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.inputLabel}>Initial</Text>
                        <TextInput
                          style={s.input}
                          keyboardType="decimal-pad"
                          placeholder="—"
                          placeholderTextColor={colors.textTertiary}
                          value={fmtNum(r?.initial_reading)}
                          onChangeText={(t) => onChange(m, 'initial_reading', t)}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.inputLabel}>Final</Text>
                        <TextInput
                          style={[s.input, { borderColor: colors.primary }]}
                          keyboardType="decimal-pad"
                          placeholder="Final"
                          placeholderTextColor={colors.textTertiary}
                          value={fmtNum(r?.final_reading)}
                          onChangeText={(t) => onChange(m, 'final_reading', t)}
                        />
                      </View>
                      <View style={s.consBox}>
                        <Text style={s.inputLabel}>Cons.</Text>
                        <Text style={s.consValue}>
                          {r?.consumption !== undefined && r?.consumption !== null ? Number(Number(r.consumption).toFixed(2)) : '-'}
                        </Text>
                        {r?.is_rollover ? <Text style={s.roll}>Roll</Text> : null}
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          ))
        )}
        {!loadingMonth && !monthError ? (
          <TouchableOpacity style={[s.outlineBtn, { marginTop: 14, alignSelf: 'flex-start' }]} onPress={addLocation}>
            <Plus size={14} color={colors.text} /><Text style={s.chipText}>Add location</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView style={[s.container]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Stack.Screen options={{ headerShown: false }} />
      <DieselScreenHeader title="Spreadsheet Logger" subtitle="Electricity · all meters for one date" colors={colors} />
      {body}
      {layout && categories.length > 0 && activeMeters.length > 0 ? (
        <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <TouchableOpacity style={[s.saveBtn, (saving || payload.length === 0) && { opacity: 0.5 }]} onPress={onSave} disabled={saving || payload.length === 0}>
            {saving ? <ActivityIndicator color="#fff" /> : (
              <>
                <Save size={16} color="#fff" />
                <Text style={s.saveText}>Save {payload.length} reading{payload.length === 1 ? '' : 's'}</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : null}
      <AppSheet visible={!!menu} onClose={() => setMenu(null)} title={menu?.title} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
        {(menu?.items || []).map((it) => (
          <TouchableOpacity
            key={it.label}
            style={s.menuRow}
            onPress={() => { setMenu(null); setTimeout(it.onPress, 250); }}
          >
            <Text style={[s.menuText, it.destructive && { color: colors.error }]}>{it.label}</Text>
          </TouchableOpacity>
        ))}
      </AppSheet>
      <AppSheet
        visible={!!prompt}
        onClose={() => setPrompt(null)}
        title={prompt?.title}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
        footer={
          <TouchableOpacity style={[s.saveBtn, promptBusy && { opacity: 0.6 }]} disabled={promptBusy} onPress={submitPrompt}>
            {promptBusy ? <ActivityIndicator color="#fff" /> : <Text style={s.saveText}>{prompt?.submitLabel || 'Save'}</Text>}
          </TouchableOpacity>
        }
      >
        {(prompt?.fields || []).map((f) => (
          <View key={f.name} style={{ marginBottom: 12 }}>
            <Text style={s.inputLabel}>{f.label}</Text>
            <TextInput
              style={[s.input, { textAlign: 'left' }]}
              keyboardType={f.numeric ? 'decimal-pad' : 'default'}
              placeholder={f.placeholder}
              placeholderTextColor={colors.textTertiary}
              value={promptValues[f.name] ?? ''}
              onChangeText={(t) => setPromptValues((p) => ({ ...p, [f.name]: t }))}
            />
          </View>
        ))}
      </AppSheet>
      <CustomDatePicker
        visible={showPicker}
        selectedDate={date}
        onSelect={(d) => { setShowPicker(false); changeDate(d); }}
        onClose={() => setShowPicker(false)}
        colors={colors}
      />
    </KeyboardAvoidingView>
  );
}

function makeStyles(colors: typeof Colors.light, isDark: boolean) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    chipText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text },
    dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    dayBtn: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    dateCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    dateValue: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    meta: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary, marginTop: 8 },
    metaSmall: { fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary, marginTop: 2 },
    groupTitle: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 6 },
    card: { padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginBottom: 8 },
    cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
    meterName: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    menuRow: { paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border },
    menuText: { fontSize: 15, fontFamily: 'Urbanist-Bold', color: colors.text },
    outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    clearBtn: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    inputs: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
    inputLabel: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, marginBottom: 4 },
    input: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, color: colors.text, fontFamily: 'Poppins-SemiBold', textAlign: 'right' },
    consBox: { width: 72, alignItems: 'flex-end', paddingBottom: 8 },
    consValue: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.primary },
    roll: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: isDark ? '#FB923C' : '#C2410C' },
    footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10, backgroundColor: colors.background, borderTopWidth: 1, borderTopColor: colors.border },
    saveBtn: { flexDirection: 'row', gap: 8, backgroundColor: colors.primaryFill, borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    saveText: { color: '#fff', fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  });
}
