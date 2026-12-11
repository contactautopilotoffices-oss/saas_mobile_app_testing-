/**
 * ReconLinkPicker — searchable bottom sheet that picks one row (an employee record or an app user) for the
 * Identity Reconciliation actions (web SearchableEmployeeSelector / SearchableUserSelector).
 *
 *   <ReconLinkPicker
 *     visible={!!target}
 *     title="Link to employee record"
 *     subtitle={target?.full_name}
 *     items={profiles.map((p) => ({ id: p.id, title: p.full_name, subtitle: p.email, badge: p.employee_code }))}
 *     onSelect={(id) => link(id)}
 *     onClose={() => setTarget(null)}
 *   />
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { Initials } from '@/components/hr/hrUi';

export interface ReconPickerItem {
  id: string;
  title: string;
  subtitle?: string | null;
  /** Small right-hand label (employee code, "Linked", …). */
  badge?: string | null;
  /** Dimmed hint under the subtitle (e.g. "Already linked to x@y.com"). */
  hint?: string | null;
}

interface Props {
  visible: boolean;
  title: string;
  subtitle?: string | null;
  items: ReconPickerItem[];
  emptyText?: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}

const MAX_ROWS = 80;

export default function ReconLinkPicker({ visible, title, subtitle, items, emptyText, onSelect, onClose }: Props) {
  const { colors } = useTheme();
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!visible) setQ('');
  }, [visible]);

  const filtered = useMemo(() => {
    const s = q.toLowerCase().trim();
    const list = s
      ? items.filter((i) => [i.title, i.subtitle, i.badge].some((v) => String(v || '').toLowerCase().includes(s)))
      : items;
    return list.slice(0, MAX_ROWS);
  }, [items, q]);

  return (
    <AppSheet visible={visible} onClose={onClose} title={title} subtitle={subtitle || undefined} height="80%">
      <View style={[styles.search, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search name, email or code…"
          placeholderTextColor={colors.textTertiary}
          style={[styles.input, { color: colors.textPrimary }]}
          accessibilityLabel="Search"
          autoCorrect={false}
          autoCapitalize="none"
        />
      </View>
      {filtered.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textSecondary }]}>{q ? 'No matches.' : emptyText || 'Nothing to pick.'}</Text>
      ) : (
        <View style={{ gap: 8 }}>
          {filtered.map((item) => (
            <PressableScale
              key={item.id}
              haptic="select"
              onPress={() => onSelect(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Select ${item.title}`}
              style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <Initials name={item.title} size={34} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
                  {item.title}
                </Text>
                {item.subtitle ? (
                  <Text style={[styles.sub, { color: colors.textSecondary }]} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                ) : null}
                {item.hint ? (
                  <Text style={[styles.hint, { color: colors.textTertiary }]} numberOfLines={1}>
                    {item.hint}
                  </Text>
                ) : null}
              </View>
              {item.badge ? (
                <Text style={[styles.badge, { color: colors.primary }]} numberOfLines={1}>
                  {item.badge}
                </Text>
              ) : null}
            </PressableScale>
          ))}
          {items.length > MAX_ROWS && !q ? (
            <Text style={[styles.hint, { color: colors.textTertiary, textAlign: 'center' }]}>
              Showing {MAX_ROWS} of {items.length}. Search to narrow down.
            </Text>
          ) : null}
        </View>
      )}
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 42,
    marginBottom: 12,
  },
  input: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  empty: { textAlign: 'center', paddingVertical: 24, fontFamily: 'Urbanist-Regular', fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 10 },
  title: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 },
  badge: { fontFamily: 'Urbanist-Bold', fontSize: 11, maxWidth: 90 },
});
