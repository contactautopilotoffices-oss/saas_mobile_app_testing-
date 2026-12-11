/**
 * PersonPicker — inline, searchable single-select (no nested modal, so it works inside an AppSheet).
 * Collapsed it shows the selection; tapping it opens a search box with up to 8 matches.
 *
 *   <PersonPicker
 *     label="Reporting manager"
 *     options={employees.filter(e => e.user_id).map(e => ({ id: e.user_id!, title: e.full_name, subtitle: e.employee_code }))}
 *     value={managerId}
 *     onChange={setManagerId}
 *     emptyLabel="No manager"
 *   />
 */
import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import { Initials } from '@/components/hr/hrUi';

export interface PickerOption {
  id: string;
  title: string;
  subtitle?: string;
}

export default function PersonPicker({
  label,
  options,
  value,
  onChange,
  emptyLabel = 'None',
  allowClear = true,
  placeholder = 'Search by name, code or email…',
}: {
  label: string;
  options: PickerOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  emptyLabel?: string;
  allowClear?: boolean;
  placeholder?: string;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const selected = options.find((o) => o.id === value) || null;

  const matches = useMemo(() => {
    const s = q.toLowerCase().trim();
    const list = s ? options.filter((o) => `${o.title} ${o.subtitle || ''}`.toLowerCase().includes(s)) : options;
    return list.slice(0, 8);
  }, [options, q]);

  const pick = (id: string | null) => {
    onChange(id);
    setOpen(false);
    setQ('');
  };

  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      <PressableScale
        onPress={() => {
          setOpen((v) => !v);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected ? selected.title : emptyLabel}`}
        style={[styles.box, { borderColor: open ? colors.primary : colors.border, backgroundColor: colors.surface }]}
      >
        <Text style={[styles.value, { color: selected ? colors.textPrimary : colors.textTertiary }]} numberOfLines={1}>
          {selected ? `${selected.title}${selected.subtitle ? ` · ${selected.subtitle}` : ''}` : value ? 'Unknown person' : emptyLabel}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textTertiary} />
      </PressableScale>

      {open ? (
        <View style={[styles.panel, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={placeholder}
            placeholderTextColor={colors.textTertiary}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={`Search ${label}`}
            style={[styles.search, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }]}
          />
          {allowClear && value ? (
            <PressableScale haptic="select" onPress={() => pick(null)} accessibilityRole="button" style={styles.row}>
              <Ionicons name="close-circle-outline" size={20} color={colors.textSecondary} />
              <Text style={[styles.rowTitle, { color: colors.textSecondary }]}>{emptyLabel}</Text>
            </PressableScale>
          ) : null}
          {matches.length === 0 ? (
            <Text style={[styles.none, { color: colors.textTertiary }]}>No matches</Text>
          ) : (
            matches.map((o) => {
              const active = o.id === value;
              return (
                <PressableScale
                  haptic="select"
                  key={o.id}
                  onPress={() => pick(o.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={styles.row}
                >
                  <Initials name={o.title} size={28} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                      {o.title}
                    </Text>
                    {o.subtitle ? (
                      <Text style={[styles.rowSub, { color: colors.textSecondary }]} numberOfLines={1}>
                        {o.subtitle}
                      </Text>
                    ) : null}
                  </View>
                  {active ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
                </PressableScale>
              );
            })
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  value: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  panel: { borderWidth: 1, borderRadius: 10, padding: 8, gap: 2 },
  search: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontFamily: 'Urbanist-Regular', fontSize: 14, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 4, minHeight: 44 },
  rowTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  rowSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  none: { fontFamily: 'Urbanist-Regular', fontSize: 13, paddingVertical: 10, textAlign: 'center' },
});
