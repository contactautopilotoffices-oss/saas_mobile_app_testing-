import { Stack } from 'expo-router';
import { useTheme } from '@/context';

export default function AssetsLayout() {
  const { colors } = useTheme();

  return (
    <Stack
      id={undefined}
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="new" options={{ presentation: 'modal' }} />
      <Stack.Screen name="[id]" />
      <Stack.Screen name="log-work" options={{ presentation: 'modal' }} />
      <Stack.Screen name="import" options={{ presentation: 'modal' }} />
      <Stack.Screen name="categories" />
      <Stack.Screen name="reports" />
    </Stack>
  );
}
