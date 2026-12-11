// @ts-nocheck
'use client';

import React, { useState, useMemo } from 'react';
import RouteLoading from '@/components/ui/RouteLoading';
import { View } from 'react-native';
import { useGlobalSearchParams, Redirect, usePathname } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context/ThemeContext';

// ─── Role-based Dashboard imports ─────────────────────────────────────────────
import LovableMstDashboard from '@/components/dashboard/LovableMstDashboard';
import LovablePropertyAdminDashboard from '@/components/dashboard/LovablePropertyAdminDashboard';
import SecurityDashboard from '@/components/dashboard/SecurityDashboard';
import LovableSoftServiceManagerDashboard from '@/components/dashboard/LovableSoftServiceManagerDashboard';
import LovableStaffDashboard from '@/components/dashboard/LovableStaffDashboard';
import SuperTenantPropertySelector from '@/components/dashboard/SuperTenantPropertySelector';
import FoodVendorDashboard from '@/components/dashboard/FoodVendorDashboard';
import QuickActionSpeedDial from '@/components/dashboard/QuickActionSpeedDial';
import OmniSearchModal from '@/components/dashboard/OmniSearchModal';
import TechDashboard from '@/components/dashboard/TechDashboard';
import DepartmentConsole from '@/components/dashboard/DepartmentConsole';
import { isOpsHomeRole, isPropertyAdminHome } from '@/hooks/useOpsDashboard';
import MstHome from '@/components/mst/MstHome';

// ─── Role constants ────────────────────────────────────────────────────────────

const MST_ROLES = ['master_admin', 'mst', 'super_admin'];
const ORG_ADMIN_ROLES = ['org_super_admin', 'org_admin', 'owner'];
const PROPERTY_ADMIN_ROLES = ['property_admin', 'admin', 'manager', 'property_manager', 'facility_manager', 'spoc', 'administrator'];
const SECURITY_ROLES = ['security', 'security_guard', 'guard'];
const SOFT_SERVICE_ROLES = ['soft_service_manager', 'soft_services', 'housekeeping_manager'];
const STAFF_ROLES = ['staff', 'maintenance_staff', 'technician', 'helper', 'cleaner'];
const TENANT_ROLES = ['tenant'];
const SUPER_TENANT_ROLES = ['super_tenant'];
const VENDOR_ROLES = ['vendor', 'food_vendor'];
const TECH_ROLES = ['tech'];
const IT_ROLES = ['it'];
const DESIGN_ROLES = ['design'];

