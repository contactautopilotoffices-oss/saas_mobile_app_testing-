import React, { useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView, TextInput, ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import IconButton from '@/components/ui/IconButton';
import { toast } from '@/lib/toast';
import { AppToast } from '@/components/ui/AppToast';
import { X, Download, Upload, FileText, CheckCircle, AlertTriangle, Layers, Zap } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme } from '@/context';
import {
  electricityService, ElectricityMeter, ParsedImportRow, FacilityHierarchySheet,
} from '@/services/electricityService';
import {
  pickSpreadsheet, uploadServerFile, shareTextFile, downloadServerFile, cleanServerError, XLSX_MIME,
  PickedSpreadsheet,
} from '@/components/water/serverFile';

/**
 * Electricity import — port of web ElectricityImportModal (readings: Date, Opening,
 * Closing, Notes for ONE picked meter with a meter constant, submitted as a batch)
 * and FacilityConfigImportModal (spreadsheet layout: Sheet Name, Location Group,
 * Meter Name, Unit -> bulk-config). The phone cannot parse files itself, so the
 * server parses (.csv or .xlsx for both) and returns the preview; the write is the
 * same call web makes.
 */

type Tab = 'readings' | 'facility';

interface Props {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  meters: ElectricityMeter[];
  /** meter id -> { sheetName, locationName } for the picker label, like web meterLayoutMap */
  meterLayoutMap?: Record<string, { sheetName?: string; locationName?: string }>;
  /** Facility config creates meters: managers only (server enforces canManageProperty). */
  canConfigure?: boolean;
  colors: typeof Colors.light;
  onSuccess: (message: string) => void;
}

const READINGS_TEMPLATE = [
  'Date,Opening Reading (kWh),Closing Reading (kWh),Notes',
  '01/01/2025,1000.0,1050.5,',
  '02/01/2025,1050.5,1102.3,Normal reading',
  '03/01/2025,1102.3,1155.0,',
].join('\n');

