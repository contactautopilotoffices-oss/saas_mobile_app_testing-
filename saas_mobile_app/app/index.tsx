// @ts-nocheck
import { Redirect } from 'expo-router';
import RouteLoading from '@/components/ui/RouteLoading';
import { useAuth } from '@/hooks/useAuth';
import { View, Text, TouchableOpacity } from 'react-native';
import { useEffect } from 'react';
import { isAwaitingApproval } from '@/types/membership';
import { useTheme } from '@/context/ThemeContext';
import TasksEntryButton from '@/components/tasks/TasksEntryButton';
import BookRoomEntryButton from '@/components/book-room/BookRoomEntryButton';
import { hasHrNavRole } from '@/utils/roleNavFilter';
import { LoginRedirect } from '@/lib/goToLogin';
import { useDashboardStore } from '@/stores/dashboardStore';

export default function Index() {
  const { user, isLoading, membership, isMembershipLoading, signOut } = useAuth();
  const { colors, isDark } = useTheme();

  useEffect(() => {
    if (__DEV__) {
      console.log('[Index] isLoading:', isLoading, 'isMembershipLoading:', isMembershipLoading, 'user:', user?.email, 'membership:', membership?.properties?.length);
    }
  }, [isLoading, isMembershipLoading, user, membership]);

  // Wait for both Auth and Membership to finish loading
  if (isLoading || isMembershipLoading) {
    return (
      <RouteLoading />
    );
  }

  if (!user) {
    return <LoginRedirect />;
  }

  // Super Admin — master admin check
  if (user?.user_metadata?.is_master_admin || user?.email?.toLowerCase() === 'sanyog@gmail.com') {
    return <Redirect href="/super-admin" />;
  }

  // If user is authenticated but membership is still loading, keep showing loader
  // instead of redirecting to login. This prevents the login-flash bug when
  // membership cache expires or fetch is slow.
  if (!membership) {
    return (
      <RouteLoading />
    );
  }

  // Approval gate (web app/page.tsx 1.6): runs before any workspace routing. A non-master-admin
  // who is not approved waits on /waiting-approval. Approved users with no property still fall
  // through to "No Properties Assigned" below.
  if (isAwaitingApproval(membership)) {
    return <Redirect href="/waiting-approval" />;
  }

  // Route org super admin to the Lovable Super Admin Dashboard
  // ops_super_admin ranks right after org_super_admin (web login/page.tsx ORG_PRIORITY :354) and gets the
  // same org-wide Ops home (components/ops/OpsShell, Figma "02 · Ops Super Admin").
  if (membership.org_role === 'org_super_admin' || membership.org_role === 'ops_super_admin') {
    return <Redirect href="/super-admin" />;
  }

  // HR roles (hr, hr_head, hr_manager, hr_ops — ORGANIZATION role only; the HR server ignores property roles,
  // see utils/roleNavFilter hasHrNavRole) land on their workspace,
  // Requests & Grievances, instead of property selection (web login/page.tsx:363-364 → /{org}/hr-tickets;
  // org_super_admin outranks HR there too, ORG_PRIORITY :353). The HR OPERATIONS drawer opens from /hr
  // (components/hr/nav/OrgDrawerHost) and has a "Properties" item for HR users who also hold properties.
  if (hasHrNavRole(membership)) {
    return <Redirect href="/hr" />;
  }

  // super_tenant org role — show property selector with all their assigned properties
  if (membership.org_role === 'super_tenant') {
    // Redirect to the first property's dashboard which will render the SuperTenantPropertySelector
    if (membership.properties && membership.properties.length > 0) {
      const firstProperty = membership.properties[0];
      return <Redirect href={`/property/${firstProperty.id}/dashboard`} />;
    }
  }

  // User is authenticated — redirect directly to first property dashboard
  if (membership.properties && membership.properties.length > 0) {
    const isPropertyAdminOnAny = membership.properties.some(p => 
      ['property_admin', 'admin', 'manager', 'property_manager', 'facility_manager'].includes(p.role?.toLowerCase() || '')
    );
    
    // Property admins (one property or several) get the Ops shell in property mode (Figma 03 · Property Admin,
    // app/super-admin → components/ops/OpsShell).
    if (isPropertyAdminOnAny) {
      return <Redirect href="/super-admin" />;
    }

    // The property the person last picked (tenant header switch, property selection) when they still have it;
    // otherwise the first one. Owner 2026-12-14: switching to SS Plaza bounced back to the first property.
    const savedId = useDashboardStore.getState().selectedPropertyId;
    const firstProperty = membership.properties.find((p) => p.id === savedId) ?? membership.properties[0];
    if (__DEV__) {
      console.log('[Index] Redirecting to property:', firstProperty.id, firstProperty.name);
    }
    return <Redirect href={`/property/${firstProperty.id}`} />;
  }

  // Org-level admin with no property memberships yet — show "Select Property" instead of an error
  // This handles new super admins who have org_memberships but no property_memberships yet
  if (membership.org_id && membership.org_role) {
    return <Redirect href="/property-selection" />;
  }

  // If the user has not completed onboarding, send them to the onboarding flow
  if (user?.user_metadata?.onboarding_completed === false || user?.user_metadata?.onboarding_completed === undefined) {
    return <Redirect href="/onboarding" />;
  }

  // User is authenticated but has no property access and has completed onboarding
  // (they may need to be invited, but we shouldn't log them out)
  return (
    <View style={{ flex: 1, backgroundColor: isDark ? '#121212' : colors.background, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
      <Text style={{ color: isDark ? '#fff' : colors.textPrimary, fontFamily: 'Poppins-SemiBold', fontSize: 18, marginBottom: 8 }}>
        No Properties Assigned
      </Text>
      <Text style={{ color: isDark ? 'rgba(255,255,255,0.6)' : colors.textSecondary, fontFamily: 'Urbanist-Regular', fontSize: 14, textAlign: 'center', marginBottom: 24 }}>
        You don't have access to any properties yet. Contact your administrator.
      </Text>
      {/* HR / Tech users without a property can still use the org-wide Task Manager */}
      <TasksEntryButton style={{ alignSelf: 'stretch', marginBottom: 12 }} />
      {/* HR / CRM users book meeting rooms across the org's properties (web /[orgId]/book-room) */}
      <BookRoomEntryButton style={{ alignSelf: 'stretch', marginBottom: 12 }} />
      <TouchableOpacity 
        onPress={() => signOut()}
        style={{ paddingVertical: 12, paddingHorizontal: 24, backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)', borderRadius: 8 }}
      >
        <Text style={{ color: isDark ? '#fff' : colors.textPrimary, fontFamily: 'Urbanist-Medium', fontSize: 14 }}>Log Out</Text>
      </TouchableOpacity>
    </View>
  );
}
