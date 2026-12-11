/**
 * Ops Super Admin drill-down stack (Figma 02_07 – 02_22). Org-wide screens opened from the Ops home
 * (components/ops/OpsShell); each keeps the Ops bottom nav with Home active.
 */
import React from 'react';
import { Redirect, Stack } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { OC } from '@/components/ops/theme';
import { LightThemeScope } from '@/context/ThemeContext';
import { LoginRedirect } from '@/lib/goToLogin';

const screenOptions = {
  headerShown: false,
  animation: 'slide_from_right' as const,
  gestureEnabled: true,
  contentStyle: { backgroundColor: OC.bg },
};

export default function OpsLayout() {
  const { user, isLoading } = useAuth();
  if (!isLoading && !user) return <LoginRedirect />;
  // Ops design is light-only; shared components inside (HR discussion, sheets) read useTheme().
  return (
    <LightThemeScope>
      <Stack id={undefined} screenOptions={screenOptions} />
    </LightThemeScope>
  );
}
