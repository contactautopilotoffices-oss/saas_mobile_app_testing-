import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Modal } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import IconButton from '@/components/ui/IconButton';
import { Colors } from '@/constants/Colors';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface MonthPickerModalProps {
  visible: boolean;
  /** Selected month, YYYY-MM. */
  value: string;
  onSelect: (month: string) => void;
  onClose: () => void;
  colors: typeof Colors.light;
  accent?: string;
  /** Optional upper bound (YYYY-MM); later months are disabled. */
  max?: string;
}

/**
 * Pick any month of any year (web uses <input type="month">): a year stepper and
 * a 12-month grid.
 */
export function MonthPickerModal({ visible, value, onSelect, onClose, colors, accent = '#0EA5E9', max }: MonthPickerModalProps) {
  const [year, setYear] = useState(() => Number(value.slice(0, 4)) || new Date().getFullYear());

  useEffect(() => {
    if (visible) setYear(Number(value.slice(0, 4)) || new Date().getFullYear());
  }, [visible, value]);

  const maxYear = max ? Number(max.slice(0, 4)) : Infinity;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.header}>
            <TouchableOpacity onPress={() => setYear(y => y - 1)} style={styles.navBtn} accessibilityLabel="Previous year">
              <ChevronLeft size={20} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.year, { color: colors.text }]}>{year}</Text>
            <TouchableOpacity
              onPress={() => setYear(y => y + 1)}
              style={[styles.navBtn, year >= maxYear && { opacity: 0.3 }]}
              disabled={year >= maxYear}
              accessibilityLabel="Next year"
            >
              <ChevronRight size={20} color={colors.text} />
            </TouchableOpacity>
            <IconButton accessibilityLabel="Close" onPress={onClose} size={18} color={colors.textSecondary} style={styles.closeBtn} />
          </View>
          <View style={styles.grid}>
            {MONTHS.map((label, idx) => {
              const key = `${year}-${String(idx + 1).padStart(2, '0')}`;
              const selected = key === value;
              const disabled = !!max && key > max;
              return (
                <TouchableOpacity
                  key={key}
                  disabled={disabled}
                  onPress={() => { onSelect(key); onClose(); }}
                  style={[
                    styles.cell,
                    { borderColor: colors.border },
                    selected && { backgroundColor: accent, borderColor: accent },
                    disabled && { opacity: 0.35 },
                  ]}
                >
                  <Text style={[styles.cellText, { color: selected ? '#fff' : colors.text }]}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  card: { borderRadius: 20, borderWidth: 1, padding: 16 },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  navBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  year: { flex: 1, textAlign: 'center', fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  closeBtn: { marginLeft: 4, marginRight: -6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  cell: { width: '31%', paddingVertical: 12, borderRadius: 12, borderWidth: 1, alignItems: 'center' },
  cellText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
