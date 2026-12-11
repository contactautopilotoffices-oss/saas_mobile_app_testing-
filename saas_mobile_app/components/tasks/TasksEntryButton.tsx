/**
 * "Open Tasks" button for screens outside a property (no-property landing, property selection) so HR / Tech users
 * with task access can still reach the Task Manager. Renders nothing unless GET /me says the user has a profile.
 *
 *   <TasksEntryButton />
 */
import React from 'react';
import { Text, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import PressableScale from '@/components/ui/PressableScale';
import { useTaskTheme } from './theme';
import { useTaskAccess } from './useTaskManager';

export default function TasksEntryButton({ style }: { style?: StyleProp<ViewStyle> }) {
  const t = useTaskTheme();
  const router = useRouter();
  const access = useTaskAccess();
  if (!access.data?.hasProfile) return null;
  return (
    <PressableScale
      onPress={() => router.push('/tasks' as never)}
      accessibilityRole="button"
      accessibilityLabel="Open Tasks"
      style={[styles.btn, { backgroundColor: t.hue('indigo').bg, borderColor: t.hue('indigo').border }, style]}
    >
      <Ionicons name="checkbox-outline" size={18} color={t.hue('indigo').text} />
      <Text style={[styles.text, { color: t.hue('indigo').text }]}>Open Tasks</Text>
    </PressableScale>
  );
}

/** True when the Tasks menu item should show (GET /me: the user has an employee profile). */
export function useShowTasksEntry(): boolean {
  const access = useTaskAccess();
  return !!access.data?.hasProfile;
}

const styles = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 12, minHeight: 46, paddingHorizontal: 16 },
  text: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
