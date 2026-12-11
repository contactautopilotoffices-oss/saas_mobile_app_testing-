import { getPropertyAccess } from "@/lib/auth";
import { getOrganizationRole, getPropertyRole, getUserProfile } from "@/lib/authorization";

const ORG_ADMIN_ROLES = new Set(["org_super_admin", "master_admin", "org_admin"]);
const PROPERTY_ADMIN_ROLES = new Set(["property_admin"]);

export interface ComparativeActor {
  /** web isOrgAdmin (org role org_super_admin / master_admin / org_admin), or a master admin */
  isOrgAdmin: boolean;
  /** web isPropAdmin (property role property_admin) */
  isPropAdmin: boolean;
  /** caller can read the property at all */
  hasPropertyAccess: boolean;
}

export async function getComparativeActor(
  userId: string,
  organizationId: string | null | undefined,
  propertyId: string | null | undefined
): Promise<ComparativeActor> {
  const [profile, orgRole, propRole, access] = await Promise.all([
    getUserProfile(userId),
    organizationId ? getOrganizationRole(userId, organizationId) : Promise.resolve(null),
    propertyId ? getPropertyRole(userId, propertyId) : Promise.resolve(null),
    propertyId ? getPropertyAccess(userId, propertyId) : Promise.resolve({ authorized: false as const }),
  ]);
  return {
    isOrgAdmin: !!profile?.is_master_admin || ORG_ADMIN_ROLES.has(String(orgRole || "").toLowerCase()),
    isPropAdmin: PROPERTY_ADMIN_ROLES.has(String(propRole || "").toLowerCase()),
    hasPropertyAccess: access.authorized,
  };
}

/**
 * Who may approve / negotiate a comparative: web requests/[id]/comparatives PATCH lets the
 * assigned approver (anyone when none is set), an org admin or a property admin act.
 * Mobile additionally requires the caller to have access to the property, so the
 * "no approver set" case is not open to users outside the property.
 */
export function canActOnComparative(
  userId: string,
  comparative: { approver_uid?: string | null },
  actor: ComparativeActor
): boolean {
  if (actor.isOrgAdmin || actor.isPropAdmin) return true;
  if (!actor.hasPropertyAccess) return false;
  return comparative.approver_uid ? comparative.approver_uid === userId : true;
}
