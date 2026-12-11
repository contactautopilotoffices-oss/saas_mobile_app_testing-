/**
 * Property-wise routing for Grievance / HR Query (web HRPropertyRoutingRules + the primary-property select in
 * HREscalationTreeVisualizer, PRs #167/#177/#178/#181), phone layout.
 *
 *   <PropertyRulesBlock levelNum={2} rules={rules} properties={cfg.properties} personOf={personOf}
 *                       onChange={setRules} onPickPeople={(i) => …} />
 *   <PrimaryPropertyRow value={primaryId} properties={cfg.properties} onChange={setPrimaryId} />
 *   <PropertyPickerSheet visible single selected={[id]} properties={…} onDone={(ids) => …} />
 *
 * A rule sends that level's tickets from its properties to its own people; properties in no rule keep the
 * level's default people. A property can be in only one rule per level (the other rules' properties are locked).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, FlatList, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { useTone } from '@/components/hr/hrUi';
import type { HRAdminPerson, HRAdminProperty, HRPropertyRule } from '@/services/hrAdminService';
import { AdminButton, PersonChip, adminStyles } from './adminUi';

const nameOf = (properties: HRAdminProperty[], id: string) => properties.find((p) => p.id === id)?.name || null;

// ── Rules of one level ──────────────────────────────────────────────────────

export function PropertyRulesBlock({
  levelNum,
  rules,
  properties,
  personOf,
  onChange,
  onPickPeople,
}: {
  levelNum: number;
  rules: HRPropertyRule[];
  properties: HRAdminProperty[];
  personOf: (key: string) => HRAdminPerson;
  onChange: (rules: HRPropertyRule[]) => void;
  /** Open the people picker for rule `index` (the parent owns the sheet). */
  onPickPeople: (index: number) => void;
}) {
  const { colors } = useTheme();
  const indigo = useTone('indigo');
  const amber = useTone('amber');
  const [pickPropsFor, setPickPropsFor] = useState<number | null>(null);

  const update = (index: number, next: HRPropertyRule) => onChange(rules.map((r, i) => (i === index ? next : r)));
  const usedElsewhere = (index: number) => new Set(rules.flatMap((r, i) => (i === index ? [] : r.property_ids)));

  return (
    <View style={[styles.block, { borderTopColor: colors.border }]}>
      <View style={[adminStyles.row, { justifyContent: 'space-between' }]}>
        <View style={[adminStyles.row, { gap: 6, flex: 1 }]}>
          <Ionicons name="business-outline" size={14} color={indigo.fg} />
          <Text style={[styles.head, { color: colors.textSecondary }]}>PROPERTY-WISE ROUTING ({rules.length})</Text>
        </View>
        <AdminButton
          compact
          variant="ghost"
          icon="add"
          label="Add rule"
          disabled={properties.length === 0}
          onPress={() => onChange([...rules, { property_ids: [], assignees: [] }])}
          accessibilityLabel={`Add a property rule to level ${levelNum}`}
        />
      </View>
      <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>
        Send Level {levelNum} tickets from selected properties to different people. Properties not in a rule use the Level {levelNum} people above.
      </Text>
      {properties.length === 0 ? (
        <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>This organization has no active properties.</Text>
      ) : null}

      {rules.map((rule, index) => {
        const incomplete = rule.property_ids.length === 0 || rule.assignees.length === 0;
        const people = rule.assignees.map(personOf);
        return (
          <View
            key={index}
            style={[styles.rule, { borderColor: incomplete ? amber.fg + '88' : colors.border, backgroundColor: colors.surface }]}
          >
            <View style={[adminStyles.row, { justifyContent: 'space-between' }]}>
              <Text style={[styles.ruleTitle, { color: colors.textPrimary }]}>Rule {index + 1}</Text>
              <IconButton
                icon="trash-outline"
                size={17}
                color={colors.error}
                accessibilityLabel={`Remove property rule ${index + 1}`}
                onPress={() => onChange(rules.filter((_, i) => i !== index))}
              />
            </View>

            <View style={[adminStyles.row, { justifyContent: 'space-between' }]}>
              <Text style={[styles.sub, { color: colors.textSecondary }]}>Properties ({rule.property_ids.length})</Text>
              <AdminButton compact variant="ghost" icon="business-outline" label="Choose" onPress={() => setPickPropsFor(index)} />
            </View>
            {rule.property_ids.length ? (
              <View style={adminStyles.chips}>
                {rule.property_ids.map((pid) => {
                  const name = nameOf(properties, pid);
                  return (
                    <PropertyChip
                      key={pid}
                      label={name || 'Removed property'}
                      removed={!name}
                      onRemove={() => update(index, { ...rule, property_ids: rule.property_ids.filter((x) => x !== pid) })}
                    />
                  );
                })}
              </View>
            ) : (
              <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>No property selected.</Text>
            )}

            <View style={[adminStyles.row, { justifyContent: 'space-between' }]}>
              <Text style={[styles.sub, { color: colors.textSecondary }]}>People ({people.length})</Text>
              <AdminButton compact variant="ghost" icon="person-add-outline" label="Assign" onPress={() => onPickPeople(index)} />
            </View>
            {people.length ? (
              <View style={adminStyles.chips}>
                {people.map((p, i) => (
                  <PersonChip
                    key={`${rule.assignees[i]}-${i}`}
                    person={p}
                    onRemove={() => update(index, { ...rule, assignees: rule.assignees.filter((_, j) => j !== i) })}
                  />
                ))}
              </View>
            ) : (
              <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>No one picked.</Text>
            )}

            {incomplete ? (
              <Text style={[adminStyles.hint, { color: amber.fg }]}>Pick at least one property and one person, or remove this rule.</Text>
            ) : null}
          </View>
        );
      })}

      <PropertyPickerSheet
        visible={pickPropsFor !== null}
        onClose={() => setPickPropsFor(null)}
        title={pickPropsFor !== null ? `Rule ${pickPropsFor + 1} properties` : 'Properties'}
        subtitle={`Level ${levelNum} · a property can be in only one rule`}
        properties={properties}
        selected={pickPropsFor !== null ? rules[pickPropsFor]?.property_ids || [] : []}
        locked={pickPropsFor !== null ? usedElsewhere(pickPropsFor) : undefined}
        onDone={(ids) => {
          if (pickPropsFor !== null && rules[pickPropsFor]) {
            const rule = rules[pickPropsFor];
            // Keep removed (no longer listed) properties until the admin removes them explicitly, like web.
            const removed = rule.property_ids.filter((pid) => !nameOf(properties, pid));
            update(pickPropsFor, { ...rule, property_ids: [...new Set([...ids, ...removed])] });
          }
          setPickPropsFor(null);
        }}
      />
    </View>
  );
}

