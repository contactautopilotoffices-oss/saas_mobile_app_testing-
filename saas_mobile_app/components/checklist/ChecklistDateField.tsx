import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Modal, Platform, StyleSheet } from 'react-native';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Calendar } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';

/** YYYY-MM-DD → Date at local noon (avoids DST/day-boundary surprises in the picker) */
function isoToDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

/** The calendar day the user picked, as YYYY-MM-DD */
function dateToIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function formatIsoDate(iso: string): string {
  const d = isoToDate(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

interface Props {
  value: string; // YYYY-MM-DD (IST business date)
  onChange: (iso: string) => void;
  maxDate?: string;
  disabled?: boolean;
  style?: any;
}

/** Date chip that opens the native date picker (dialog on Android, sheet on iOS). */
export default function ChecklistDateField({ value, onChange, maxDate, disabled, style }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const [open, setOpen] = useState(false);
  const [iosDraft, setIosDraft] = useState<Date>(() => isoToDate(value));

  const handleAndroid = (event: DateTimePickerEvent, date?: Date) => {
    setOpen(false);
    if (event.type === 'set' && date) onChange(dateToIso(date));
  };

  return (
    <>
      <TouchableOpacity
        disabled={disabled}
        onPress={() => {
          setIosDraft(isoToDate(value));
          setOpen(true);
        }}
        style={[
          styles.chip,
          { backgroundColor: colors.surface, borderColor: colors.border, opacity: disabled ? 0.4 : 1 },
          style,
        ]}
        activeOpacity={0.8}
      >
        <Calendar size={14} color={colors.textSecondary} />
        <Text style={[styles.chipText, { color: colors.text }]} numberOfLines={1}>
          {formatIsoDate(value)}
        </Text>
      </TouchableOpacity>

      {open && Platform.OS === 'android' && (
        <DateTimePicker
          value={isoToDate(value)}
          mode="date"
          maximumDate={maxDate ? isoToDate(maxDate) : undefined}
          onChange={handleAndroid}
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
          <View style={styles.overlay}>
            <View style={[styles.sheet, { backgroundColor: colors.card }]}>
              <View style={styles.sheetHeader}>
                <TouchableOpacity onPress={() => setOpen(false)}>
                  <Text style={[styles.sheetBtn, { color: colors.textSecondary }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    setOpen(false);
                    onChange(dateToIso(iosDraft));
                  }}
                >
                  <Text style={[styles.sheetBtn, { color: colors.primary }]}>Done</Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                value={iosDraft}
                mode="date"
                display="inline"
                maximumDate={maxDate ? isoToDate(maxDate) : undefined}
                onChange={(_e, d) => d && setIosDraft(d)}
                themeVariant={theme === 'dark' ? 'dark' : 'light'}
              />
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  chipText: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5, textTransform: 'uppercase' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingBottom: 34, paddingTop: 12 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 },
  sheetBtn: { fontSize: 15, fontFamily: 'Urbanist-Bold' },
});
