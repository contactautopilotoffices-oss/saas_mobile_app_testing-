import { createAdminClient } from "@/lib/supabase/admin";
import { getPropertyOrgId, isTicketStaff, loadTicketCaller } from "@/lib/ticketing/staffAccess";

const ORG_ADMIN_ROLES = new Set(["org_super_admin", "org_admin", "admin", "owner"]);
const PROPERTY_ADMIN_ROLES = new Set(["property_admin"]);
const CREDIT_ADMIN_ROLES = new Set(["property_admin", "staff", "org_admin"]);
const MST_ROLES = new Set(["mst", "master_admin", "super_admin"]);
const PROPERTY_MANAGER_ROLES = new Set(["property_admin", "admin", "manager", "property_manager", "facility_manager", "spoc", "administrator"]);

export async function getUserProfile(userId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("users").select("id, is_master_admin").eq("id", userId).maybeSingle();
  return data;
}

export async function getPropertyOrganizationId(propertyId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle();
  return data?.organization_id ?? null;
}

export async function getOrganizationRole(userId: string, organizationId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .or("is_active.eq.true,is_active.is.null")
    .maybeSingle();

  return data?.role ?? null;
}

export async function getPropertyRole(userId: string, propertyId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("property_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("property_id", propertyId)
    .or("is_active.eq.true,is_active.is.null")
    .maybeSingle();

  return data?.role ?? null;
}

export async function canManageOrganization(userId: string, organizationId: string) {
  const profile = await getUserProfile(userId);
  if (profile?.is_master_admin) return true;
  const orgRole = await getOrganizationRole(userId, organizationId);
  return !!orgRole && ORG_ADMIN_ROLES.has(orgRole.toLowerCase());
}

export async function canManageProperty(userId: string, propertyId: string) {
  const profile = await getUserProfile(userId);
  if (profile?.is_master_admin) return true;

  // Check MST role in property_memberships first
  const propertyRole = await getPropertyRole(userId, propertyId);
  if (propertyRole) {
    const norm = propertyRole.toLowerCase();
    if (MST_ROLES.has(norm)) return true;
    if (PROPERTY_ADMIN_ROLES.has(norm)) return true;
    if (PROPERTY_MANAGER_ROLES.has(norm)) return true;
  }

  // Check org-level membership
  const organizationId = await getPropertyOrganizationId(propertyId);
  if (organizationId) {
    const orgRole = await getOrganizationRole(userId, organizationId);
    if (orgRole) {
      const normOrg = orgRole.toLowerCase();
      if (ORG_ADMIN_ROLES.has(normOrg)) return true;
      if (MST_ROLES.has(normOrg)) return true;
    }
  }

  return false;
}

// Same role lists as web app/api/meeting-room-credits/route.ts (isAdmin): property level, then org level.
const CREDIT_ADMIN_ORG_ROLES = new Set(["org_super_admin", "org_admin"]);

export async function canManageMeetingRoomCredits(userId: string, propertyId: string) {
  const profile = await getUserProfile(userId);
  if (profile?.is_master_admin) return true;

  const propertyRole = await getPropertyRole(userId, propertyId);
  if (propertyRole && CREDIT_ADMIN_ROLES.has(propertyRole.toLowerCase())) return true;

  const organizationId = await getPropertyOrganizationId(propertyId);
  if (organizationId) {
    const orgRole = await getOrganizationRole(userId, organizationId);
    if (orgRole && CREDIT_ADMIN_ORG_ROLES.has(orgRole.toLowerCase())) return true;
  }

  return false;
}

/**
 * Web guardProperty (no allowExternal) / canUseProperty: master admin, or an internal
 * (not tenant / vendor / client) member of the property or of its organisation.
 * saas_one backend/lib/auth/callerAccess.ts:14-17 (EXTERNAL_ROLES), 147-163 (guardProperty),
 * 182-186 (canUseProperty). Reuses the existing port in lib/ticketing/staffAccess.ts.
 */
export async function isInternalPropertyMember(userId: string, propertyId: string): Promise<boolean> {
  if (!propertyId) return false;
  try {
    const [caller, orgId] = await Promise.all([loadTicketCaller(userId), getPropertyOrgId(propertyId)]);
    return isTicketStaff(caller, propertyId, orgId);
  } catch (error) {
    console.error("[authorization] isInternalPropertyMember lookup failed:", error);
    return false;
  }
}

/**
 * Stock writes (movements, items, current recount, bulk import). Web stock routes under
 * saas_one app/api/properties/[propertyId]/stock/** use guardProperty, not a role list,
 * so any internal property / org member may write; tenants, vendors and clients may not.
 */
export async function canManageStock(userId: string, propertyId: string): Promise<boolean> {
  return isInternalPropertyMember(userId, propertyId);
}

/**
 * Write gate for property-member data (e.g. water sources, tariffs, readings).
 *
 * Mirrors the web app, whose RLS lets any ACTIVE property member write this data
 * (staff, security, soft_service_manager, ... not just managers). Master admins and
 * org-level admin / MST roles keep the access they already have via
 * canManageProperty, so this is a strict superset of that check for members only.
 */
export async function canWritePropertyMemberData(userId: string, propertyId: string): Promise<boolean> {
  if (!propertyId) return false;
  const profile = await getUserProfile(userId);
  if (profile?.is_master_admin) return true;

  const propertyRole = await getPropertyRole(userId, propertyId);
  if (propertyRole) return true;

  const organizationId = await getPropertyOrganizationId(propertyId);
  if (organizationId) {
    const orgRole = await getOrganizationRole(userId, organizationId);
    if (orgRole) {
      const normOrg = orgRole.toLowerCase();
      if (ORG_ADMIN_ROLES.has(normOrg) || MST_ROLES.has(normOrg)) return true;
    }
  }

  return false;
}
