/**
 * Who sees the diesel manage actions (Import, Fuel Costs, Add Generator, generator QR,
 * inline edit, delete / bulk delete). Web renders DieselStaffDashboard — where these
 * actions have no role check — on the admin dashboards and on StaffDashboard (staff,
 * employee), MstDashboard (mst, maintenance) and SecurityDashboard (security,
 * security_guard). Tenants, vendors and other roles never get it. The server re-checks
 * every write (app/api/diesel/_lib/access.ts canManageDiesel, same role set).
 */
export const DIESEL_MANAGE_ROLES = [
  'property_admin',
  'staff',
  'employee',
  'mst',
  'maintenance',
  'security',
  'security_guard',
  'org_super_admin',
  'org_admin',
  'master_admin',
  'owner',
];

/** Role on this property (falls back to the org role), lower-cased. */
export function dieselRoleFor(membership: any, propertyId?: string | null): string {
  const role = membership?.properties?.find((p: any) => p.id === propertyId)?.role || membership?.org_role || 'view_only';
  return String(role).toLowerCase();
}

export function canManageDiesel(membership: any, propertyId?: string | null): boolean {
  if (membership?.is_master_admin) return true;
  return DIESEL_MANAGE_ROLES.includes(dieselRoleFor(membership, propertyId));
}
