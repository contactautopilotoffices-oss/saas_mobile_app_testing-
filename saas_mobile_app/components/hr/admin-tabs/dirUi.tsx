/**
 * Small shared pieces for the HR Directory / Org Tree screens: screen header, search bar, filter chip,
 * stat tile, labelled text field. Theme colours only (light + dark).
 *
 *   <DirHeader title="Employee Directory" right={<HeaderButton icon="add" label="Add" onPress={add} />} />
 *   <DirSearch value={q} onChangeText={setQ} placeholder="Search…" />
 *   <DirChip label="All" active onPress={() => {}} />
 *   <StatTile label="Linked" value={12} tone="green" />
 *   <Field label="First name" required value={v} onChangeText={setV} />
 */
import React from 'react';
import { View, Text, TextInput, StyleSheet, StyleProp, ViewStyle, TextInputProps } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import IconButton from '@/components/ui/IconButton';
import PressableScale from '@/components/ui/PressableScale';
import { useTone, type HRTone } from '@/components/hr/hrUi';
import HRHeaderMenuButton, { hrBackOrHome } from '@/components/hr/HRHeaderMenuButton';

/** Screen header: Back (falls back to /hr with no history), title, optional right content, then the drawer menu button. */
export function DirHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: React.ReactNode }) {
  const { colors } = useTheme();
  const router = useRouter();
  return (
    <View style={[styles.header, { borderBottomColor: colors.border }]}>
      <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={() => hrBackOrHome(router)} color={colors.textPrimary} />
      <View style={{ flex: 1, marginLeft: 4 }}>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.headerSub, { color: colors.textSecondary }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
      <HRHeaderMenuButton />
    </View>
  );
}

export function HeaderButton({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.headerBtn, { backgroundColor: colors.primaryFill }]}
    >
      <Ionicons name={icon} size={18} color="#FFFFFF" />
      <Text style={styles.headerBtnText}>{label}</Text>
    </PressableScale>
  );
}

export function DirSearch({
  value,
  onChangeText,
  placeholder,
  style,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>
      <Ionicons name="search" size={18} color={colors.textTertiary} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        style={[styles.searchInput, { color: colors.textPrimary }]}
        accessibilityLabel={placeholder}
        autoCorrect={false}
        autoCapitalize="none"
      />
      {value ? (
        <IconButton icon="close-circle" size={18} color={colors.textTertiary} accessibilityLabel="Clear search" onPress={() => onChangeText('')} />
      ) : null}
    </View>
  );
}

export function DirChip({ label, active, onPress, icon }: { label: string; active: boolean; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      haptic="select"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[
        styles.chip,
        { borderColor: active ? colors.primaryFill : colors.border, backgroundColor: active ? colors.primaryFill : 'transparent' },
      ]}
    >
      {icon ? <Ionicons name={icon} size={13} color={active ? '#FFFFFF' : colors.textSecondary} /> : null}
      <Text style={[styles.chipText, { color: active ? '#FFFFFF' : colors.textSecondary }]} numberOfLines={1}>
        {label}
      </Text>
    </PressableScale>
  );
}

export function StatTile({ label, value, tone }: { label: string; value: number | string; tone: HRTone }) {
  const c = useTone(tone);
  return (
    <View style={[styles.stat, { backgroundColor: c.bg }]}>
      <Text style={[styles.statValue, { color: c.fg }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: c.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function Field({ label, required, hint, style, ...input }: TextInputProps & { label: string; required?: boolean; hint?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
        {label}
        {required ? <Text style={{ color: colors.error }}> *</Text> : null}
      </Text>
      <TextInput
        placeholderTextColor={colors.textTertiary}
        accessibilityLabel={label}
        {...input}
        style={[styles.fieldInput, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }, style]}
      />
      {hint ? <Text style={[styles.hint, { color: colors.textTertiary }]}>{hint}</Text> : null}
    </View>
  );
}

export function InfoRow({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value?: string | null }) {
  const { colors } = useTheme();
  return (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={16} color={colors.primary} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.infoLabel, { color: colors.textTertiary }]}>{label}</Text>
        <Text style={[styles.infoValue, { color: colors.textPrimary }]} selectable>
          {value || 'N/A'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  headerSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  headerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    marginRight: 8,
  },
  headerBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    paddingLeft: 12,
    paddingRight: 2,
    borderRadius: 10,
    borderWidth: 1,
    height: 44,
  },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    maxWidth: 220,
  },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  stat: { flex: 1, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center' },
  statValue: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  statLabel: { fontFamily: 'Urbanist-Bold', fontSize: 11, marginTop: 2 },
  fieldLabel: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  fieldInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  infoRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  infoLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  infoValue: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, marginTop: 1 },
});
