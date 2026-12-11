/**
 * Small shared pieces for the Petty Cash screens, drawn in the light Ops design (Figma 07 Petty cash,
 * tokens from components/ops/theme.ts). Every petty-cash route renders inside LightThemeScope, so these
 * use the Ops palette directly.
 *
 *   <StatusPill status="paid" />                         status dot + label (Figma 02 "o Pending approval")
 *   <PcField label="Amount (₹)" value={v} onChangeText={setV} keyboardType="decimal-pad" />
 *   <ChipRow options={['Cash','UPI']} value={mode} onChange={setMode} />   navy pill when chosen (Figma 03/04)
 *   <PcButton label="Confirm" onPress={...} tone="primary" busy={saving} />
 *   <PcCard>…</PcCard>                                   white 20px card with soft shadow
 *   <PcKicker>PAYMENT MODE</PcKicker>                    uppercase section label (Figma 03 "DEPARTMENT")
 *   <PcFieldGroup><PcInlineField …/><PcInlineField …/></PcFieldGroup>   label-over-value rows in one card (Figma 03/04)
 */
import React from 'react';
import { View, Text, TextInput, StyleSheet, ActivityIndicator, Pressable, type TextInputProps, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import { OC, OF, OR, shadowCard } from '@/components/ops/theme';
import { PC_STATUS_META } from '@/services/pettyCashService';
import { useDatePick } from '@/components/ops/Select';

export function StatusPill({ status, label }: { status: string; label?: string }) {
  const meta = PC_STATUS_META[status] || { label: status, color: '#6B7280', bg: 'rgba(107,114,128,0.15)' };
  return (
    <View style={[styles.pill, { backgroundColor: meta.bg }]}>
      <View style={[styles.pillDot, { borderColor: meta.color }]} />
      <Text style={[styles.pillText, { color: meta.color }]} numberOfLines={1}>
        {label || meta.label}
      </Text>
    </View>
  );
}

export function PcCard({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function PcKicker({ children, style }: { children: React.ReactNode; style?: StyleProp<any> }) {
  return <Text style={[styles.kicker, style]}>{children}</Text>;
}

export function PcLabel({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <Text style={styles.label}>
      {children}
      {required ? <Text style={{ color: OC.error }}> *</Text> : null}
    </Text>
  );
}

export function PcField({ label, required, hint, style, date, ...input }: TextInputProps & { label: string; required?: boolean; hint?: string; /** Tap to pick a date (stores YYYY-MM-DD) instead of typing. */ date?: { min?: string; max?: string } }) {
  if (date) return <PcDateBox label={label} required={required} hint={hint} value={String(input.value ?? '')} onChange={(v) => input.onChangeText?.(v)} min={date.min} max={date.max} disabled={input.editable === false} />;
  return (
    <View style={styles.fieldWrap}>
      <PcLabel required={required}>{label}</PcLabel>
      <TextInput
        placeholderTextColor={OC.textSoft}
        {...input}
        style={[styles.input, input.multiline ? { minHeight: 76, textAlignVertical: 'top' } : null, style]}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** White card holding label-over-value rows separated by hairlines (Figma 03 Property/Purpose, 04 Date/Vendor/Category). */
export function PcFieldGroup({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const kids = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.group, style]}>
      {kids.map((k, i) => (
        <View key={i} style={i > 0 ? styles.groupSep : null}>
          {k}
        </View>
      ))}
    </View>
  );
}

/** A borderless input row inside PcFieldGroup: small grey label, large value. */
export function PcInlineField({
  label,
  required,
  hint,
  error,
  style,
  date,
  ...input
}: TextInputProps & { label: string; required?: boolean; hint?: string; error?: boolean; /** Tap to pick a date (stores YYYY-MM-DD) instead of typing. */ date?: { min?: string; max?: string } }) {
  if (date) return <PcDateInline label={label} required={required} hint={hint} error={error} value={String(input.value ?? '')} onChange={(v) => input.onChangeText?.(v)} min={date.min} max={date.max} />;
  return (
    <View style={styles.inlineWrap}>
      <Text style={[styles.inlineLabel, error && { color: OC.errorText }]}>
        {label}
        {required ? <Text style={{ color: OC.error }}> *</Text> : null}
      </Text>
      <TextInput
        placeholderTextColor={OC.textSoft}
        {...input}
        style={[styles.inlineInput, input.multiline ? { minHeight: 44, textAlignVertical: 'top' } : null, style]}
      />
      {hint ? <Text style={[styles.hint, { marginTop: 2 }, error && { color: OC.errorText }]}>{hint}</Text> : null}
    </View>
  );
}

/** A tappable label-over-value row inside PcFieldGroup (opens a picker). */
export function PcPickRow({ label, value, placeholder, onPress, required, disabled }: { label: string; value?: string; placeholder?: string; onPress?: () => void; required?: boolean; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled || !onPress} style={styles.inlineWrap} accessibilityRole="button" accessibilityLabel={`${label}: ${value || placeholder || ''}`}>
      <Text style={styles.inlineLabel}>
        {label}
        {required ? <Text style={{ color: OC.error }}> *</Text> : null}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[styles.inlineValue, !value && { color: OC.textSoft }]} numberOfLines={1}>
          {value || placeholder || '—'}
        </Text>
        {onPress && !disabled ? <Ionicons name="chevron-down" size={18} color={OC.textSoft} /> : null}
      </View>
    </Pressable>
  );
}

export function ChipRow<T extends string>({
  options,
  value,
  onChange,
  labels,
  disabled,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labels?: Partial<Record<T, string>>;
  disabled?: boolean;
}) {
  return (
    <View style={styles.chipRow}>
      {options.map((opt) => {
        const active = opt === value;
        return (
          <PressableScale
            key={opt}
            haptic="select"
            disabled={disabled}
            onPress={() => onChange(opt)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={[styles.chip, active ? styles.chipOn : styles.chipOff]}
          >
            <Text style={[styles.chipText, { color: active ? '#FFFFFF' : OC.text }]}>{labels?.[opt] || opt}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

type Tone = 'primary' | 'secondary' | 'danger' | 'warning';

export function PcButton({
  label,
  onPress,
  tone = 'primary',
  disabled,
  busy,
  icon,
  style,
  compact,
}: {
  label: string;
  onPress: () => void;
  tone?: Tone;
  disabled?: boolean;
  busy?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}) {
  const filled = tone === 'primary';
  const fg = filled ? '#FFFFFF' : tone === 'danger' ? OC.errorText : tone === 'warning' ? OC.warningText : OC.text;
  const bg = filled ? OC.navy : tone === 'danger' ? '#FDECEC' : tone === 'warning' ? '#FEF6E4' : '#EEF2F4';
  return (
    <PressableScale
      haptic="tap"
      disabled={disabled || busy}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.button, compact && styles.buttonCompact, { backgroundColor: bg, opacity: disabled ? 0.45 : 1 }, style]}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Ionicons name={icon} size={compact ? 15 : 17} color={fg} /> : null}
      <Text style={[styles.buttonText, compact && { fontSize: 13 }, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </PressableScale>
  );
}

export function PcNotice({ text, tone = 'info' }: { text: string; tone?: 'info' | 'warning' | 'error' | 'success' }) {
  const c =
    tone === 'error'
      ? { fg: OC.errorText, bg: '#FDECEC', icon: 'alert-circle' }
      : tone === 'warning'
        ? { fg: OC.warningText, bg: '#FEF6E4', icon: 'warning' }
        : tone === 'success'
          ? { fg: OC.successText, bg: '#E7F8F1', icon: 'checkmark-circle' }
          : { fg: OC.primaryDark, bg: '#EEF2F4', icon: 'information-circle' };
  return (
    <View style={[styles.notice, { backgroundColor: c.bg }]} accessibilityRole={tone === 'error' ? 'alert' : undefined}>
      <Ionicons name={c.icon as any} size={17} color={c.fg} />
      <Text style={[styles.noticeText, { color: OC.text }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: OR.pill, alignSelf: 'flex-start', maxWidth: 210 },
  pillDot: { width: 8, height: 8, borderRadius: 4, borderWidth: 2 },
  pillText: { fontFamily: OF.display, fontSize: 12 },
  card: { backgroundColor: OC.card, borderRadius: OR.xl, padding: 16, marginBottom: 12, ...shadowCard },
  kicker: { fontFamily: OF.display, fontSize: 12, letterSpacing: 1.2, color: '#8A9BB0', textTransform: 'uppercase', marginBottom: 10 },
  label: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginBottom: 6 },
  fieldWrap: { marginBottom: 12 },
  input: { borderWidth: 1, borderColor: OC.border, backgroundColor: OC.card, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 11, fontFamily: OF.body, fontSize: 15, color: OC.text },
  hint: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 4 },
  group: { backgroundColor: OC.card, borderRadius: OR.xl, paddingHorizontal: 16, marginBottom: 14, ...shadowCard },
  groupSep: { borderTopWidth: 1, borderTopColor: OC.hairline },
  inlineWrap: { paddingVertical: 12 },
  inlineLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  inlineInput: { fontFamily: OF.display, fontSize: 16, color: OC.text, paddingVertical: 4, paddingHorizontal: 0 },
  inlineValue: { flex: 1, fontFamily: OF.display, fontSize: 16, color: OC.text, paddingVertical: 4 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderRadius: OR.pill, paddingHorizontal: 16, height: 40, justifyContent: 'center' },
  chipOn: { backgroundColor: OC.navy },
  chipOff: { backgroundColor: OC.card, borderWidth: 1, borderColor: OC.border },
  chipText: { fontFamily: OF.display, fontSize: 14 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 18, paddingHorizontal: 16, minHeight: 52 },
  buttonCompact: { minHeight: 38, paddingHorizontal: 12, borderRadius: 12 },
  buttonText: { fontFamily: OF.display, fontSize: 15 },
  notice: { flexDirection: 'row', gap: 8, borderRadius: 16, padding: 12, marginBottom: 12, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontFamily: OF.body, fontSize: 13, lineHeight: 18 },
});

/* Date rows: owner 2026-11-21 "check where dropdowns / pickers are needed" — never type YYYY-MM-DD. */
function PcDateInline({ label, required, hint, error, value, onChange, min, max }: { label: string; required?: boolean; hint?: string; error?: boolean; value: string; onChange: (v: string) => void; min?: string; max?: string }) {
  const pick = useDatePick({ value, onChange, minDate: min, maxDate: max });
  return (
    <Pressable onPress={pick.show} style={styles.inlineWrap} accessibilityRole="button" accessibilityLabel={`${label}: ${pick.nice || 'pick a date'}`}>
      <Text style={[styles.inlineLabel, error && { color: OC.errorText }]}>
        {label}
        {required ? <Text style={{ color: OC.error }}> *</Text> : null}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[styles.inlineInput, { flex: 1 }, !value && { color: OC.textSoft }]} numberOfLines={1}>
          {pick.nice || value || 'Pick a date'}
        </Text>
        <Ionicons name="calendar-outline" size={18} color={OC.navy} />
      </View>
      {hint ? <Text style={[styles.hint, { marginTop: 2 }, error && { color: OC.errorText }]}>{hint}</Text> : null}
      {pick.element}
    </Pressable>
  );
}

function PcDateBox({ label, required, hint, value, onChange, min, max, disabled }: { label: string; required?: boolean; hint?: string; value: string; onChange: (v: string) => void; min?: string; max?: string; disabled?: boolean }) {
  const pick = useDatePick({ value, onChange, minDate: min, maxDate: max });
  return (
    <View style={styles.fieldWrap}>
      <PcLabel required={required}>{label}</PcLabel>
      <Pressable onPress={pick.show} disabled={disabled} style={[styles.input, { flexDirection: 'row', alignItems: 'center', gap: 8, opacity: disabled ? 0.6 : 1 }]} accessibilityRole="button" accessibilityLabel={`${label}: ${pick.nice || 'pick a date'}`}>
        <Ionicons name="calendar-outline" size={17} color={OC.navy} />
        <Text style={{ flex: 1, fontFamily: OF.body, fontSize: 15, color: value ? OC.text : OC.textSoft }} numberOfLines={1}>
          {pick.nice || value || 'Pick a date'}
        </Text>
      </Pressable>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {pick.element}
    </View>
  );
}