export default function ElectricityImportModal({
  visible, onClose, propertyId, meters, meterLayoutMap = {}, canConfigure = false, colors, onSuccess,
}: Props) {
  const [tab, setTab] = useState<Tab>('readings');

  // Readings
  const [meterId, setMeterId] = useState('');
  const [meterConstant, setMeterConstant] = useState('1');
  const [rows, setRows] = useState<ParsedImportRow[]>([]);
  const [fileName, setFileName] = useState('');

  // Facility
  const [hierarchy, setHierarchy] = useState<FacilityHierarchySheet[]>([]);
  const [facilityFileName, setFacilityFileName] = useState('');

  const [busy, setBusy] = useState<null | 'template' | 'parse' | 'submit'>(null);
  const insets = useSafeAreaInsets();
  const [error, setError] = useState('');

  const validRows = useMemo(() => rows.filter((r) => !r.error), [rows]);
  const errorRows = rows.length - validRows.length;
  const facilityMeterCount = useMemo(
    () => hierarchy.reduce((n, s) => n + s.groups.reduce((m, g) => m + g.meters.length, 0), 0),
    [hierarchy],
  );

  const reset = () => {
    setMeterId(''); setMeterConstant('1'); setRows([]); setFileName('');
    setHierarchy([]); setFacilityFileName(''); setError(''); setBusy(null); setTab('readings');
  };
  const handleClose = () => { reset(); onClose(); };

  const parseFile = async (kind: Tab, file: PickedSpreadsheet) => {
    setBusy('parse');
    setError('');
    try {
      const res = await uploadServerFile('/api/electricity/import/parse', file, { propertyId, kind });
      if (kind === 'readings') {
        setRows(Array.isArray(res?.rows) ? res.rows : []);
        setFileName(file.name);
        if (!res?.rows?.length) setError('No rows found in the file.');
      } else {
        setHierarchy(Array.isArray(res?.hierarchy) ? res.hierarchy : []);
        setFacilityFileName(file.name);
        if (!res?.hierarchy?.length) setError('No meters found in the file.');
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to parse file.');
    } finally {
      setBusy(null);
    }
  };

  const pick = async (kind: Tab) => {
    try {
      const file = await pickSpreadsheet({ extensions: ['csv', 'xlsx'], maxBytes: 5 * 1024 * 1024 });
      if (file) await parseFile(kind, file);
    } catch (e: any) {
      setError(e?.message || 'Could not open the file');
    }
  };

  const downloadTemplate = async (kind: Tab) => {
    setBusy('template');
    try {
      if (kind === 'readings') {
        await shareTextFile(READINGS_TEMPLATE, 'electricity_readings_template.csv');
      } else {
        await downloadServerFile('/api/electricity/facility-config/template', 'Facility_Meters_Template.xlsx', XLSX_MIME);
      }
    } catch (e: any) {
      toast.fromError(e, "Couldn't create the template.");
    } finally {
      setBusy(null);
    }
  };

  const submitReadings = async () => {
    if (!meterId || validRows.length === 0) return;
    const constant = parseFloat(meterConstant) || 0;
    setBusy('submit');
    setError('');
    try {
      const res = await electricityService.submitReadingsBatch(
        propertyId,
        validRows.map((r) => ({
          meter_id: meterId,
          reading_date: r.date,
          opening_reading: r.openingReading,
          closing_reading: r.closingReading,
          multiplier_value_used: constant,
          notes: r.notes || undefined,
        })),
      );
      if (!res.success) throw new Error(cleanServerError(res.error?.message) || 'Import failed');
      onSuccess(`Imported ${validRows.length} reading${validRows.length === 1 ? '' : 's'}`);
      handleClose();
    } catch (e: any) {
      setError(e?.message || 'Import failed');
    } finally {
      setBusy(null);
    }
  };

  const submitFacility = async () => {
    if (hierarchy.length === 0) return;
    setBusy('submit');
    setError('');
    try {
      const res = await electricityService.saveFacilityConfig(propertyId, hierarchy);
      if (!res.success) throw new Error(cleanServerError(res.error?.message) || 'Failed to save configuration');
      onSuccess(res.data?.message || 'Facility configuration imported');
      handleClose();
    } catch (e: any) {
      setError(e?.message || 'Failed to save configuration');
    } finally {
      setBusy(null);
    }
  };

  const { isDark } = useTheme();
  const s = makeStyles(colors, isDark);
  const meterLabel = (m: ElectricityMeter) => {
    const layout = meterLayoutMap[m.id];
    const prefix = layout?.sheetName && layout?.locationName ? `${layout.sheetName} > ${layout.locationName} > ` : '';
    return `${prefix}${m.name}${m.meter_number ? ` (${m.meter_number})` : ''}`;
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
      <View style={s.overlay}>
        <View style={s.sheet}>
          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>Import Electricity Data</Text>
              <Text style={s.subtitle}>CSV or Excel (.xlsx)</Text>
            </View>
            <IconButton accessibilityLabel="Close" variant="tinted" size={20} color={colors.textSecondary} onPress={handleClose} />
          </View>

          {canConfigure && (
            <View style={s.tabs}>
              {([['readings', 'Readings', Zap], ['facility', 'Facility Config', Layers]] as const).map(([key, label, Icon]) => (
                <TouchableOpacity key={key} style={[s.tab, tab === key && s.tabActive]} onPress={() => { setTab(key); setError(''); }}>
                  <Icon size={14} color={tab === key ? '#fff' : colors.textSecondary} />
                  <Text style={[s.tabText, tab === key && { color: '#fff' }]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }} keyboardShouldPersistTaps="handled">
            {tab === 'readings' ? (
              <>
                <View style={s.stepBox}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.stepTitle}>Step 1: Download Template</Text>
                    <Text style={s.stepText}>Columns: Date, Opening (kWh), Closing (kWh), Notes (optional)</Text>
                    <Text style={s.stepText}>Date format: DD/MM/YYYY or YYYY-MM-DD</Text>
                  </View>
                  <TouchableOpacity style={s.smallBtn} onPress={() => downloadTemplate('readings')} disabled={busy !== null}>
                    <Download size={14} color="#fff" /><Text style={s.smallBtnText}>Template</Text>
                  </TouchableOpacity>
                </View>

                <Text style={s.label}>Step 2: Select Meter</Text>
                {meters.length === 0 ? (
                  <Text style={s.stepText}>No meters configured.</Text>
                ) : (
                  <View style={{ gap: 6 }}>
                    {meters.map((m) => (
                      <TouchableOpacity key={m.id} style={[s.option, meterId === m.id && s.optionActive]} onPress={() => setMeterId(m.id)}>
                        <Text style={[s.optionText, meterId === m.id && { color: colors.primary }]} numberOfLines={1}>{meterLabel(m)}</Text>
                        {m.meter_type ? <Text style={s.optionMeta}>{m.meter_type}</Text> : null}
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                <Text style={s.label}>Step 2.1: Meter Constant <Text style={s.hint}>(usually 1, 10, or 40)</Text></Text>
                <TextInput
                  style={s.input}
                  keyboardType="decimal-pad"
                  value={meterConstant}
                  onChangeText={setMeterConstant}
                  placeholder="e.g. 1.0"
                  placeholderTextColor={colors.textTertiary}
                />

                <Text style={s.label}>Step 3: Upload File</Text>
                <TouchableOpacity style={s.dropZone} onPress={() => pick('readings')} disabled={busy !== null}>
                  {busy === 'parse' ? <ActivityIndicator color={colors.primary} /> : fileName ? (
                    <View style={s.row}><FileText size={18} color={colors.primary} /><Text style={[s.optionText, { color: colors.primary }]}>{fileName}</Text></View>
                  ) : (
                    <>
                      <Upload size={26} color={colors.textTertiary} />
                      <Text style={s.dropText}>Tap to choose a .csv or .xlsx file</Text>
                    </>
                  )}
                </TouchableOpacity>

                {rows.length > 0 && (
                  <View style={{ marginTop: 14 }}>
                    <Text style={s.label}>
                      Preview — {rows.length} rows ({validRows.length} valid{errorRows > 0 ? `, ${errorRows} errors` : ''})
                    </Text>
                    {rows.slice(0, 100).map((r) => (
                      <View key={r.rowNum} style={[s.previewRow, r.error && s.previewRowError]}>
                        <Text style={s.previewCell}>#{r.rowNum}</Text>
                        <Text style={[s.previewCell, { flex: 1.4 }]}>{r.date}</Text>
                        <Text style={s.previewCell}>{r.openingReading}</Text>
                        <Text style={s.previewCell}>{r.closingReading}</Text>
                        {r.error ? (
                          <View style={[s.row, { flex: 2 }]}><AlertTriangle size={12} color={isDark ? '#ef4444' : '#DC2626'} /><Text style={s.errorText} numberOfLines={2}>{r.error}</Text></View>
                        ) : (
                          <View style={[s.row, { flex: 2 }]}><CheckCircle size={12} color={isDark ? '#10b981' : '#047857'} /><Text style={s.okText}>{(r.closingReading - r.openingReading).toFixed(2)} kWh</Text></View>
                        )}
                      </View>
                    ))}
                    {rows.length > 100 && <Text style={s.hint}>+{rows.length - 100} more rows</Text>}
                  </View>
                )}

                {error ? <Text style={[s.errorText, { marginTop: 12 }]}>{error}</Text> : null}

                <TouchableOpacity
                  style={[s.submitBtn, (!meterId || validRows.length === 0 || busy !== null) && { opacity: 0.5 }]}
                  disabled={!meterId || validRows.length === 0 || busy !== null}
                  onPress={submitReadings}
                >
                  {busy === 'submit' ? <ActivityIndicator color="#fff" /> : (
                    <Text style={s.submitText}>Import {validRows.length} Reading{validRows.length === 1 ? '' : 's'}</Text>
                  )}
                </TouchableOpacity>
              </>
            ) : (
              <>
                <View style={s.stepBox}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.stepTitle}>Facility Meter Configuration</Text>
                    <Text style={s.stepText}>Columns: Sheet Name, Location Group, Meter Name, Unit</Text>
                    <Text style={s.stepText}>Creates the spreadsheet sheets, location groups and meters.</Text>
                  </View>
                  <TouchableOpacity style={s.smallBtn} onPress={() => downloadTemplate('facility')} disabled={busy !== null}>
                    {busy === 'template' ? <ActivityIndicator color="#fff" size="small" /> : <Download size={14} color="#fff" />}
                    <Text style={s.smallBtnText}>Template</Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity style={s.dropZone} onPress={() => pick('facility')} disabled={busy !== null}>
                  {busy === 'parse' ? <ActivityIndicator color={colors.primary} /> : facilityFileName ? (
                    <View style={s.row}><FileText size={18} color={colors.primary} /><Text style={[s.optionText, { color: colors.primary }]}>{facilityFileName}</Text></View>
                  ) : (
                    <>
                      <Upload size={26} color={colors.textTertiary} />
                      <Text style={s.dropText}>Tap to choose a .xlsx or .csv file</Text>
                    </>
                  )}
                </TouchableOpacity>

                {hierarchy.length > 0 && (
                  <View style={{ marginTop: 14, gap: 10 }}>
                    <Text style={s.label}>Preview — {hierarchy.length} sheet{hierarchy.length === 1 ? '' : 's'}, {facilityMeterCount} meter{facilityMeterCount === 1 ? '' : 's'}</Text>
                    {hierarchy.map((sheet, i) => (
                      <View key={`${sheet.sheetName}-${i}`} style={s.sheetCard}>
                        <Text style={s.stepTitle}>{sheet.sheetName}</Text>
                        {sheet.groups.map((g, j) => (
                          <View key={`${g.locationName}-${j}`} style={{ marginTop: 6 }}>
                            <Text style={s.optionMeta}>{g.locationName}</Text>
                            <Text style={s.stepText}>{g.meters.map((m) => `${m.name} (${m.unit})`).join(', ')}</Text>
                          </View>
                        ))}
                      </View>
                    ))}
                  </View>
                )}

                {error ? <Text style={[s.errorText, { marginTop: 12 }]}>{error}</Text> : null}

                <TouchableOpacity
                  style={[s.submitBtn, (hierarchy.length === 0 || busy !== null) && { opacity: 0.5 }]}
                  disabled={hierarchy.length === 0 || busy !== null}
                  onPress={submitFacility}
                >
                  {busy === 'submit' ? <ActivityIndicator color="#fff" /> : <Text style={s.submitText}>Save Configuration</Text>}
                </TouchableOpacity>
              </>
            )}
          </ScrollView>
        </View>
      </View>
      <AppToast />
    </Modal>
  );
}

function makeStyles(colors: typeof Colors.light, isDark: boolean) {
  return StyleSheet.create({
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%' },
    header: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
    title: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: colors.text },
    subtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 2 },
    closeBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
    tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
    tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    tabActive: { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill },
    tabText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.textSecondary },
    stepBox: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginBottom: 6 },
    stepTitle: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: colors.text },
    stepText: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 2 },
    smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.primaryFill, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
    smallBtnText: { color: '#fff', fontSize: 12, fontFamily: 'Urbanist-Bold' },
    label: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text, marginTop: 16, marginBottom: 8 },
    hint: { fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textTertiary },
    option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    optionActive: { borderColor: colors.primary },
    optionText: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: colors.text },
    optionMeta: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase' },
    input: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: colors.text, fontFamily: 'Urbanist-SemiBold' },
    dropZone: { alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24, borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.border, marginTop: 12 },
    dropText: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary },
    row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    previewRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
    previewRowError: { backgroundColor: 'rgba(239,68,68,0.08)' },
    previewCell: { flex: 1, fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: colors.text },
    errorText: { flex: 1, fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#ef4444' : '#DC2626' },
    okText: { fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#10b981' : '#047857' },
    sheetCard: { padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
    submitBtn: { marginTop: 18, backgroundColor: colors.primaryFill, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
    submitText: { color: '#fff', fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  });
}
