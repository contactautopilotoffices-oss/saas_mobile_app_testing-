import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { X, Upload, Download, AlertTriangle, CheckCircle, FileText } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { useTheme } from '@/context';
import { dieselService, type Generator } from '@/services/dieselService';
import { pickSpreadsheet, uploadServerFile, shareTextFile, type PickedSpreadsheet } from '@/components/water/serverFile';

interface ParsedRow {
  rowNum: number;
  date: string;
  openingHours: number;
  closingHours: number;
  openingKwh: number;
  closingKwh: number;
  openingLevel: number;
  closingLevel: number;
  addedLitres: number;
  notes: string;
  error?: string;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  generators: Generator[];
  colors: typeof Colors.light;
  onSuccess: (count: number) => void;
}

// Same template as web DieselImportModal.downloadTemplate
const TEMPLATE = [
  'Date,Opening Hours,Closing Hours,Opening kWh,Closing kWh,Opening Level (L),Closing Level (L),Added Litres,Notes',
  '01/01/2025,1200.5,1205.2,15000,15050,400,380,0,Normal run',
  '02/01/2025,1205.2,1210.0,15050,15110,380,550,200,Refuelled',
].join('\n');

/**
 * Port of web DieselImportModal: pick the DG, download the template, choose a file, review
 * valid / error rows, import the valid ones as one batch POST { readings } (upsert on
 * generator + date). Web parses CSV in the browser; here the server parses CSV or .xlsx
 * (POST /api/diesel/import/preview, no writes) with the same columns and checks.
 */
