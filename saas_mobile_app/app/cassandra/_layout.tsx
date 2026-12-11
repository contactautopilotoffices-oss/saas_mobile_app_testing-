// @ts-nocheck
import { Stack } from 'expo-router';
import { useTheme } from '@/context/ThemeContext';

export default function CassandraLayout() {
  const { isDark } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: isDark ? '#0a0a0f' : '#F8FAFC' },
        animation: 'slide_from_right',
      }}
    />
  );
}
