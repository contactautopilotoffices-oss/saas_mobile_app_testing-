/**
 * Task Manager stack (org-wide; works with or without a property open). Same slide animation as the property layout.
 */
import React, { useMemo } from 'react';
import { Redirect, Stack } from 'expo-router';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import OrgDrawerHost from '@/components/hr/nav/OrgDrawerHost';
import { LoginRedirect } from '@/lib/goToLogin';

export default function TasksLayout() {
  const { colors } = useTheme();
  const { user, isLoading } = useAuth();

  const screenOptions = useMemo(
    () => ({
      headerShown: false,
      animation: 'slide_from_right' as const,
      gestureEnabled: true,
      fullScreenGestureEnabled: false,
      contentStyle: { backgroundColor: colors.background },
    }),
    [colors.background],
  );

  if (!isLoading && !user) return <LoginRedirect />;

  // Org navigation drawer; its floating menu button shows only for HR org roles (components/hr/nav/OrgDrawerHost).
  return (
    <OrgDrawerHost>
      <Stack id={undefined} screenOptions={screenOptions} />
    </OrgDrawerHost>
  );
}
