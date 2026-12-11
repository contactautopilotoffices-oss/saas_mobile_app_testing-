import React, { useMemo } from 'react';
import { Redirect, Stack } from 'expo-router';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import OrgDrawerHost from '@/components/hr/nav/OrgDrawerHost';
import { setActiveHrOrgId } from '@/services/hrService';
import { LoginRedirect } from '@/lib/goToLogin';

export default function HRLayout() {
  const { colors } = useTheme();
  const { user, isLoading, membership } = useAuth();
  // Every HR request carries this org (services/hrService setActiveHrOrgId). Set during render, not in an effect,
  // so it is in place before the child screens' first queries fire (child effects run before the parent's).
  setActiveHrOrgId(user ? membership?.org_id : null);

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

  // Navigation drawer + menu button on menu-level screens (components/hr/nav/OrgDrawerHost).
  return (
    <OrgDrawerHost>
      <Stack id={undefined} screenOptions={screenOptions} />
    </OrgDrawerHost>
  );
}
