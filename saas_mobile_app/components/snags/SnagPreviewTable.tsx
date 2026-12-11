/**
 * Snag Intake step 2: review the parsed rows before importing (web SnagPreviewTable).
 * Web shows a wide table; on a phone each row is a card with the same columns
 * (#, status / row errors, description, date, classification, confidence), with a
 * Valid / Invalid filter. The Cancel / Import buttons sit in a sticky footer.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import { EmptyState } from '@/components/ui/StateViews';
import { SnagPreview, SnagRow, skillColor } from './snagIntakeApi';

interface Props {
  preview: SnagPreview;
  fileName: string;
  importing: boolean;
  bottomInset: number;
  onConfirm: () => void;
  onCancel: () => void;
}

type Filter = 'all' | 'valid' | 'invalid';

export default function SnagPreviewTable({ preview, fileName, importing, bottomInset, onConfirm, onCancel }: Props) {
  const { colors, isDark } = useTheme();
  // Light mode: tertiary / brand teal are below 4.5:1 on white, so text uses darker tokens.
  const mutedText = isDark ? colors.textTertiary : colors.textSecondary;
  const linkText = isDark ? colors.primary : '#56707A';
  const [filter, setFilter] = useState<Filter>('all');

  const rows = useMemo(() => {
    const indexed = preview.rows.map((r, i) => ({ row: r, index: i }));
    if (filter === 'valid') return indexed.filter((x) => x.row.isValid);
    if (filter === 'invalid') return indexed.filter((x) => !x.row.isValid);
    return indexed;
  }, [preview.rows, filter]);

  const canImport = preview.validRows > 0 && !importing;

  const header = (
    <View>
      <View style={[styles.summary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.fileName, { color: colors.textSecondary }]} numberOfLines={1}>{fileName}</Text>
        <View style={styles.stats}>
          <Stat label="Total" value={preview.totalRows} color={colors.textPrimary} sub={mutedText} />
          <Stat label="Valid" value={preview.validRows} color={colors.success} sub={mutedText} />
          {preview.invalidRows > 0 && (
            <Stat label="Invalid" value={preview.invalidRows} color={colors.error} sub={mutedText} />
          )}
        </View>
        {preview.invalidRows > 0 && (
          <Text style={[styles.note, { color: colors.textSecondary }]}>
            Invalid rows are skipped. Only the {preview.validRows} valid row{preview.validRows === 1 ? '' : 's'} will be imported.
          </Text>
        )}
      </View>
      <View style={styles.filters}>
        {(['all', 'valid', 'invalid'] as Filter[]).map((f) => {
          const active = filter === f;
          const count = f === 'all' ? preview.totalRows : f === 'valid' ? preview.validRows : preview.invalidRows;
          return (
            <PressableScale
              key={f}
              haptic="select"
              onPress={() => setFilter(f)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[
                styles.chip,
                { borderColor: active ? colors.primaryFill : colors.border, backgroundColor: active ? colors.primaryFill : 'transparent' },
              ]}
            >
              <Text style={[styles.chipText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>
                {f === 'all' ? 'All' : f === 'valid' ? 'Valid' : 'Invalid'} ({count})
              </Text>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={rows}
        keyExtractor={(x) => String(x.index)}
        ListHeaderComponent={header}
        contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        initialNumToRender={15}
        windowSize={9}
        ListEmptyComponent={<EmptyState compact icon="document-outline" title="No rows here" message="Nothing matches this filter." />}
        renderItem={({ item }) => <PreviewRow row={item.row} index={item.index} />}
      />
      <View
        style={[
          styles.footer,
          { borderTopColor: colors.border, backgroundColor: colors.background, paddingBottom: 12 + bottomInset },
        ]}
      >
        <PressableScale
          onPress={onCancel}
          disabled={importing}
          style={[styles.btn, styles.btnGhost, { borderColor: colors.border }]}
          accessibilityRole="button"
        >
          <Text style={[styles.btnGhostText, { color: colors.textSecondary }]}>Cancel</Text>
        </PressableScale>
        <PressableScale
          onPress={onConfirm}
          disabled={!canImport}
          haptic="tap"
          style={[styles.btn, styles.btnPrimary, { backgroundColor: colors.primaryFill }]}
          accessibilityRole="button"
        >
          {importing ? (
            <View style={styles.row}>
              <ActivityIndicator size="small" color="#FFFFFF" />
              <Text style={styles.btnPrimaryText}>Importing...</Text>
            </View>
          ) : (
            <Text style={styles.btnPrimaryText}>Import {preview.validRows} Snag{preview.validRows === 1 ? '' : 's'}</Text>
          )}
        </PressableScale>
      </View>
    </View>
  );
}

function Stat({ label, value, color, sub }: { label: string; value: number; color: string; sub: string }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: sub }]}>{label}</Text>
    </View>
  );
}

const PreviewRow = React.memo(function PreviewRow({ row, index }: { row: SnagRow; index: number }) {
  const { colors, isDark } = useTheme();
  // Light mode: tertiary / brand teal are below 4.5:1 on white, so text uses darker tokens.
  const mutedText = isDark ? colors.textTertiary : colors.textSecondary;
  const linkText = isDark ? colors.primary : '#56707A';
  const sg = row.skill_group;
  const sgColor = skillColor(sg);
  const high = row.confidence === 'high';
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: row.isValid ? colors.surface : colors.error + '0F',
          borderColor: row.isValid ? colors.border : colors.error + '40',
        },
      ]}
    >
      <View style={styles.cardTop}>
        <Text style={[styles.rowNum, { color: mutedText }]}>#{index + 1}</Text>
        {row.isValid ? (
          <Ionicons name="checkmark-circle" size={18} color={colors.success} accessibilityLabel="Valid" />
        ) : (
          <Ionicons name="alert-circle" size={18} color={colors.error} accessibilityLabel="Invalid" />
        )}
        <View style={{ flex: 1 }} />
        <Text style={[styles.date, { color: row.issue_date ? colors.textSecondary : mutedText }]}>
          {row.issue_date || '—'}
        </Text>
      </View>
      {!row.isValid && !!row.validationErrors?.length && (
        <Text style={[styles.errText, { color: colors.error }]}>{row.validationErrors.join(', ')}</Text>
      )}
      <Text style={[styles.desc, { color: row.issue_description ? colors.textPrimary : mutedText }]}>
        {row.issue_description || '—'}
      </Text>
      <View style={styles.pills}>
        {!!sg && (
          <View style={[styles.pill, { backgroundColor: sgColor + '1F' }]}>
            <Text style={[styles.pillText, { color: sgColor }]}>{sg.replace('_', ' ')}</Text>
          </View>
        )}
        {!!row.confidence && (
          <View style={[styles.pill, { backgroundColor: (high ? colors.success : colors.warning) + '1F' }]}>
            <Text style={[styles.pillText, { color: high ? colors.success : colors.warning }]}>{row.confidence} confidence</Text>
          </View>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  summary: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  fileName: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 8 },
  stats: { flexDirection: 'row', gap: 28 },
  stat: { alignItems: 'flex-start' },
  statValue: { fontFamily: 'Poppins-SemiBold', fontSize: 22 },
  statLabel: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  note: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 8, lineHeight: 17 },
  filters: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontFamily: 'Poppins-Medium', fontSize: 12 },
  card: { borderWidth: 1, borderRadius: 12, padding: 12 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  rowNum: { fontFamily: 'Poppins-Medium', fontSize: 12 },
  date: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  errText: { fontFamily: 'Poppins-Medium', fontSize: 12, marginBottom: 6 },
  desc: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  pillText: { fontFamily: 'Poppins-Medium', fontSize: 11, textTransform: 'capitalize' },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  btn: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  btnGhost: { borderWidth: 1, flex: 1 },
  btnGhostText: { fontFamily: 'Poppins-Medium', fontSize: 14 },
  btnPrimary: { flex: 2 },
  btnPrimaryText: { color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
