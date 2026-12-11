// @ts-nocheck
import React from 'react';
import { Stack } from 'expo-router';
import { useTheme } from '@/context';

// Background follows the IN-APP theme (ThemeContext), like the root StatusBar —
// not the OS colour scheme (app.json forces dark; the OS may be light).
export default function AuthLayout() {
  const { colors: theme } = useTheme();

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        contentStyle: { backgroundColor: theme.background },
      }}
    >
      <Stack.Screen name="login" options={{ animation: 'fade' }} />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="reset-password/index" options={{ headerShown: false }} />
      <Stack.Screen name="property-selection" />
      <Stack.Screen name="waiting-approval" options={{ animation: 'fade', gestureEnabled: false }} />
    </Stack>
  );
}
