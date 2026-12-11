// @ts-nocheck
import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoadingState } from '@/components/ui/StateViews';
import { Redirect, useGlobalSearchParams } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context';
import TenantDashboard from '@/components/tenant/TenantDashboard';

export default function TenantPage() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const { user, membership, isLoading } = useAuth();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  // Check if user is tenant or super_tenant for this property
  const roleInfo = useMemo(() => {
    if (!propertyId || !membership || !user) {
      return null;
    }

    // Check property membership
    const propMembership = membership.properties?.find((p: { id: string }) => p.id === propertyId);
    if (propMembership) {
      const isST = propMembership.role === 'super_tenant';
      return {
        role: propMembership.role,
        isSuperTenant: isST,
      };
    }

    // Check org-level roles for super_tenant
    if (['org_admin', 'org_super_admin', 'owner', 'super_tenant'].includes(membership.org_role ?? '')) {
      return { role: membership.org_role, isSuperTenant: true };
    }

    // Org-level super_tenant (not assigned to a specific property)
    if (membership.org_role === 'super_tenant') {
      return { role: membership.org_role, isSuperTenant: true };
    }

    return null;
  }, [membership, propertyId, user]);

  // DEFENSE-IN-DEPTH: Guard against undefined propertyId (after the hooks above).
  if (!propertyId) {
    if (__DEV__) {
      console.log('[TenantPage] propertyId is undefined');
    }
    return null;
  }

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top + 8, paddingBottom: insets.bottom }}>
        <LoadingState variant="cards" count={5} />
      </View>
    );
  }

  if (!roleInfo) {
    // Not a tenant here: redirect declaratively (never navigate during render).
    return <Redirect href={`/property/${propertyId}/dashboard`} />;
  }

  return (
    <TenantDashboard
      propertyId={propertyId}
      isSuperTenant={roleInfo.isSuperTenant}
    />
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F3F6F7',
  },
});
