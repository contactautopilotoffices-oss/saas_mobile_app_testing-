// Copied from web saas_one/backend/lib/users/managementRoles.ts (keep in sync).
// Folders starting with "_" are private in the Next.js app router, so this is not a route.
import { createAdminClient } from "@/lib/supabase/admin";

/** Keep action-specific role grants explicit; callers must also verify active scope. */
export function isOrganizationUserManager(role?: string | null): boolean {
  return !!role && ["org_super_admin", "ops_super_admin", "admin", "owner"].includes(role);
}

export function isOrganizationUserApprover(role?: string | null): boolean {
  return isOrganizationUserManager(role) || role === "bd_super_admin";
}

export function canAssignProperties(role?: string | null): boolean {
  return role === "org_super_admin";
}

export function isOrganizationWideUserRole(role: string): boolean {
  // web 54fbcddd: + it, design, bd_rep, bd_admin
  return ["org_super_admin", "ops_super_admin", "procurement", "accounts", "hr", "hr_head", "super_tenant", "tech", "it", "design", "bd_rep", "bd_admin"].includes(role);
}

export async function isMasterAdmin(userId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("users")
    .select("is_master_admin")
    .eq("id", userId)
    .maybeSingle();
  return !!data?.is_master_admin;
}

async function activeOrganizationRole(userId: string, organizationId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("organization_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  return data?.role ?? null;
}

async function activePropertyRole(userId: string, propertyId: string): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("property_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("property_id", propertyId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  return data?.role ?? null;
}

export type UserManagerScope =
  | { ok: true; organizationId: string }
  | { ok: false; status: 403 | 404 | 400; error: string };

/**
 * Web GET /api/users/list rule for a property: master admin, an active property_admin of the
 * property, or an active organization user manager of the property's organization.
 */
export async function checkPropertyUserManager(actorId: string, propertyId: string): Promise<UserManagerScope> {
  const { data: property, error } = await createAdminClient()
    .from("properties")
    .select("organization_id")
    .eq("id", propertyId)
    .maybeSingle();
  if (error) throw error;
  if (!property) return { ok: false, status: 404, error: "Property not found" };
  const organizationId = property.organization_id as string;

  if (await isMasterAdmin(actorId)) return { ok: true, organizationId };
  const [orgRole, propRole] = await Promise.all([
    organizationId ? activeOrganizationRole(actorId, organizationId) : Promise.resolve(null),
    activePropertyRole(actorId, propertyId),
  ]);
  if (isOrganizationUserManager(orgRole) || propRole === "property_admin") {
    return { ok: true, organizationId };
  }
  return { ok: false, status: 403, error: "Forbidden. You must administer this organization or property." };
}

/** Web rule for an organization: master admin or an active organization user manager. */
export async function checkOrganizationUserManager(actorId: string, organizationId: string): Promise<UserManagerScope> {
  if (await isMasterAdmin(actorId)) return { ok: true, organizationId };
  const orgRole = await activeOrganizationRole(actorId, organizationId);
  if (isOrganizationUserManager(orgRole)) return { ok: true, organizationId };
  return { ok: false, status: 403, error: "Forbidden. You must administer this organization or property." };
}
