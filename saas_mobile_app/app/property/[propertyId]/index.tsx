// @ts-nocheck
import React from 'react';
import RouteLoading from '@/components/ui/RouteLoading';
import { Redirect, useGlobalSearchParams } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context/ThemeContext';

import DashboardScreen from './dashboard/index';
import { LoginRedirect } from '@/lib/goToLogin';

// All roles now use the unified sidebar dashboard with capability-based module filtering.
export default function PropertyIndex() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const { user, membership, isLoading, isMembershipLoading } = useAuth();
  const { isDark } = useTheme();

  // CRITICAL: Wait for BOTH auth and membership loading to finish before
  // deciding where to redirect. Otherwise we flash login on every reopen
  // when membership cache has expired.
  if (isLoading || isMembershipLoading || (user && !membership)) {
    return (
      <RouteLoading />
    );
  }

  if (!propertyId) {
    return <Redirect href="/" />;
  }

  if (!user) {
    return <LoginRedirect />;
  }

  // Role-based dashboard routing
  const propMembership = membership?.properties?.find(
    (p) => p.id.toLowerCase() === propertyId.toLowerCase()
  );
  const propRole = propMembership?.role?.trim()?.toLowerCase();
  const orgRole = (membership?.org_role ?? '').trim().toLowerCase();

  const isTenant = ['tenant', 'super_tenant'].includes(propRole ?? '');
  const isProcurement = propRole === 'procurement' || orgRole === 'procurement';
  const isSecurity = propRole === 'security';

  // (Removed: a hard-coded email override that forced one test account onto the
  // lovable-mst dashboard regardless of role. Everyone is now routed by role.)

  if (isTenant) {
    return <Redirect href={`/property/${propertyId}/tenant`} />;
  }

  if (isProcurement) {
    return <Redirect href={`/property/${propertyId}/procurement`} />;
  }

  if (isSecurity) {
    return <Redirect href={`/property/${propertyId}/security`} />;
  }

  // Render DashboardScreen directly for instant load without redirect delay
  return <DashboardScreen />;
}
