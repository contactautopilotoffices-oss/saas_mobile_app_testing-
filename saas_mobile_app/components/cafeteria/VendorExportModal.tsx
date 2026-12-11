import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Modal, ActivityIndicator, ScrollView, Platform } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import AppToast from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { X, FileSpreadsheet, FileText } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { cafeteriaService, istTodayStr } from '@/services/cafeteriaService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';
import { downloadServerFile, XLSX_MIME } from '@/components/water/serverFile';

type Period = 'today' | 'month' | 'year' | 'custom';

interface VendorExportModalProps {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  /** Limit the export to one shop (vendor portal); omit for every vendor. */
  vendorId?: string;
  colors: typeof Colors.light;
}

const PERIODS: { value: Period; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'month', label: 'This Month' },
  { value: 'year', label: 'This Year' },
  { value: 'custom', label: 'Custom Range' },
];

/**
 * Port of web VendorExportModal + handleExport: period (today / this month /
 * this year / custom) and format (Excel / CSV), downloaded from the export route
 * (which also writes the export_logs row) and handed to the share sheet.
 */
export function VendorExportModal({ visible, onClose, propertyId, vendorId, colors }: VendorExportModalProps) {
  const [period, setPeriod] = useState<Period>('month');
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [picker, setPicker] = useState<null | 'start' | 'end'>(null);
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (visible) {
      setPicker(null);
    }
  }, [visible]);

  const handleExport = async () => {
    const today = istTodayStr();
    let start = '';
    let end = '';
    if (period === 'today') {
      start = today;
      end = today;
    } else if (period === 'month') {
      start = `${today.slice(0, 7)}-01`;
      end = today;
    } else if (period === 'year') {
      start = `${today.slice(0, 4)}-01-01`;
      end = today;
    } else {
      start = startDate;
      end = endDate;
    }

    setIsExporting(true);
    try {
      const endpoint = cafeteriaService.exportEndpoint(propertyId, { vendorId, startDate: start, endDate: end, format });
      await downloadServerFile(endpoint, `${vendorId ? 'revenue_export' : 'vendor_revenue_export'}_${start || 'all'}.${format}`, format === 'csv' ? 'text/csv' : XLSX_MIME);
      onClose();
    } catch (e: any) {
      toast.fromError(e, "Couldn't export. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  const disabled = isExporting || (period === 'custom' && (!startDate || !endDate));
  const fmt = (d: string) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Select');

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.sheet, { backgroundColor: colors.card }]}>
          <View style={[styles.headerRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.title, { color: colors.text }]}>Export Revenue</Text>
            <IconButton accessibilityLabel="Close" onPress={onClose} size={22} color={colors.textSecondary} />
          </View>

          <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Period</Text>
            <View style={styles.grid}>
              {PERIODS.map((p) => {
                const active = period === p.value;
                const activeColor = colors.primary || '#708F96';
                return (
                  <TouchableOpacity
                    key={p.value}
                    onPress={() => setPeriod(p.value)}
                    style={[styles.option, { borderColor: active ? activeColor : colors.border, backgroundColor: active ? 'rgba(112,143,150,0.12)' : colors.background }]}
                  >
                    <Text style={[styles.optionText, { color: active ? activeColor : colors.text }]}>{p.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {period === 'custom' && (
              <View style={styles.dateRow}>
                <TouchableOpacity style={[styles.dateBtn, { borderColor: colors.border, backgroundColor: colors.background }]} onPress={() => setPicker('start')}>
                  <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>From</Text>
                  <Text style={[styles.dateValue, { color: colors.text }]}>{fmt(startDate)}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.dateBtn, { borderColor: colors.border, backgroundColor: colors.background }]} onPress={() => setPicker('end')}>
                  <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>To</Text>
                  <Text style={[styles.dateValue, { color: colors.text }]}>{fmt(endDate)}</Text>
                </TouchableOpacity>
              </View>
            )}
            <CustomDatePicker
              visible={picker !== null}
              selectedDate={(picker === 'start' ? startDate : endDate) || istTodayStr()}
              onSelect={(d) => {
                if (picker === 'start') {
                  setStartDate(d);
                  if (endDate && d > endDate) setEndDate(d);
                } else {
                  setEndDate(startDate && d < startDate ? startDate : d);
                }
                setPicker(null);
              }}
              onClose={() => setPicker(null)}
              colors={colors}
            />

            <Text style={[styles.label, { color: colors.textSecondary, marginTop: 20 }]}>Format</Text>
            <View style={styles.formatRow}>
              {(['xlsx', 'csv'] as const).map((f) => {
                const active = format === f;
                const activeColor = colors.primary || '#708F96';
                const Icon = f === 'xlsx' ? FileSpreadsheet : FileText;
                return (
                  <TouchableOpacity
                    key={f}
                    onPress={() => setFormat(f)}
                    style={[styles.formatBtn, { borderColor: active ? activeColor : colors.border, backgroundColor: active ? 'rgba(112,143,150,0.12)' : colors.background }]}
                  >
                    <Icon size={16} color={active ? activeColor : colors.textSecondary} />
                    <Text style={[styles.optionText, { color: active ? activeColor : colors.text }]}>{f === 'xlsx' ? 'Excel' : 'CSV'}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              style={[styles.submitBtn, { backgroundColor: disabled ? colors.border : '#4F6E75' }]}
              onPress={handleExport}
              disabled={disabled}
            >
              {isExporting ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.submitText}>Export</Text>}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '90%', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 16, borderBottomWidth: 1, marginBottom: 16 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  option: { width: '48%', paddingVertical: 14, borderRadius: 14, borderWidth: 2, alignItems: 'center' },
  optionText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  dateRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  dateBtn: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 12 },
  dateLabel: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  dateValue: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginTop: 2 },
  formatRow: { flexDirection: 'row', gap: 10 },
  formatBtn: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 14, borderWidth: 2 },
  submitBtn: { alignItems: 'center', justifyContent: 'center', padding: 16, borderRadius: 16, marginTop: 24 },
  submitText: { color: '#fff', fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
