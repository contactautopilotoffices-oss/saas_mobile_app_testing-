/**
 * Who may read the Ops dashboards (ops-home / ops-detail) and for which properties.
 *
 *   org scope       master admin, or org_super_admin / ops_super_admin / master_admin of the org
 *                   → every active property of the organisation
 *   property scope  a property-level admin of one or more of the org's properties
 *                   (property_admin, admin, manager, property_manager, facility_manager — the same
 *                   roles /api/dashboard/super-admin lets through) → only those properties
 *   otherwise       no access (403)
 *
 * Property admins never see organisation-only numbers (PO approvals); callers check `kind`.
 */
import type { TicketCaller } from "@/lib/ticketing/staffAccess";

export const ORG_OPS_ROLES = ["org_super_admin", "ops_super_admin", "master_admin"];
export const PROPERTY_ADMIN_ROLES = ["property_admin", "admin", "manager", "property_manager", "facility_manager"];

export type OpsScope =
  | { kind: "org"; role: string; propertyIds: null }
  | { kind: "property"; role: string; propertyIds: string[] }
  | null;

/**
 * @param orgPropertyIds ids of the organisation's active properties (memberships on other orgs' properties never count)
 */
export function resolveOpsScope(caller: TicketCaller, orgId: string, orgPropertyIds: string[]): OpsScope {
  if (caller.isMasterAdmin) return { kind: "org", role: "master_admin", propertyIds: null };
  const orgRole = caller.orgMemberships.find((m) => m.organization_id === orgId && ORG_OPS_ROLES.includes(m.role));
  if (orgRole) return { kind: "org", role: orgRole.role, propertyIds: null };

  const inOrg = new Set(orgPropertyIds);
  const mine = caller.propertyMemberships.filter((m) => inOrg.has(m.property_id) && PROPERTY_ADMIN_ROLES.includes(m.role));
  if (!mine.length) return null;
  return { kind: "property", role: mine[0].role, propertyIds: [...new Set(mine.map((m) => m.property_id))] };
}
