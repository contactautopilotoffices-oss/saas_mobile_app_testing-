/**
 * Searchable people picker for HR Admin Config (web SearchableEmployeeSelector: code, name, email, dept, designation).
 *
 *   <PeoplePickerSheet visible={open} onClose={…} title="HR Heads" people={cfg.employees}
 *                      selected={ids} onDone={(ids) => setIds(ids)} />
 *   <PeopleSearchList people={…} selected={[ownerId]} onToggle={(p) => pick(p)} single />   // inside another sheet
 *
 * `keyOf` decides which id is stored (default: person.id). Inactive employees are hidden unless already selected.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, FlatList, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import type { HRAdminPerson } from '@/services/hrAdminService';
import { AdminButton, personSubtitle } from './adminUi';

const defaultKey = (p: HRAdminPerson) => p.id;

function matches(p: HRAdminPerson, q: string) {
  if (!q) return true;
  return [p.employee_code, p.full_name, p.email, p.department, p.designation].some((v) => String(v || '').toLowerCase().includes(q));
}

export function PeopleSearchList({
  people,
  selected,
  onToggle,
  keyOf = defaultKey,
  single,
  autoFocus,
}: {
  people: HRAdminPerson[];
  selected: string[];
  onToggle: (p: HRAdminPerson) => void;
  keyOf?: (p: HRAdminPerson) => string;
  single?: boolean;
  autoFocus?: boolean;
}) {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = useMemo(
    () => people.filter((p) => (p.is_active !== false || selected.includes(keyOf(p))) && matches(p, q)),
    [people, q, selected, keyOf]
  );

  return (
    <View style={{ flex: 1, gap: 10 }}>
      <View style={[styles.search, { borderColor: colors.border, backgroundColor: colors.background }]}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by code, name, dept, designation…"
          placeholderTextColor={colors.textTertiary}
          style={[styles.searchInput, { color: colors.textPrimary }]}
          autoFocus={autoFocus}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          accessibilityLabel="Search employees"
        />
        {query ? (
          <PressableScale onPress={() => setQuery('')} accessibilityLabel="Clear search" hitSlop={10}>
            <Ionicons name="close-circle" size={16} color={colors.textTertiary} />
          </PressableScale>
        ) : null}
      </View>
      <FlatList
        data={list}
        keyExtractor={(p) => `${p.id}`}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={20}
        style={{ flex: 1 }}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: colors.textTertiary }]}>
            {people.length === 0 ? 'No employees found in this organization' : 'No matching employee'}
          </Text>
        }
        renderItem={({ item }) => {
          const on = selected.includes(keyOf(item));
          const sub = personSubtitle(item);
          return (
            <PressableScale
              haptic="select"
              scaleTo={0.99}
              onPress={() => onToggle(item)}
              accessibilityRole={single ? 'radio' : 'checkbox'}
              accessibilityState={single ? { selected: on } : { checked: on }}
              accessibilityLabel={item.full_name}
              style={[styles.row, { borderBottomColor: colors.border }]}
            >
              <Ionicons
                name={on ? (single ? 'radio-button-on' : 'checkbox') : single ? 'radio-button-off' : 'square-outline'}
                size={20}
                color={on ? colors.primary : colors.textTertiary}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
                  {item.full_name}
                </Text>
                {sub ? (
                  <Text style={[styles.sub, { color: colors.textTertiary }]} numberOfLines={1}>
                    {sub}
                  </Text>
                ) : null}
              </View>
              {item.is_virtual_user ? (
                <Text style={[styles.tag, { color: colors.textTertiary, borderColor: colors.border }]}>No profile</Text>
              ) : null}
            </PressableScale>
          );
        }}
      />
    </View>
  );
}

export function PeoplePickerSheet({
  visible,
  onClose,
  title,
  subtitle,
  people,
  selected,
  onDone,
  keyOf = defaultKey,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  people: HRAdminPerson[];
  selected: string[];
  onDone: (keys: string[]) => void;
  keyOf?: (p: HRAdminPerson) => string;
}) {
  const [draft, setDraft] = useState<string[]>(selected);
  useEffect(() => {
    if (visible) setDraft(selected);
    // reset only when the sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const toggle = (p: HRAdminPerson) => {
    const k = keyOf(p);
    setDraft((d) => (d.includes(k) ? d.filter((x) => x !== k) : [...d, k]));
  };

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title={title}
      subtitle={subtitle || `${draft.length} selected`}
      scrollable={false}
      height="85%"
      footer={<AdminButton label={`Done (${draft.length})`} icon="checkmark" onPress={() => onDone(draft)} />}
    >
      <PeopleSearchList people={people} selected={draft} onToggle={toggle} keyOf={keyOf} />
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, minHeight: 44 },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  tag: { fontFamily: 'Urbanist-Bold', fontSize: 10, borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
  empty: { textAlign: 'center', fontFamily: 'Urbanist-Regular', fontSize: 13, paddingVertical: 24 },
});
