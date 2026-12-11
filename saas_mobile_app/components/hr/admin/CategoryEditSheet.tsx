/**
 * Create / edit an HR category (web HRAdminConfigPanel "Add New Dropdown Category Option" + "Edit TAT" row):
 * ticket type, name, sub-category, Level 1 owner, default HR owner, L1..Ln TAT (n = levels of that type's tree).
 * Shared defaults (scope 'global') keep their type/name; TAT/owner edits become this org's own copy (server side).
 *
 *   <CategoryEditSheet visible={open} category={editing} levelCounts={…} flowLevels={…} employees={…}
 *                      onClose={…} onSaved={(row, replacedId) => …} onDeactivate={(row) => …} />   // category null = new
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { toast } from '@/lib/toast';
import { hrErrorMessage, type HRTicketType } from '@/services/hrService';
import {
  CATEGORY_OWNER_META,
  HR_FLOW_META,
  HR_FLOW_TYPES,
  defaultLevelDays,
  hrAdminService,
  tatTextToDays,
  type HRAdminCategory,
  type HRAdminPerson,
  type HRCategoryInput,
  type HRFlowLevel,
} from '@/services/hrAdminService';
import { AdminButton, Banner, FieldLabel, adminStyles } from './adminUi';
import { PeopleSearchList } from './PeoplePicker';
import SlaInput from './SlaInput';

interface Form {
  ticket_type: HRTicketType;
  category_name: string;
  sub_category_name: string;
  first_level_owner_type: string;
  default_hr_owner_id: string | null;
  sla: (number | null)[]; // index 0 = L1
}

const defaultOwnerFor = (t: HRTicketType) => (t === 'grievance' ? 'reporting_manager' : t === 'hr_query' ? 'hr' : 'director');

function slaFromLevels(levels: HRFlowLevel[] | undefined, count: number): number[] {
  return Array.from({ length: count }, (_, i) => tatTextToDays(levels?.[i]?.slaText, defaultLevelDays(i + 1)));
}

export default function CategoryEditSheet({
  visible,
  category,
  levelCounts,
  flowLevels,
  employees,
  onClose,
  onSaved,
  onDeactivate,
}: {
  visible: boolean;
  /** null → create */
  category: HRAdminCategory | null;
  levelCounts: Record<string, number>;
  flowLevels: Record<string, HRFlowLevel[]>;
  employees: HRAdminPerson[];
  onClose: () => void;
  onSaved: (row: HRAdminCategory, replacedId?: string | null) => void;
  onDeactivate: (row: HRAdminCategory) => void;
}) {
  const { colors } = useTheme();
  const [form, setForm] = useState<Form | null>(null);
  const [pickingOwner, setPickingOwner] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const isNew = !category;
  const isGlobal = category?.scope === 'global';

  const initial = useMemo<Form>(() => {
    if (category) {
      const n = Math.max(1, levelCounts[category.ticket_type] || 4);
      return {
        ticket_type: category.ticket_type,
        category_name: category.category_name || '',
        sub_category_name: category.sub_category_name || '',
        first_level_owner_type: category.first_level_owner_type || defaultOwnerFor(category.ticket_type),
        default_hr_owner_id: category.default_hr_owner_id || null,
        sla: Array.from({ length: n }, (_, i) => {
          const v = category[`l${i + 1}_sla_days`];
          return v !== null && v !== undefined ? Number(v) : tatTextToDays(flowLevels[category.ticket_type]?.[i]?.slaText, defaultLevelDays(i + 1));
        }),
      };
    }
    const t: HRTicketType = 'grievance';
    return {
      ticket_type: t,
      category_name: '',
      sub_category_name: '',
      first_level_owner_type: defaultOwnerFor(t),
      default_hr_owner_id: null,
      sla: slaFromLevels(flowLevels[t], Math.max(1, levelCounts[t] || 4)),
    };
  }, [category, levelCounts, flowLevels]);

  useEffect(() => {
    if (visible) {
      setForm(initial);
      setPickingOwner(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const ownerPeople = useMemo(() => employees.filter((e) => e.user_id && !e.not_in_org), [employees]);

  if (!form) return <AppSheet visible={false} onClose={onClose} />;

  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const changeType = (t: HRTicketType) => {
    if (t === form.ticket_type) return;
    set({
      ticket_type: t,
      first_level_owner_type: defaultOwnerFor(t),
      sla: slaFromLevels(flowLevels[t], Math.max(1, levelCounts[t] || 4)),
    });
  };

  const ownerName =
    (form.default_hr_owner_id && (ownerPeople.find((p) => p.user_id === form.default_hr_owner_id)?.full_name || category?.default_hr_owner?.full_name)) ||
    null;

  const errors = {
    name: !form.category_name.trim() ? 'Enter a category name' : '',
    sla: form.sla.some((d) => !(Number(d) > 0)) ? 'Every level needs a TAT greater than 0' : '',
    owner: form.first_level_owner_type === 'specific_user' && !form.default_hr_owner_id ? 'Pick the specific user' : '',
  };
  const valid = !errors.name && !errors.sla && !errors.owner;

  const buildInput = (): HRCategoryInput => {
    const input: HRCategoryInput = {};
    const slaPatch = (k: number) => Number(form.sla[k]);
    if (isNew) {
      input.ticket_type = form.ticket_type;
      input.category_name = form.category_name.trim();
      input.sub_category_name = form.sub_category_name.trim() || null;
      input.first_level_owner_type = form.first_level_owner_type;
      input.default_hr_owner_id = form.default_hr_owner_id;
      form.sla.forEach((_, i) => (input[`l${i + 1}_sla_days`] = slaPatch(i)));
      return input;
    }
    const c = category as HRAdminCategory;
    if (!isGlobal) {
      if (form.ticket_type !== c.ticket_type) input.ticket_type = form.ticket_type;
      if (form.category_name.trim() !== c.category_name) input.category_name = form.category_name.trim();
      if ((form.sub_category_name.trim() || null) !== (c.sub_category_name || null)) input.sub_category_name = form.sub_category_name.trim() || null;
    }
    if (form.first_level_owner_type !== c.first_level_owner_type) input.first_level_owner_type = form.first_level_owner_type;
    if ((form.default_hr_owner_id || null) !== (c.default_hr_owner_id || null)) input.default_hr_owner_id = form.default_hr_owner_id;
    form.sla.forEach((d, i) => {
      const k = `l${i + 1}_sla_days` as const;
      if (Math.abs(Number(d) - Number(c[k] ?? NaN)) > 0.000001 || c[k] === null || c[k] === undefined) input[k] = Number(d);
    });
    return input;
  };

  const run = async (input: HRCategoryInput) => {
    savingRef.current = true;
    setSaving(true);
    try {
      if (isNew) {
        const r = await hrAdminService.createCategory(input);
        onSaved(r.data);
        toast.success(r.message || 'Category added');
      } else {
        const r = await hrAdminService.updateCategory((category as HRAdminCategory).id, input);
        onSaved(r.data, r.replacedId);
        toast.success('Category saved', r.message);
      }
    } catch (err) {
      toast.error(hrErrorMessage(err, isNew ? 'Could not add the category.' : 'Could not save the category.'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const save = () => {
    if (savingRef.current) return;
    if (!valid) {
      toast.warning('Please complete the required fields');
      return;
    }
    const input = buildInput();
    if (!isNew && Object.keys(input).length === 0) {
      toast.info('No changes to save');
      return;
    }
    const slaChanged = Object.keys(input).some((k) => /^l\d+_sla_days$/.test(k));
    if (isNew) {
      run(input);
      return;
    }
    const lines = [
      isGlobal ? "This is a shared default category. Your changes are saved as your organization's own copy; other organizations are not affected." : '',
      slaChanged ? "Open tickets of this category in your organization get their TAT recalculated from when they were raised." : '',
    ].filter(Boolean);
    if (!lines.length) {
      run(input);
      return;
    }
    Alert.alert('Save category?', lines.join('\n\n'), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => run(input) },
    ]);
  };

  const field = [adminStyles.input, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.background }];
  const lockedIdentity = isGlobal;
  const ownerOptions = ['reporting_manager', 'hr', 'director', ...(form.first_level_owner_type === 'specific_user' ? ['specific_user'] : [])];

  if (pickingOwner) {
    return (
      <AppSheet
        visible={visible}
        onClose={() => setPickingOwner(false)}
        title="Default HR owner"
        subtitle="Receives Level 1 when no step assignee is set (HR queries / HR-owned categories)"
        scrollable={false}
        height="85%"
        footer={
          <View style={adminStyles.row}>
            <AdminButton variant="secondary" label="Back" icon="chevron-back" onPress={() => setPickingOwner(false)} style={{ flex: 1 }} />
            {form.default_hr_owner_id ? (
              <AdminButton
                variant="danger"
                label="Clear"
                onPress={() => {
                  set({ default_hr_owner_id: null });
                  setPickingOwner(false);
                }}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
        }
      >
        <PeopleSearchList
          single
          people={ownerPeople}
          keyOf={(p) => p.user_id || p.id}
          selected={form.default_hr_owner_id ? [form.default_hr_owner_id] : []}
          onToggle={(p) => {
            set({ default_hr_owner_id: p.user_id });
            setPickingOwner(false);
          }}
        />
      </AppSheet>
    );
  }

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title={isNew ? 'Add category option' : 'Edit category'}
      subtitle={isNew ? 'Shown in the Raise HR Ticket category list' : isGlobal ? 'Shared default category' : "Your organization's category"}
      height="92%"
      footer={
        <View style={adminStyles.row}>
          {!isNew && !isGlobal && category?.is_active ? (
            <AdminButton variant="danger" icon="eye-off-outline" label="Deactivate" onPress={() => onDeactivate(category as HRAdminCategory)} style={{ flex: 1 }} disabled={saving} />
          ) : null}
          <AdminButton
            label={isNew ? 'Add category' : !isGlobal && category && !category.is_active ? 'Save & keep inactive' : 'Save'}
            icon="checkmark"
            onPress={save}
            loading={saving}
            style={{ flex: 2 }}
          />
        </View>
      }
    >
      <View style={{ gap: 6 }}>
        {isGlobal ? (
          <Banner
            tone="slate"
            icon="globe-outline"
            text="Shared by every organization. You can change its Level 1 owner and TATs for your organization (saved as your own copy). To rename or remove it, add your own category instead."
          />
        ) : null}
        {!isNew && !isGlobal && category && !category.is_active ? (
          <Banner tone="amber" icon="eye-off-outline" text="This category is inactive: employees can't pick it for new tickets." />
        ) : null}

        <FieldLabel text="Classification type" required />
        <View style={{ gap: 6 }}>
          {HR_FLOW_TYPES.map((t) => {
            const on = form.ticket_type === t;
            return (
              <PressableScale
                key={t}
                haptic="select"
                scaleTo={0.99}
                disabled={lockedIdentity}
                onPress={() => changeType(t)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, disabled: lockedIdentity }}
                style={[styles.option, { borderColor: on ? colors.primary : colors.border, backgroundColor: colors.background }]}
              >
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={18} color={on ? colors.primary : colors.textTertiary} />
                <Text style={[styles.optionText, { color: colors.textPrimary }]}>{HR_FLOW_META[t].title}</Text>
              </PressableScale>
            );
          })}
        </View>

        <FieldLabel text="Category name" required />
        <TextInput
          value={form.category_name}
          editable={!lockedIdentity}
          onChangeText={(t) => set({ category_name: t })}
          placeholder="e.g. PF / ESIC Discrepancy, Workload Concern"
          placeholderTextColor={colors.textTertiary}
          style={[field, lockedIdentity && { opacity: 0.6 }]}
          maxLength={120}
          accessibilityLabel="Category name"
        />
        {errors.name ? <Text style={[styles.err, { color: colors.error }]}>{errors.name}</Text> : null}

        <FieldLabel text="Sub-category (optional)" />
        <TextInput
          value={form.sub_category_name}
          editable={!lockedIdentity}
          onChangeText={(t) => set({ sub_category_name: t })}
          placeholder="e.g. Payslip Correction"
          placeholderTextColor={colors.textTertiary}
          style={[field, lockedIdentity && { opacity: 0.6 }]}
          maxLength={120}
          accessibilityLabel="Sub-category"
        />

        <FieldLabel text="Level 1 owner" />
        <View style={{ gap: 6 }}>
          {ownerOptions.map((o) => {
            const on = form.first_level_owner_type === o;
            return (
              <PressableScale
                key={o}
                haptic="select"
                scaleTo={0.99}
                onPress={() => set({ first_level_owner_type: o })}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={[styles.option, { borderColor: on ? colors.primary : colors.border, backgroundColor: colors.background }]}
              >
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={18} color={on ? colors.primary : colors.textTertiary} />
                <Text style={[styles.optionText, { color: colors.textPrimary }]}>{CATEGORY_OWNER_META[o] || o}</Text>
              </PressableScale>
            );
          })}
        </View>
        {errors.owner ? <Text style={[styles.err, { color: colors.error }]}>{errors.owner}</Text> : null}

        <FieldLabel text="Default HR owner (optional)" />
        <PressableScale
          onPress={() => setPickingOwner(true)}
          accessibilityRole="button"
          accessibilityLabel="Choose the default HR owner"
          style={[styles.option, { borderColor: colors.border, backgroundColor: colors.background }]}
        >
          <Ionicons name="person-circle-outline" size={20} color={colors.textSecondary} />
          <Text style={[styles.optionText, { color: ownerName ? colors.textPrimary : colors.textTertiary }]} numberOfLines={1}>
            {ownerName || 'None — first designated HR authority'}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </PressableScale>

        <FieldLabel text="Resolution TAT per level" required />
        <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>
          {form.sla.length} level{form.sla.length === 1 ? '' : 's'} — from the {HR_FLOW_META[form.ticket_type].title} escalation tree. Saving the tree
          overwrites these TATs for your organization's categories of that type.
        </Text>
        <View style={{ gap: 10 }}>
          {form.sla.map((d, i) => (
            <SlaInput
              key={`${form.ticket_type}-${i}`}
              label={`L${i + 1} TAT`}
              days={d}
              onChange={(v) => setForm((f) => (f ? { ...f, sla: f.sla.map((x, j) => (j === i ? v : x)) } : f))}
            />
          ))}
        </View>
        {errors.sla ? <Text style={[styles.err, { color: colors.error }]}>{errors.sla}</Text> : null}
      </View>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, padding: 11 },
  optionText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  err: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
});
