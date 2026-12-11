/**
 * AppearanceSetting — Dark / Light / System segmented control.
 * The choice applies instantly via ThemeContext.setPreference and is saved on the device.
 *
 *   <AppearanceSetting />
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, type ThemePreference } from '@/context/ThemeContext';
import * as haptics from '@/lib/haptics';

const OPTIONS: { key: ThemePreference; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'dark', label: 'Dark', icon: 'moon-outline' },
  { key: 'light', label: 'Light', icon: 'sunny-outline' },
  { key: 'system', label: 'System', icon: 'phone-portrait-outline' },
];

export default function AppearanceSetting() {
  const { colors, isDark, preference, setPreference } = useTheme();

  const onSelect = (key: ThemePreference) => {
    if (key === preference) return;
    haptics.select();
    setPreference(key);
  };

  return (
    <View>
      <View style={styles.titleRow}>
        <View style={styles.iconWrap}>
          <Ionicons name="contrast-outline" size={18} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Theme</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {preference === 'system' ? 'Follows your phone setting' : `Always ${preference}`}
          </Text>
        </View>
      </View>

      <View
        accessibilityRole="radiogroup"
        style={[
          styles.track,
          {
            backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
            borderColor: colors.border,
          },
        ]}
      >
        {OPTIONS.map((opt) => {
          const selected = preference === opt.key;
          return (
            <Pressable
              key={opt.key}
              onPress={() => onSelect(opt.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`${opt.label} theme`}
              style={[styles.segment, selected && { backgroundColor: colors.primaryFill }]}
            >
              <Ionicons name={opt.icon} size={15} color={selected ? '#FFFFFF' : colors.textSecondary} />
              <Text style={[styles.segmentText, { color: selected ? '#FFFFFF' : colors.textSecondary }]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(112,143,150,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 11, fontFamily: 'Urbanist-Regular', marginTop: 1, textTransform: 'none' },
  track: { flexDirection: 'row', borderRadius: 12, borderWidth: 1, padding: 3, gap: 3 },
  segment: {
    flex: 1,
    minHeight: 40,
    borderRadius: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  segmentText: { fontSize: 13, fontFamily: 'Urbanist-Bold' },
});
