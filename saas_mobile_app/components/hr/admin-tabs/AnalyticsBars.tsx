/**
 * AnalyticsBars — a titled card of themed horizontal bars (label, count, share of the largest/total).
 *
 *   <AnalyticsBars title="Top categories" icon="pricetags-outline" rows={[{ label: 'Payroll', value: 4 }]} total={12} />
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { SectionCard, useTone, type HRTone } from '@/components/hr/hrUi';

export interface AnalyticsBarRow {
  label: string;
  value: number;
  tone?: HRTone;
}

function Bar({ row, max, total }: { row: AnalyticsBarRow; max: number; total: number }) {
  const { colors } = useTheme();
  const tone = useTone(row.tone || 'teal');
  const pct = max > 0 ? Math.max(2, Math.round((row.value / max) * 100)) : 0;
  const share = total > 0 ? Math.round((row.value / total) * 100) : 0;
  return (
    <View style={{ gap: 4 }} accessible accessibilityLabel={`${row.label}: ${row.value} (${share}%)`}>
      <View style={styles.rowHead}>
        <Text style={[styles.label, { color: colors.textPrimary }]} numberOfLines={1}>
          {row.label}
        </Text>
        <Text style={[styles.value, { color: colors.textSecondary }]}>
          {row.value} · {share}%
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: colors.surfaceElevated }]}>
        <View style={[styles.fill, { width: `${pct}%`, backgroundColor: tone.fg }]} />
      </View>
    </View>
  );
}

export default function AnalyticsBars({
  title,
  icon,
  rows,
  total,
  emptyText = 'No data yet.',
}: {
  title: string;
  icon?: keyof typeof Ionicons.glyphMap;
  rows: AnalyticsBarRow[];
  total: number;
  emptyText?: string;
}) {
  const { colors } = useTheme();
  const max = rows.reduce((m, r) => Math.max(m, r.value), 0);
  return (
    <SectionCard title={title} icon={icon}>
      {rows.length === 0 ? (
        <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>{emptyText}</Text>
      ) : (
        rows.map((r) => <Bar key={r.label} row={r} max={max} total={total} />)
      )}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  rowHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  label: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, flex: 1 },
  value: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
});