export default function DieselImportModal({ visible, onClose, propertyId, generators, colors, onSuccess }: Props) {
  const { isDark } = useTheme();
  // Status text: darker shades in light mode for contrast on white.
  const okText = isDark ? '#10B981' : '#047857';
  const errText = isDark ? '#EF4444' : '#DC2626';
  const [genId, setGenId] = useState('');
  const [file, setFile] = useState<PickedSpreadsheet | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [done, setDone] = useState<{ saved: number; skipped: number } | null>(null);

  useEffect(() => {
    if (!visible) {
      setGenId(''); setFile(null); setRows([]); setSubmitError(''); setDone(null);
    }
  }, [visible]);

  const validRows = rows.filter((r) => !r.error);
  const errorRows = rows.filter((r) => r.error);

  const handleTemplate = async () => {
    try {
      await shareTextFile(TEMPLATE, 'diesel_readings_template.csv');
    } catch (e: any) {
      toast.fromError(e, "Couldn't share the template.");
    }
  };

  const handlePick = async () => {
    setSubmitError('');
    setDone(null);
    try {
      const picked = await pickSpreadsheet({ extensions: ['csv', 'xlsx'], maxBytes: 5 * 1024 * 1024 });
      if (!picked) return;
      setFile(picked);
      setIsParsing(true);
      const res = await uploadServerFile('/api/diesel/import/preview', picked, { propertyId });
      setRows(Array.isArray(res?.rows) ? res.rows : []);
    } catch (e: any) {
      setRows([]);
      setSubmitError(e?.message || 'Could not read the file');
    } finally {
      setIsParsing(false);
    }
  };

  const handleSubmit = async () => {
    if (!genId || validRows.length === 0) return;
    setIsSubmitting(true);
    setSubmitError('');
    const readings = validRows.map((r) => ({
      generator_id: genId,
      reading_date: r.date,
      opening_hours: r.openingHours,
      closing_hours: r.closingHours,
      opening_kwh: r.openingKwh,
      closing_kwh: r.closingKwh,
      opening_diesel_level: r.openingLevel,
      closing_diesel_level: r.closingLevel,
      diesel_added_litres: r.addedLitres,
      computed_consumed_litres: Math.max(0, r.openingLevel + r.addedLitres - r.closingLevel),
      notes: r.notes || undefined,
    }));
    const res = await dieselService.submitBatch(propertyId, readings);
    setIsSubmitting(false);
    if (!res.success) {
      setSubmitError(String(res.error || 'Import failed'));
      return;
    }
    setDone({ saved: res.data.saved, skipped: res.data.errors.length });
    onSuccess(res.data.saved);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.text }]}>Import Diesel Readings</Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>CSV or Excel (.xlsx), one row per day</Text>
          </View>
          <IconButton accessibilityLabel="Close" size={20} color={colors.text} onPress={onClose} />
        </View>

        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>1. SELECT GENERATOR</Text>
          <View style={styles.chipWrap}>
            {generators.map((g) => (
              <TouchableOpacity
                key={g.id}
                onPress={() => setGenId(g.id)}
                style={[styles.chip, { borderColor: colors.border, backgroundColor: genId === g.id ? colors.primaryFill : 'transparent' }]}
              >
                <Text style={[styles.chipText, { color: genId === g.id ? '#FFF' : colors.textSecondary }]}>
                  {g.name}{g.capacity_kva ? ` · ${g.capacity_kva} kVA` : ''}
                </Text>
              </TouchableOpacity>
            ))}
            {generators.length === 0 && <Text style={{ color: colors.textTertiary }}>No generators configured</Text>}
          </View>

          <Text style={[styles.label, { color: colors.textSecondary }]}>2. UPLOAD FILE</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={[styles.btn, { borderColor: colors.border, flex: 1 }]} onPress={handleTemplate}>
              <Download size={14} color={colors.text} />
              <Text style={[styles.btnText, { color: colors.text }]}>Template</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { borderColor: colors.primary, flex: 2 }]} onPress={handlePick} disabled={isParsing}>
              {isParsing ? <ActivityIndicator size="small" color={colors.primary} /> : <Upload size={14} color={colors.primary} />}
              <Text style={[styles.btnText, { color: colors.primary }]} numberOfLines={1}>{file ? file.name : 'Choose CSV / XLSX'}</Text>
            </TouchableOpacity>
          </View>
          <Text style={[styles.hint, { color: colors.textTertiary }]}>
            Columns: Date (DD/MM/YYYY), Opening Hours, Closing Hours, Opening kWh, Closing kWh, Opening Level (L), Closing Level (L), Added Litres, Notes
          </Text>

          {rows.length > 0 && (
            <>
              <Text style={[styles.label, { color: colors.textSecondary }]}>3. REVIEW</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                <View style={[styles.pill, { backgroundColor: '#10B98120' }]}>
                  <CheckCircle size={12} color="#10B981" />
                  <Text style={[styles.pillText, { color: okText }]}>{validRows.length} valid</Text>
                </View>
                {errorRows.length > 0 && (
                  <View style={[styles.pill, { backgroundColor: '#EF444420' }]}>
                    <AlertTriangle size={12} color="#EF4444" />
                    <Text style={[styles.pillText, { color: errText }]}>{errorRows.length} with errors (skipped)</Text>
                  </View>
                )}
              </View>
              {rows.map((r) => (
                <View key={r.rowNum} style={[styles.rowCard, { borderColor: r.error ? '#EF444466' : colors.border, backgroundColor: colors.card }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <FileText size={12} color={colors.textTertiary} />
                    <Text style={[styles.rowTitle, { color: colors.text }]}>Row {r.rowNum} · {r.date}</Text>
                  </View>
                  {r.error ? (
                    <Text style={[styles.rowError, { color: errText }]}>{r.error}</Text>
                  ) : (
                    <Text style={[styles.rowBody, { color: colors.textSecondary }]}>
                      {r.openingHours}→{r.closingHours} h · {r.openingKwh}→{r.closingKwh} kWh · {r.openingLevel}→{r.closingLevel} L
                      {r.addedLitres ? ` · +${r.addedLitres} L` : ''}{r.notes ? ` · ${r.notes}` : ''}
                    </Text>
                  )}
                </View>
              ))}
            </>
          )}

          {submitError ? <Text style={[styles.rowError, { marginTop: 12, color: errText }]}>{submitError}</Text> : null}
          {done && (
            <Text style={[styles.doneText, { color: okText }]}>
              Imported {done.saved} reading(s){done.skipped ? `, ${done.skipped} rejected by the server` : ''}.
            </Text>
          )}

          <TouchableOpacity
            style={[styles.submit, { backgroundColor: colors.primaryFill, opacity: !genId || validRows.length === 0 || isSubmitting ? 0.5 : 1 }]}
            disabled={!genId || validRows.length === 0 || isSubmitting}
            onPress={done ? onClose : handleSubmit}
          >
            {isSubmitting ? <ActivityIndicator color="#FFF" /> : (
              <Text style={styles.submitText}>{done ? 'Done' : `Import ${validRows.length} reading(s)`}</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </View>
      <AppToast />
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1 },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  label: { fontSize: 11, fontFamily: 'Urbanist-Bold', marginTop: 16, marginBottom: 8, letterSpacing: 0.5 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1 },
  chipText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 10 },
  btnText: { fontSize: 13, fontFamily: 'Urbanist-Bold', flexShrink: 1 },
  hint: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4 },
  pillText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
  rowCard: { borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 6 },
  rowTitle: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  rowBody: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 4 },
  rowError: { fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: '#EF4444', marginTop: 4 },
  doneText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: '#10B981', marginTop: 12 },
  submit: { marginTop: 20, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  submitText: { color: '#FFF', fontFamily: 'Poppins-SemiBold', fontSize: 15 },
});
