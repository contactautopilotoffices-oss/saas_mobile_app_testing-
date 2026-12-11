import { Stack } from 'expo-router';
import { OC } from '@/components/ops/theme';

/** Petty cash screens use the light Ops design (Figma 07), so the stack background is the Ops canvas. */
export default function PettyCashLayout() {
  return (
    <Stack
      id={undefined}
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: OC.bg },
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="new" options={{ presentation: 'modal' }} />
      <Stack.Screen name="[id]" />
      <Stack.Screen name="record-expense" options={{ presentation: 'modal' }} />
    </Stack>
  );
}
