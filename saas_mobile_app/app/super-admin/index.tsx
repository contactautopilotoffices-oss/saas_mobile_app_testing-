// @ts-nocheck
'use client';

import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { OC } from '@/components/ops/theme';
import LovableSuperAdminDashboard from '@/components/dashboard/LovableSuperAdminDashboard';
import OpsShell from '@/components/ops/OpsShell';
import { useAuth } from '@/hooks/useAuth';
import { isOpsHomeRole, isPropertyAdminHome } from '@/hooks/useOpsDashboard';
import RouteLoading from '@/components/ui/RouteLoading';
import { LoginRedirect } from '@/lib/goToLogin';

export default function SuperAdminRoute() {
  const { user, isLoading, membership, isMembershipLoading } = useAuth();
  // Signed out (log out, expired session): go to sign-in. Without this the route fell through to the old
  // master-admin dashboard, which sat on its pink loading skeleton (2026-11-24).
  if (!isLoading && !user) return <LoginRedirect />;
  // Access not known yet (just signed in): a home-shaped skeleton (owner 2026-11-24: no spinners), never a
  // flash of the old master-admin dashboard.
  if (!membership && isMembershipLoading) {
    return <RouteLoading />;
  }
  // Org / ops super admins get the Figma Ops home (components/ops); property admins get the same shell in
  // property mode (Figma 03). Master admins keep the existing selector.
  if (isOpsHomeRole(membership) || isPropertyAdminHome(membership)) return <OpsShell />;
  return <LovableSuperAdminDashboard />;
}