function PropertyChip({ label, removed, onRemove }: { label: string; removed?: boolean; onRemove: () => void }) {
  const c = useTone(removed ? 'red' : 'indigo');
  return (
    <View style={[styles.chip, { backgroundColor: c.bg }]}>
      <Ionicons name={removed ? 'alert-circle-outline' : 'business-outline'} size={13} color={c.fg} />
      <Text style={[styles.chipText, { color: c.fg }]} numberOfLines={1}>
        {label}
      </Text>
      <PressableScale onPress={onRemove} haptic="select" hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${label}`}>
        <Ionicons name="close" size={14} color={c.fg} />
      </PressableScale>
    </View>
  );
}

// ── Primary property (shared by Grievance and HR Query) ──────────────────────

export function PrimaryPropertyRow({
  value,
  properties,
  onChange,
  changed,
}: {
  value: string | null;
  properties: HRAdminProperty[];
  onChange: (id: string | null) => void;
  changed?: boolean;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const label = value ? nameOf(properties, value) || 'Removed property' : 'Not set (use default people)';

  return (
    <View style={[styles.primary, { borderColor: colors.border, backgroundColor: colors.background }]}>
      <View style={[adminStyles.row, { gap: 6 }]}>
        <Ionicons name="business-outline" size={15} color={colors.primary} />
        <Text style={[styles.primaryTitle, { color: colors.textPrimary }]}>Primary property for org-level employees</Text>
      </View>
      <Text style={[adminStyles.hint, { color: colors.textSecondary }]}>
        Property-wise routing uses the employee's property. Employees with no property (org-level roles) or more than one are
        routed as this property. Shared by Grievance and HR Query. Applied when you save.
      </Text>
      <PressableScale
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Primary property: ${label}. Change`}
        style={[styles.select, { borderColor: changed ? colors.primary : colors.border, backgroundColor: colors.surface }]}
      >
        <Text style={[styles.selectText, { color: value ? colors.textPrimary : colors.textTertiary }]} numberOfLines={1}>
          {label}
          {changed ? ' •' : ''}
        </Text>
        <Ionicons name="chevron-down" size={16} color={colors.textTertiary} />
      </PressableScale>

      <PropertyPickerSheet
        visible={open}
        single
        allowNone
        onClose={() => setOpen(false)}
        title="Primary property"
        subtitle="Used for employees with no or several properties"
        properties={properties}
        selected={value ? [value] : []}
        onDone={(ids) => {
          onChange(ids[0] || null);
          setOpen(false);
        }}
      />
    </View>
  );
}

