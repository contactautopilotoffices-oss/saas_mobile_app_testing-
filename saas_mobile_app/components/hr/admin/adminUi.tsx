/**
 * Small shared pieces for the HR Admin Config screens (light + dark via useTheme / useTone).
 *
 *   <AdminSection title="Designated people" icon="people-outline">…</AdminSection>
 *   <AdminButton label="Save" icon="checkmark" onPress={save} loading={saving} />
 *   <Segmented value={tab} onChange={setTab} options={[{ key: 'tree', label: 'Escalation' }]} />
 *   <Banner tone="amber" icon="warning-outline" text="…" />
 *   <PersonChip person={p} onRemove={() => …} />
 */
import React from 'react';
import { View, Text, StyleSheet, ActivityIndicator, StyleProp, ViewStyle, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import { useTone, type HRTone } from '@/components/hr/hrUi';
import type { HRAdminPerson } from '@/services/hrAdminService';

type IconName = keyof typeof Ionicons.glyphMap;

export function ownerTone(ownerType: string | null | undefined): HRTone {
  switch (ownerType) {
    case 'reporting_manager':
      return 'green';
    case 'hr':
      return 'blue';
    case 'hr_head':
      return 'purple';
    case 'director':
      return 'red';
    case 'super_admin':
      return 'amber';
    default:
      return 'indigo';
  }
}

export function AdminSection({
  title,
  subtitle,
  icon,
  right,
  children,
  style,
}: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  right?: React.ReactNode;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.section, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>
      <View style={styles.sectionHead}>
        {icon ? <Ionicons name={icon} size={18} color={colors.primary} style={{ marginTop: 1 }} /> : null}
        <View style={{ flex: 1 }}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{title}</Text>
          {subtitle ? <Text style={[styles.sectionSub, { color: colors.textSecondary }]}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

export function AdminButton({
  label,
  icon,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  compact,
  style,
  accessibilityLabel,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  const red = useTone('red');
  const bg =
    variant === 'primary' ? colors.primaryFill : variant === 'danger' ? red.bg : variant === 'secondary' ? colors.surfaceElevated : 'transparent';
  const fg = variant === 'primary' ? '#FFFFFF' : variant === 'danger' ? red.fg : colors.primary;
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      style={[
        styles.btn,
        compact && styles.btnCompact,
        { backgroundColor: bg, borderColor: variant === 'secondary' ? colors.border : 'transparent' },
        style,
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={fg} /> : icon ? <Ionicons name={icon} size={compact ? 14 : 16} color={fg} /> : null}
      <Text style={[styles.btnText, compact && styles.btnTextCompact, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </PressableScale>
  );
}

export function Segmented<K extends string>({
  options,
  value,
  onChange,
  scroll,
}: {
  options: { key: K; label: string; icon?: IconName; badge?: string }[];
  value: K;
  onChange: (k: K) => void;
  scroll?: boolean;
}) {
  const { colors } = useTheme();
  const items = options.map((o) => {
    const active = o.key === value;
    return (
      <PressableScale
        key={o.key}
        haptic="select"
        onPress={() => onChange(o.key)}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        style={[
          styles.seg,
          scroll ? styles.segScroll : styles.segFlex,
          { backgroundColor: active ? colors.primaryFill : 'transparent' },
        ]}
      >
        {o.icon ? <Ionicons name={o.icon} size={14} color={active ? '#FFFFFF' : colors.textSecondary} /> : null}
        <Text style={[styles.segText, { color: active ? '#FFFFFF' : colors.textSecondary }]} numberOfLines={1}>
          {o.label}
        </Text>
        {o.badge ? (
          <View style={[styles.segBadge, { backgroundColor: active ? 'rgba(255,255,255,0.25)' : colors.border }]}>
            <Text style={[styles.segBadgeText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>{o.badge}</Text>
          </View>
        ) : null}
      </PressableScale>
    );
  });
  const wrap = [styles.segWrap, { backgroundColor: colors.surface, borderColor: colors.border }];
  if (scroll) {
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[wrap, { flexGrow: 0 }]}>
        {items}
      </ScrollView>
    );
  }
  return <View style={wrap}>{items}</View>;
}

export function Banner({ tone, icon, text, style }: { tone: HRTone; icon: IconName; text: string; style?: StyleProp<ViewStyle> }) {
  const c = useTone(tone);
  return (
    <View style={[styles.banner, { backgroundColor: c.bg }, style]}>
      <Ionicons name={icon} size={16} color={c.fg} style={{ marginTop: 1 }} />
      <Text style={[styles.bannerText, { color: c.fg }]}>{text}</Text>
    </View>
  );
}

export function personSubtitle(p: HRAdminPerson): string {
  return [p.employee_code, p.designation || p.department || p.email].filter(Boolean).join(' · ');
}

export function PersonChip({ person, onRemove, tone = 'indigo' }: { person: HRAdminPerson; onRemove?: () => void; tone?: HRTone }) {
  const c = useTone(person.not_in_org ? 'red' : tone);
  return (
    <View style={[styles.chip, { backgroundColor: c.bg }]}>
      <Ionicons name={person.not_in_org ? 'alert-circle-outline' : 'person-outline'} size={13} color={c.fg} />
      <Text style={[styles.chipText, { color: c.fg }]} numberOfLines={1}>
        {person.full_name}
        {person.employee_code ? ` (${person.employee_code})` : ''}
      </Text>
      {onRemove ? (
        <PressableScale
          onPress={onRemove}
          haptic="select"
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${person.full_name}`}
          style={styles.chipX}
        >
          <Ionicons name="close" size={14} color={c.fg} />
        </PressableScale>
      ) : null}
    </View>
  );
}

export function FieldLabel({ text, required }: { text: string; required?: boolean }) {
  const { colors } = useTheme();
  return (
    <Text style={[styles.label, { color: colors.textPrimary }]}>
      {text}
      {required ? <Text style={{ color: colors.error }}> *</Text> : null}
    </Text>
  );
}

export const adminStyles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  textarea: { minHeight: 84, textAlignVertical: 'top' },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});

const styles = StyleSheet.create({
  section: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 12 },
  sectionHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  sectionSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17, marginTop: 2 },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
  },
  btnCompact: { minHeight: 36, paddingHorizontal: 12, borderRadius: 10 },
  btnText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  btnTextCompact: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  segWrap: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, padding: 3, gap: 3 },
  seg: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 38, borderRadius: 9 },
  segFlex: { flex: 1, paddingHorizontal: 6 },
  segScroll: { paddingHorizontal: 12 },
  segText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  segBadge: { borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 },
  segBadgeText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  banner: { flexDirection: 'row', gap: 8, padding: 12, borderRadius: 12 },
  bannerText: { flex: 1, fontFamily: 'Urbanist-Medium', fontSize: 13, lineHeight: 18 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: 16,
    maxWidth: '100%',
  },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, flexShrink: 1 },
  chipX: { padding: 2 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginTop: 6 },
});
