/** Year + month grid picker (web uses <input type="month">). Months after maxMonth are disabled. */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Modal } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { currentMonth } from '@/services/reportsService';
import { R, useReportColors } from './ReportUi';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function MonthPickerModal({ visible, value, onClose, onPick, isDark, title, minMonth, maxMonth }: {
  visible: boolean; value: string; onClose: () => void; onPick: (m: string) => void; isDark: boolean;
  title?: string; minMonth?: string; maxMonth?: string;
}) {
  const c = useReportColors(isDark);
  const max = maxMonth || currentMonth();
  const [year, setYear] = useState(() => Number(value.slice(0, 4)));
  useEffect(() => { if (visible) setYear(Number(value.slice(0, 4))); }, [visible, value]);
  const maxYear = Number(max.slice(0, 4));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} style={[styles.sheet, { backgroundColor: c.card }]}>
          {title ? <Text style={[styles.title, { color: c.muted }]}>{title}</Text> : null}
          <View style={styles.yearRow}>
            <TouchableOpacity onPress={() => setYear(y => y - 1)} hitSlop={10}><ChevronLeft size={20} color={c.sub} /></TouchableOpacity>
            <Text style={[styles.yearText, { color: c.text }]}>{year}</Text>
            <TouchableOpacity onPress={() => setYear(y => y + 1)} disabled={year >= maxYear} hitSlop={10}>
              <ChevronRight size={20} color={year >= maxYear ? (isDark ? '#CBD5E1' : '#94A3B8') : c.sub} />
            </TouchableOpacity>
          </View>
          <View style={styles.grid}>
            {MONTHS.map((m, i) => {
              const key = `${year}-${String(i + 1).padStart(2, '0')}`;
              const disabled = key > max || (!!minMonth && key < minMonth);
              const active = key === value;
              return (
                <TouchableOpacity
                  key={m}
                  disabled={disabled}
                  onPress={() => { onPick(key); onClose(); }}
                  style={[styles.cell, { backgroundColor: active ? R.brandFill : c.chipBg, opacity: disabled ? 0.35 : 1 }]}
                >
                  <Text style={{ color: active ? '#FFF' : c.text, fontFamily: 'Poppins-Medium', fontSize: 13 }}>{m}</Text>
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
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 24 },
  sheet: { borderRadius: 16, padding: 16 },
  title: { fontFamily: 'Poppins-Medium', fontSize: 12, marginBottom: 8, textAlign: 'center' },
  yearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  yearText: { fontFamily: 'Poppins-SemiBold', fontSize: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: { width: '30%', flexGrow: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10 },
});
