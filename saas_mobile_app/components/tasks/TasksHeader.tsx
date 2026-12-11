/**
 * Header for the Task Manager screens: back, title + subtitle, optional right action. Pads the status bar.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import IconButton from '@/components/ui/IconButton';
import { useTaskTheme } from './theme';

export default function TasksHeader({ title, subtitle, right }: { title: string; subtitle?: string | null; right?: React.ReactNode }) {
  const t = useTaskTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/' as never);
  };
  return (
    <View style={[styles.wrap, { paddingTop: insets.top + 6, backgroundColor: t.colors.background, borderBottomColor: t.colors.border }]}>
      <IconButton icon="chevron-back" accessibilityLabel="Back" onPress={back} size={24} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.title, { color: t.colors.textPrimary }]} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={[styles.sub, { color: t.colors.textSecondary }]} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  sub: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginTop: 1 },
});
