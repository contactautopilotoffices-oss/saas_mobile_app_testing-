import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';

/** Plain back + title header for the secondary diesel screens (register, scan, org summary). */
export default function DieselScreenHeader({
  title, subtitle, colors, right,
}: { title: string; subtitle?: string; colors: typeof Colors.light; right?: React.ReactNode }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: Math.max(insets.top, 16), borderBottomColor: colors.border }]}>
      <IconButton accessibilityLabel="Back" onPress={() => router.back()} style={[styles.back, { borderColor: colors.border }]}>
        <ArrowLeft size={20} color={colors.text} />
      </IconButton>
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1 },
  back: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  subtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
});