export default function DashboardScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const pathname = usePathname();
  
  const { membership, isMembershipLoading, user } = useAuth();
  const { isDark } = useTheme();
  const [searchModalVisible, setSearchModalVisible] = useState(false);

  // Determine the user's effective role for this property
  const effectiveRole = useMemo(() => {
    if (!membership) return null;

    // 1. Check org-level role first (org_role overrides property role for MST/Org Admin)
    const orgRole = (membership.org_role || '').toLowerCase();
    if (MST_ROLES.includes(orgRole)) return 'mst';
    if (ORG_ADMIN_ROLES.includes(orgRole)) return 'org_admin';
    if (TECH_ROLES.includes(orgRole)) return 'tech';
    if (IT_ROLES.includes(orgRole)) return 'it';
    if (DESIGN_ROLES.includes(orgRole)) return 'design';

    // 2. Handle "all" properties view
    if (propertyId === 'all') {
      const isPropAdminOrHigher = membership.properties.some(p => 
        PROPERTY_ADMIN_ROLES.includes((p.role || '').toLowerCase()) || 
        ORG_ADMIN_ROLES.includes((p.role || '').toLowerCase())
      );
      if (isPropAdminOrHigher) return 'property_admin';
      return 'staff'; // Fallback if they somehow reached here without admin rights
    }

    // 3. Check property-level role
    const prop = membership.properties.find((p) => p.id === propertyId);
    const propRole = (prop?.role || '').toLowerCase();

    if (MST_ROLES.includes(propRole)) return 'mst';
    if (ORG_ADMIN_ROLES.includes(propRole)) return 'org_admin';
    if (PROPERTY_ADMIN_ROLES.includes(propRole)) return 'property_admin';
    if (SECURITY_ROLES.includes(propRole)) return 'security';
    if (SOFT_SERVICE_ROLES.includes(propRole)) return 'soft_service';
    if (propRole === 'super_tenant') return 'super_tenant';
    if (TENANT_ROLES.includes(propRole)) return 'tenant';
    if (VENDOR_ROLES.includes(propRole)) return 'vendor';
    if (STAFF_ROLES.includes(propRole)) return 'staff';
    if (TECH_ROLES.includes(propRole)) return 'tech';
    if (IT_ROLES.includes(propRole)) return 'it';
    if (DESIGN_ROLES.includes(propRole)) return 'design';

    if (propRole === 'procurement' || orgRole === 'procurement') return 'procurement';

    // 4. Default to staff
    return propRole || 'staff';
  }, [membership, propertyId]);

  // Only while there is no membership at all; a background refresh of a cached one must not swap the
  // home for the old skeleton (2026-11-23: MST saw a lavender skeleton after the splash).
  if (isMembershipLoading && !membership) {
    return (
      <RouteLoading />
    );
  }

  // If membership is null after loading (e.g., network error), redirect to root to handle it
  if (!membership) {
    return <Redirect href="/" />;
  }

  const pid = propertyId ?? '';

  // ─── Role-based render ────────────────────────────────────────────────────
  if (effectiveRole === 'procurement') {
    return <Redirect href={`/property/${pid}/procurement`} />;
  }

  // super_tenant: show property selector (not a redirect, a full screen)
  if (effectiveRole === 'super_tenant') {
    return <SuperTenantPropertySelector />;
  }

  if (effectiveRole === 'tenant') {
    return <Redirect href={`/property/${pid}/tenant`} />;
  }

  // Owner 2026-11-22: admins who have the Figma Ops home never see the old "Property Overview" screen.
  // Every way here (property cards, switchers, Home on the bottom bar) opens that home on this property.
  if ((effectiveRole === 'property_admin' || effectiveRole === 'org_admin') && (isOpsHomeRole(membership) || isPropertyAdminHome(membership))) {
    return <Redirect href={(pid && pid !== 'all' ? `/super-admin?property=${pid}&at=${Date.now()}` : '/super-admin') as any} />;
  }

  // Figma 04 MST home for people whose property role is MST (2026-11-23). Org roles that also map to
  // 'mst' here (master_admin / super_admin) keep the old screen.
  const isPropertyMst =
    effectiveRole === 'mst' &&
    (membership.properties.find((p) => p.id === pid)?.role || '').toLowerCase() === 'mst' &&
    !MST_ROLES.includes((membership.org_role || '').toLowerCase());
  if (isPropertyMst) return <MstHome propertyId={pid} />;

  const renderDashboardContent = () => {
    if (effectiveRole === 'mst') {
      return <LovableMstDashboard propertyId={pid} />;
    }
    if (effectiveRole === 'org_admin') {
      return <LovablePropertyAdminDashboard propertyId={pid} />;
    }
    if (effectiveRole === 'security') {
      // The real security screen (parity audit 2026-11-22: this rendered a placeholder).
      return <Redirect href={`/property/${pid}/security` as any} />;
    }
    if (effectiveRole === 'soft_service') {
      return <LovableSoftServiceManagerDashboard propertyId={pid} />;
    }
    if (effectiveRole === 'staff') {
    return <LovableStaffDashboard propertyId={pid} />;
    }
    if (effectiveRole === 'vendor') {
      return <FoodVendorDashboard propertyId={pid} />;
    }
    if (effectiveRole === 'property_admin') {
      return <LovablePropertyAdminDashboard propertyId={pid} />;
    }
    if (effectiveRole === 'tech') {
      return <TechDashboard propertyId={pid} />;
    }
    if (effectiveRole === 'it' || effectiveRole === 'design') {
      return <DepartmentConsole department={effectiveRole} propertyId={pid} />;
    }
    return <LovableStaffDashboard propertyId={pid} />;
  };

  return (
    <View style={{ flex: 1 }}>
      {renderDashboardContent()}
      <QuickActionSpeedDial
        propertyId={pid}
        onOpenSearch={() => setSearchModalVisible(true)}
      />
      <OmniSearchModal
        visible={searchModalVisible}
        onClose={() => setSearchModalVisible(false)}
        propertyId={pid}
      />
    </View>
  );
}