// ── Property picker sheet ───────────────────────────────────────────────────

export function PropertyPickerSheet({
  visible,
  onClose,
  title,
  subtitle,
  properties,
  selected,
  onDone,
  locked,
  single,
  allowNone,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  properties: HRAdminProperty[];
  selected: string[];
  onDone: (ids: string[]) => void;
  /** Ids already used by another rule at this level — shown but not selectable. */
  locked?: Set<string>;
  single?: boolean;
  /** Single mode: offer a "Not set" row. */
  allowNone?: boolean;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<string[]>(selected);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (visible) {
      setDraft(selected);
      setQuery('');
    }
    // reset only when the sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const q = query.trim().toLowerCase();
  const list = useMemo(
    () => properties.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q)),
    [properties, q]
  );

  const toggle = (id: string) => {
    if (single) {
      onDone(id ? [id] : []);
      return;
    }
    setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  };

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title={title}
      subtitle={single ? subtitle : `${subtitle ? `${subtitle} · ` : ''}${draft.length} selected`}
      scrollable={false}
      height="80%"
      footer={single ? undefined : <AdminButton label={`Done (${draft.length})`} icon="checkmark" onPress={() => onDone(draft)} />}
    >
      <View style={{ flex: 1, gap: 10 }}>
        <View style={[styles.search, { borderColor: colors.border, backgroundColor: colors.background }]}>
          <Ionicons name="search" size={16} color={colors.textTertiary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search properties…"
            placeholderTextColor={colors.textTertiary}
            style={[styles.searchInput, { color: colors.textPrimary }]}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel="Search properties"
          />
        </View>
        <FlatList
          data={list}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1 }}
          ListHeaderComponent={
            single && allowNone ? (
              <Row label="Not set (use default people)" on={draft.length === 0} single onPress={() => toggle('')} />
            ) : null
          }
          ListEmptyComponent={
            <Text style={[styles.empty, { color: colors.textTertiary }]}>
              {properties.length === 0 ? 'No active properties in this organization' : 'No matching property'}
            </Text>
          }
          renderItem={({ item }) => {
            const on = draft.includes(item.id);
            const taken = !on && Boolean(locked?.has(item.id));
            return (
              <Row
                label={item.name}
                sub={taken ? 'Already in another rule at this level' : item.code || undefined}
                on={on}
                single={single}
                disabled={taken}
                onPress={() => toggle(item.id)}
              />
            );
          }}
        />
      </View>
    </AppSheet>
  );
}

function Row({
  label,
  sub,
  on,
  single,
  disabled,
  onPress,
}: {
  label: string;
  sub?: string;
  on: boolean;
  single?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <PressableScale
      haptic="select"
      scaleTo={0.99}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={single ? 'radio' : 'checkbox'}
      accessibilityState={single ? { selected: on, disabled } : { checked: on, disabled }}
      accessibilityLabel={sub ? `${label}, ${sub}` : label}
      style={[styles.row, { borderBottomColor: colors.border, opacity: disabled ? 0.45 : 1 }]}
    >
      <Ionicons
        name={on ? (single ? 'radio-button-on' : 'checkbox') : single ? 'radio-button-off' : disabled ? 'lock-closed-outline' : 'square-outline'}
        size={20}
        color={on ? colors.primary : colors.textTertiary}
      />
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowName, { color: colors.textPrimary }]} numberOfLines={1}>
          {label}
        </Text>
        {sub ? (
          <Text style={[styles.rowSub, { color: colors.textTertiary }]} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed', paddingTop: 10, marginTop: 2 },
  head: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.4 },
  rule: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 6 },
  ruleTitle: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  sub: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 14, paddingLeft: 8, paddingRight: 6, paddingVertical: 5, maxWidth: '100%' },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, flexShrink: 1 },
  primary: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  primaryTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, flex: 1 },
  select: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 44 },
  selectText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, minHeight: 44 },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth },
  rowName: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  rowSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  empty: { textAlign: 'center', fontFamily: 'Urbanist-Regular', fontSize: 13, paddingVertical: 24 },
});
