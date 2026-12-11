/**
 * Task Manager UI primitives (themed, light + dark). Used by every screen under app/tasks and components/tasks.
 *
 *   <Badge hue="amber" icon="time-outline" label="Carried from 28 Oct" />
 *   <Segmented value={tab} onChange={setTab} options={[{ id: 'board', label: 'Board', count: 3 }]} />
 *   <TButton label="Save" onPress={save} busy={saving} />
 *   <Field label="Task" value={title} onChangeText={setTitle} maxLength={200} multiline />
 *   <PersonChips people={assignable} selected={ids} onToggle={toggle} />
 */
import React from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  type StyleProp,
  type ViewStyle,
  type TextInputProps,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import { useTaskTheme, type Hue } from './theme';
import { avatarColor, initials } from './format';

type IconName = keyof typeof Ionicons.glyphMap;

// ---------------------------------------------------------------------------------------------------------------

export function Badge({ hue, label, icon, style }: { hue: Hue; label: string; icon?: IconName; style?: StyleProp<ViewStyle> }) {
  const t = useTaskTheme();
  const s = t.hue(hue);
  return (
    <View style={[styles.badge, { backgroundColor: s.bg }, style]}>
      {icon ? <Ionicons name={icon} size={11} color={s.text} /> : null}
      <Text style={[styles.badgeText, { color: s.text }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

export function Avatar({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(name) }]}>
      <Text style={[styles.avatarText, { fontSize: Math.max(8, size * 0.38) }]}>{initials(name)}</Text>
    </View>
  );
}

export function SectionLabel({ children, right, style }: { children: React.ReactNode; right?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTaskTheme();
  return (
    <View style={[styles.sectionRow, style]}>
      <Text style={[styles.sectionLabel, { color: t.colors.textSecondary }]}>{children}</Text>
      {right}
    </View>
  );
}

export function Card({ children, style, tone }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: Hue }) {
  const t = useTaskTheme();
  const s = tone ? t.hue(tone) : null;
  return (
    <View style={[styles.card, { backgroundColor: s ? s.bg : t.colors.surface, borderColor: s ? s.border : t.colors.border }, style]}>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export interface SegOption<T extends string> { id: T; label: string; count?: number; icon?: IconName }

/** A row of tabs / filters. Scrolls sideways when it does not fit. */
export function Segmented<T extends string>({ value, options, onChange, size = 'md', style }: {
  value: T;
  options: ReadonlyArray<SegOption<T>>;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTaskTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={style} contentContainerStyle={[styles.segWrap, { backgroundColor: t.fill }]}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <PressableScale
            key={o.id}
            haptic="select"
            onPress={() => onChange(o.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[
              styles.segItem,
              size === 'sm' && styles.segItemSm,
              on && { backgroundColor: t.colors.surface, borderColor: t.colors.border },
            ]}
          >
            {o.icon ? <Ionicons name={o.icon} size={14} color={on ? t.colors.textPrimary : t.colors.textSecondary} /> : null}
            <Text style={[styles.segText, size === 'sm' && styles.segTextSm, { color: on ? t.colors.textPrimary : t.colors.textSecondary }]}>{o.label}</Text>
            {typeof o.count === 'number' ? (
              <Text style={[styles.segCount, { color: on ? t.accent : t.colors.textTertiary }]}>{o.count}</Text>
            ) : null}
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

/** A selectable pill (quick picks, weekdays, kinds). */
export function Pill({ label, on, onPress, icon, disabled, style }: { label: string; on: boolean; onPress: () => void; icon?: IconName; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const t = useTaskTheme();
  const s = t.hue('indigo');
  return (
    <PressableScale
      haptic="select"
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled }}
      style={[styles.pill, { borderColor: on ? s.border : t.colors.border, backgroundColor: on ? s.bg : 'transparent' }, style]}
    >
      {icon ? <Ionicons name={icon} size={13} color={on ? s.text : t.colors.textSecondary} /> : null}
      {on && !icon ? <Ionicons name="checkmark" size={13} color={s.text} /> : null}
      <Text style={[styles.pillText, { color: on ? s.text : t.colors.textPrimary }]}>{label}</Text>
    </PressableScale>
  );
}

// ---------------------------------------------------------------------------------------------------------------

type ButtonKind = 'primary' | 'secondary' | 'danger' | 'success' | 'ghost';

export function TButton({ label, onPress, kind = 'primary', icon, busy, disabled, style, small, accessibilityLabel }: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const t = useTaskTheme();
  const bg =
    kind === 'primary' ? t.accent
      : kind === 'danger' ? t.danger
        : kind === 'success' ? t.success
          : kind === 'secondary' ? t.colors.surface
            : 'transparent';
  const fg = kind === 'secondary' || kind === 'ghost' ? (kind === 'ghost' ? t.accent : t.colors.textPrimary) : '#FFFFFF';
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={[
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: bg, borderColor: kind === 'secondary' ? t.colors.border : 'transparent' },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Ionicons name={icon} size={small ? 14 : 16} color={fg} /> : null}
      <Text style={[styles.btnText, small && styles.btnTextSmall, { color: fg }]} numberOfLines={1}>{label}</Text>
    </PressableScale>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function Field({ label, hint, error, style, inputStyle, ...props }: TextInputProps & {
  label?: string;
  hint?: string;
  error?: string | null;
  style?: StyleProp<ViewStyle>;
  inputStyle?: TextInputProps['style'];
}) {
  const t = useTaskTheme();
  const count = typeof props.value === 'string' && props.maxLength ? `${props.value.length}/${props.maxLength}` : null;
  return (
    <View style={style}>
      {label ? (
        <View style={styles.fieldHead}>
          <Text style={[styles.sectionLabel, { color: t.colors.textSecondary }]}>{label}</Text>
          {count && props.multiline ? <Text style={[styles.fieldCount, { color: t.colors.textTertiary }]}>{count}</Text> : null}
        </View>
      ) : null}
      <TextInput
        placeholderTextColor={t.colors.textTertiary}
        {...props}
        style={[
          styles.input,
          props.multiline && styles.inputMulti,
          { color: t.colors.textPrimary, backgroundColor: t.inputBg, borderColor: error ? t.danger : t.colors.border },
          inputStyle,
        ]}
      />
      {error ? <Text style={[styles.fieldHint, { color: t.danger }]}>{error}</Text> : hint ? <Text style={[styles.fieldHint, { color: t.colors.textTertiary }]}>{hint}</Text> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export interface PersonOption { userId: string; name: string; isMe?: boolean; sub?: string }

/** People as faces to tap (me first). Multi-select by default; `single` keeps one. */
export function PersonChips({ people, selected, onToggle, meLabel = 'Me' }: {
  people: PersonOption[];
  selected: string[];
  onToggle: (userId: string) => void;
  meLabel?: string;
}) {
  const t = useTaskTheme();
  const s = t.hue('indigo');
  const sorted = [...people].sort((a, b) => Number(!!b.isMe) - Number(!!a.isMe));
  return (
    <View style={styles.wrapRow}>
      {sorted.map((p) => {
        const on = selected.includes(p.userId);
        return (
          <PressableScale
            key={p.userId}
            haptic="select"
            onPress={() => onToggle(p.userId)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={p.isMe ? meLabel : p.name}
            style={[styles.person, { borderColor: on ? s.border : t.colors.border, backgroundColor: on ? s.bg : t.colors.surface }]}
          >
            <Avatar name={p.name} size={24} />
            <View style={{ flexShrink: 1 }}>
              <Text style={[styles.personText, { color: on ? s.text : t.colors.textPrimary }]} numberOfLines={1}>
                {p.isMe ? meLabel : p.name}
              </Text>
              {p.sub ? <Text style={[styles.personSub, { color: t.colors.textTertiary }]} numberOfLines={1}>{p.sub}</Text> : null}
            </View>
            {on ? <Ionicons name="checkmark" size={14} color={s.text} /> : null}
          </PressableScale>
        );
      })}
    </View>
  );
}

/** A small inline message box (info / warning / error). */
export function Notice({ hue = 'indigo', icon = 'information-circle-outline', text, style }: { hue?: Hue; icon?: IconName; text: string; style?: StyleProp<ViewStyle> }) {
  const t = useTaskTheme();
  const s = t.hue(hue);
  return (
    <View style={[styles.notice, { backgroundColor: s.bg, borderColor: s.border }, style]}>
      <Ionicons name={icon} size={16} color={s.text} />
      <Text style={[styles.noticeText, { color: s.text }]}>{text}</Text>
    </View>
  );
}

/** A labelled row inside a details list. */
export function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useTaskTheme();
  return (
    <View style={styles.detailRow}>
      <Text style={[styles.detailLabel, { color: t.colors.textSecondary }]}>{label}</Text>
      <View style={styles.detailValue}>
        {typeof children === 'string' ? <Text style={[styles.detailText, { color: t.colors.textPrimary }]}>{children}</Text> : children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, maxWidth: '100%' },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 11, flexShrink: 1 },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionLabel: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  segWrap: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14 },
  segItem: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: 'transparent', minHeight: 36 },
  segItemSm: { paddingHorizontal: 10, paddingVertical: 6, minHeight: 32 },
  segText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  segTextSm: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  segCount: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7, minHeight: 34 },
  pillText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, minHeight: 46 },
  btnSmall: { minHeight: 36, paddingHorizontal: 12, borderRadius: 10 },
  btnText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  btnTextSmall: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  fieldHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  fieldCount: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 15, minHeight: 46 },
  inputMulti: { minHeight: 76, textAlignVertical: 'top' },
  fieldHint: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginTop: 5 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 999, borderWidth: 1, paddingLeft: 4, paddingRight: 12, paddingVertical: 4, minHeight: 36, maxWidth: '100%' },
  personText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  personSub: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 10 },
  noticeText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 13, lineHeight: 18 },
  detailRow: { flexDirection: 'row', paddingVertical: 7, gap: 12 },
  detailLabel: { width: 112, fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  detailValue: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  detailText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
