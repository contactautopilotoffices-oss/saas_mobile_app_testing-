/**
 * Edit one escalation level (web HREscalationTreeVisualizer "Edit Level N Properties"): title, owner display name,
 * owner routing type, resolution TAT (value + unit, or a custom text), description, escalation trigger.
 *
 *   <LevelEditSheet visible={!!edit} level={edit?.level} flow="grievance" onClose={…} onApply={(lvl) => …} />
 */
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import type { HRTicketType } from '@/services/hrService';
import {
  OWNER_TYPES,
  OWNER_TYPE_META,
  formatTatText,
  parseTatText,
  tatTextToDays,
  formatSlaDays,
  type HRFlowLevel,
  type HROwnerType,
  type TatUnit,
} from '@/services/hrAdminService';
import { AdminButton, Banner, FieldLabel, adminStyles } from './adminUi';

const UNITS: { key: TatUnit; label: string }[] = [
  { key: 'days', label: 'Working days' },
  { key: 'hours', label: 'Hours' },
  { key: 'mins', label: 'Minutes' },
];

export default function LevelEditSheet({
  visible,
  level,
  flow,
  onClose,
  onApply,
}: {
  visible: boolean;
  level: HRFlowLevel | null | undefined;
  flow: HRTicketType;
  onClose: () => void;
  onApply: (level: HRFlowLevel) => void;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<HRFlowLevel | null>(level || null);
  const [valText, setValText] = useState('');

  useEffect(() => {
    if (visible && level) {
      setDraft(level);
      setValText(String(parseTatText(level.slaText).val));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!draft) return <AppSheet visible={false} onClose={onClose} />;

  const set = (patch: Partial<HRFlowLevel>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const tat = parseTatText(draft.slaText);
  const confOrAnon = flow === 'confidential_feedback' || flow === 'anonymous_feedback';
  const ownerOptions = OWNER_TYPES.filter((t) => !(confOrAnon && t === 'reporting_manager' && draft.ownerType !== t));
  const days = tatTextToDays(draft.slaText, NaN);
  const field = [adminStyles.input, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.background }];

  const errors = {
    title: !draft.title.trim() ? 'Enter a title' : '',
    sla: !draft.slaText.trim() ? 'Enter a TAT' : '',
  };
  const valid = !errors.title && !errors.sla;

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title={`Edit Level ${draft.level}`}
      subtitle="Changes apply when you save the escalation tree"
      height="90%"
      footer={
        <View style={adminStyles.row}>
          <AdminButton variant="secondary" label="Cancel" onPress={onClose} style={{ flex: 1 }} />
          <AdminButton
            label="Apply"
            icon="checkmark"
            disabled={!valid}
            onPress={() =>
              onApply({
                ...draft,
                title: draft.title.trim(),
                ownerRole: draft.ownerRole.trim() || OWNER_TYPE_META[draft.ownerType as HROwnerType]?.short || 'Escalation Owner',
                slaText: draft.slaText.trim(),
              })
            }
            style={{ flex: 2 }}
          />
        </View>
      }
    >
      <View style={{ gap: 6 }}>
        <FieldLabel text="Level title" required />
        <TextInput
          value={draft.title}
          onChangeText={(t) => set({ title: t })}
          placeholder={`Level ${draft.level}: …`}
          placeholderTextColor={colors.textTertiary}
          style={field}
          maxLength={120}
          accessibilityLabel="Level title"
        />
        {errors.title ? <Text style={[styles.err, { color: colors.error }]}>{errors.title}</Text> : null}

        <FieldLabel text="Owner role display name" />
        <TextInput
          value={draft.ownerRole}
          onChangeText={(t) => set({ ownerRole: t })}
          placeholder="e.g. HR Department"
          placeholderTextColor={colors.textTertiary}
          style={field}
          maxLength={120}
          accessibilityLabel="Owner role display name"
        />

        <FieldLabel text="Owner routing type" />
        <View style={{ gap: 6 }}>
          {ownerOptions.map((t) => {
            const on = draft.ownerType === t;
            return (
              <PressableScale
                key={t}
                haptic="select"
                scaleTo={0.99}
                onPress={() => set({ ownerType: t })}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={[styles.option, { borderColor: on ? colors.primary : colors.border, backgroundColor: colors.background }]}
              >
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={18} color={on ? colors.primary : colors.textTertiary} />
                <Ionicons name={OWNER_TYPE_META[t].icon as keyof typeof Ionicons.glyphMap} size={16} color={colors.textSecondary} />
                <Text style={[styles.optionText, { color: colors.textPrimary }]}>{OWNER_TYPE_META[t].label}</Text>
              </PressableScale>
            );
          })}
        </View>
        {confOrAnon && draft.ownerType === 'reporting_manager' ? (
          <Banner
            tone="amber"
            icon="warning-outline"
            text="Confidential and anonymous tickets bypass the reporting manager, so this level will have no owner unless you pick people for it."
          />
        ) : null}

        <FieldLabel text="Resolution TAT" required />
        <View style={adminStyles.row}>
          <TextInput
            value={valText}
            onChangeText={(t) => {
              setValText(t);
              const n = parseFloat(t);
              if (!Number.isNaN(n) && n > 0) set({ slaText: formatTatText(n, tat.unit) });
            }}
            keyboardType="decimal-pad"
            style={[field, { width: 84, textAlign: 'center' }]}
            accessibilityLabel="TAT value"
          />
          <View style={[styles.units, { borderColor: colors.border }]}>
            {UNITS.map((u) => {
              const on = tat.unit === u.key;
              return (
                <PressableScale
                  key={u.key}
                  haptic="select"
                  onPress={() => set({ slaText: formatTatText(tat.val, u.key) })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[styles.unit, { backgroundColor: on ? colors.primaryFill : 'transparent' }]}
                >
                  <Text style={[styles.unitText, { color: on ? '#FFFFFF' : colors.textSecondary }]} numberOfLines={1}>
                    {u.label}
                  </Text>
                </PressableScale>
              );
            })}
          </View>
        </View>
        <TextInput
          value={draft.slaText}
          onChangeText={(t) => {
            set({ slaText: t });
            setValText(String(parseTatText(t).val));
          }}
          placeholder="Formatted TAT text, e.g. Day 2 - Day 5"
          placeholderTextColor={colors.textTertiary}
          style={field}
          maxLength={60}
          accessibilityLabel="TAT text"
        />
        <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>
          {Number.isNaN(days)
            ? "This text can't be read as a duration — categories of this type keep a default TAT for this level."
            : `Categories of this type get a Level ${draft.level} TAT of ${formatSlaDays(days)} when you save.`}
        </Text>
        {errors.sla ? <Text style={[styles.err, { color: colors.error }]}>{errors.sla}</Text> : null}

        <FieldLabel text="Description & governance" />
        <TextInput
          value={draft.description || ''}
          onChangeText={(t) => set({ description: t })}
          placeholder="Responsibilities for this level…"
          placeholderTextColor={colors.textTertiary}
          style={[field, adminStyles.textarea]}
          multiline
          maxLength={1000}
          accessibilityLabel="Description"
        />

        <FieldLabel text="Escalation trigger" />
        <TextInput
          value={draft.escalationTrigger || ''}
          onChangeText={(t) => set({ escalationTrigger: t })}
          placeholder="e.g. If unresolved after 3 Working Days"
          placeholderTextColor={colors.textTertiary}
          style={field}
          maxLength={300}
          accessibilityLabel="Escalation trigger"
        />
      </View>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, padding: 11 },
  optionText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  units: { flex: 1, flexDirection: 'row', borderWidth: 1, borderRadius: 10, padding: 3, gap: 3 },
  unit: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 38, borderRadius: 8, paddingHorizontal: 4 },
  unitText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  err: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
});
