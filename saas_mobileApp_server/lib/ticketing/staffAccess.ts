import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Port of the parts of web backend/lib/auth/callerAccess.ts that the ticket routes use
 * (PR #191): who counts as "staff" for a ticket's property.
 * Roles always come from the database, never from the request.
 */

/** Roles for people outside the company: clients, tenants and vendors (web EXTERNAL_ROLES). */
export const EXTERNAL_ROLES = [
  "tenant", "tenant_user", "tenant_admin", "super_tenant", "client", "resident",
  "vendor", "maintenance_vendor",
];

/**
 * Roles that can never raise an internal ticket (web PR #208 + migration 20261113000003
 * use tenant / super_tenant; client is included too, matching the reassign rule).
 */
export const NO_INTERNAL_TICKET_ROLES = ["tenant", "super_tenant", "client"];

export type TicketCaller = {
  userId: string;
  isMasterAdmin: boolean;
  orgMemberships: { organization_id: string; role: string }[];
  propertyMemberships: { property_id: string; organization_id: string | null; role: string }[];
};

const norm = (role: unknown) => String(role || "").toLowerCase().trim();
const isInternalRole = (role: string) => !EXTERNAL_ROLES.includes(role);

/** The caller's active memberships (web resolveCaller, minus authentication). */
export async function loadTicketCaller(userId: string): Promise<TicketCaller> {
  const admin = createAdminClient();
  const [profileRes, orgRes, propRes] = await Promise.all([
    admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle(),
    admin.from("organization_memberships").select("organization_id, role, is_active").eq("user_id", userId),
    admin.from("property_memberships").select("property_id, organization_id, role, is_active").eq("user_id", userId),
  ]);
  if (orgRes.error || propRes.error) {
    throw new Error(`membership lookup failed: ${orgRes.error?.message || propRes.error?.message}`);
  }
  return {
    userId,
    isMasterAdmin: !!(profileRes.data as any)?.is_master_admin,
    orgMemberships: ((orgRes.data || []) as any[])
      .filter((m) => m.is_active !== false && m.organization_id)
      .map((m) => ({ organization_id: m.organization_id as string, role: norm(m.role) })),
    propertyMemberships: ((propRes.data || []) as any[])
      .filter((m) => m.is_active !== false && m.property_id)
      .map((m) => ({
        property_id: m.property_id as string,
        organization_id: (m.organization_id as string | null) ?? null,
        role: norm(m.role),
      })),
  };
}

/**
 * Web canUseProperty: master admin, an internal member of the property's organisation, or
 * an internal member of the property itself. This is the "staff" test for ticket status /
 * assignee / priority changes and for reassigning.
 */
export function isTicketStaff(c: TicketCaller, propertyId: string, orgId: string | null): boolean {
  if (c.isMasterAdmin) return true;
  if (orgId && c.orgMemberships.some((m) => m.organization_id === orgId && isInternalRole(m.role))) return true;
  return c.propertyMemberships.some((m) => m.property_id === propertyId && isInternalRole(m.role));
}

/** The organisation a property belongs to (web propertyOrgId). */
export async function getPropertyOrgId(propertyId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle();
  return ((data as any)?.organization_id as string | undefined) ?? null;
}

/**
 * Web POST /api/tickets: the caller's active role at the property decides; with no property
 * membership, their organisation role does. Tenants / super tenants (and clients) can never
 * create internal tickets.
 */
export async function cannotCreateInternalTicket(userId: string, propertyId: string, orgId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: propMembership } = await admin
    .from("property_memberships")
    .select("role")
    .eq("property_id", propertyId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (propMembership) return NO_INTERNAL_TICKET_ROLES.includes(norm((propMembership as any).role));

  const { data: orgMembership } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return NO_INTERNAL_TICKET_ROLES.includes(norm((orgMembership as any)?.role));
}
